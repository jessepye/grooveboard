// Things this browser remembers (localStorage): your made-up name and color, your
// settings, and the boards you opened recently. Nothing here leaves the browser except
// the name and color, which others on a board see, unless you sign in: then your
// settings and boards list are kept in your account too (account/account.ts).

import {
  THEMES, TOOLBAR_POSITIONS, TOOLBAR_SETTINGS, isFriendlyName, isPeerColor, randomIdentity,
  type SavedBoard, type Theme, type ToolbarPosition, type ToolbarSetting, type TrashedBoard, type UserPrefs,
} from '@grooveboard/shared'

export { THEMES, TOOLBAR_POSITIONS, TOOLBAR_SETTINGS }
export type { Theme, ToolbarPosition, ToolbarSetting }

export type Prefs = UserPrefs

/** A board on your list. `owned`: your account made it, so you can delete it. */
export type RecentBoard = SavedBoard & { owned?: boolean }

const PREFS_KEY = 'grooveboard:prefs'
const RECENT_KEY = 'grooveboard:recent'
const MAX_RECENT = 50

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

/** The toolbar setting, from saved prefs. It used to be `toolbar`, a side, saved as 'left'
 * from the first visit on: a saved 'left' can't be told from never choosing, so it
 * becomes 'auto'. The other sides were picked by hand, and stay. */
function toolbarSetting(raw: { toolbarSide?: unknown; toolbar?: unknown }): ToolbarSetting {
  if (TOOLBAR_SETTINGS.includes(raw.toolbarSide as ToolbarSetting)) return raw.toolbarSide as ToolbarSetting
  if (raw.toolbar !== 'left' && TOOLBAR_POSITIONS.includes(raw.toolbar as ToolbarPosition)) return raw.toolbar as ToolbarPosition
  return 'auto'
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage full or blocked (private mode): the app still works, it just forgets.
  }
}

export function loadPrefs(): Prefs {
  const raw = (read(PREFS_KEY) ?? {}) as Partial<Record<keyof Prefs | 'toolbar', unknown>>
  let { name, color } = raw
  if (!isFriendlyName(name) || !isPeerColor(color)) {
    ;({ name, color } = randomIdentity())
  }
  const prefs: Prefs = {
    name: name as string,
    color: color as string,
    theme: THEMES.includes(raw.theme as Theme) ? (raw.theme as Theme) : 'sunny',
    toolbarSide: toolbarSetting(raw),
    showCursors: raw.showCursors !== false,
    snapShapes: raw.snapShapes === true,
  }
  write(PREFS_KEY, prefs)
  return prefs
}

export function savePrefs(prefs: Prefs) {
  write(PREFS_KEY, prefs)
}

// The same list each time until it changes, as React's useSyncExternalStore needs.
let cached: { raw: string | null; list: RecentBoard[] } = { raw: null, list: [] }

export function recentBoards(): RecentBoard[] {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(RECENT_KEY)
  } catch {
    // blocked: no list
  }
  if (raw === cached.raw) return cached.list
  const parsed = read(RECENT_KEY)
  const list = !Array.isArray(parsed) ? [] : parsed
    .filter((b): b is RecentBoard => typeof b?.id === 'string' && typeof b?.openedAt === 'number')
    .map(b => ({ id: b.id, title: typeof b.title === 'string' ? b.title : '', openedAt: b.openedAt }))
    .sort((a, b) => b.openedAt - a.openedAt)
  cached = { raw, list }
  return list
}

const listeners = new Set<() => void>()
const changed = () => listeners.forEach(l => l())

export function rememberBoard(board: RecentBoard) {
  write(RECENT_KEY, [board, ...recentBoards().filter(b => b.id !== board.id)].slice(0, MAX_RECENT))
  changed()
}

export function forgetBoard(id: string) {
  write(RECENT_KEY, recentBoards().filter(b => b.id !== id))
  changed()
}

/** Empties this device's list (its boards moved into an account). */
export function clearRecentBoards() {
  try {
    localStorage.removeItem(RECENT_KEY)
  } catch {
    // blocked: nothing to clear
  }
  changed()
}

/** Where "your boards" come from: this device, or a signed-in account (account/account.ts).
 * The screens that list boards work the same with either. */
export interface BoardList {
  /** Newest first. The same array until the list changes. */
  list(): RecentBoard[]
  /** Puts a board at the top of the list, or updates its title. */
  remember(board: RecentBoard): void
  /** Takes a board off the list. The board itself stays. */
  forget(id: string): void
  /** Calls back when the list changes (in this tab or another). Returns an unsubscribe. */
  subscribe(onChange: () => void): () => void
  /** 'account' when the list is a signed-in account's, the same on every device. */
  where(): 'device' | 'account'
  /** Boards you made and deleted, the latest first: only an account has a trash. The same
   * array until it changes. */
  trash(): TrashedBoard[]
  /** Moves a board you made (`owned`) to the trash: nobody can open it until you restore
   * it. These three need the internet, and throw when they can't be done. */
  deleteBoard(id: string): Promise<void>
  restoreBoard(id: string): Promise<void>
  /** Deletes a board in the trash for good. */
  deleteForever(id: string): Promise<void>
  /** Asks the account again now (another device may have changed the list or trash). */
  refresh(): void
}

const NO_TRASH: TrashedBoard[] = []
const signInFirst = () => Promise.reject(new Error('Sign in to delete boards.'))

export const deviceBoards: BoardList = {
  list: recentBoards,
  remember: rememberBoard,
  forget: forgetBoard,
  subscribe(onChange) {
    const onStorage = (e: StorageEvent) => (e.key === RECENT_KEY || e.key === null) && onChange()
    listeners.add(onChange)
    window.addEventListener('storage', onStorage)
    return () => {
      listeners.delete(onChange)
      window.removeEventListener('storage', onStorage)
    }
  },
  where: () => 'device',
  trash: () => NO_TRASH,
  deleteBoard: signInFirst,
  restoreBoard: signInFirst,
  deleteForever: signInFirst,
  refresh: () => {},
}
