// Things this browser remembers (localStorage): your made-up name and color, your
// settings, and the boards you opened recently. Nothing here leaves the browser except
// the name and color, which others on a board see.

import { isFriendlyName, isPeerColor, randomIdentity } from '@grooveboard/shared'

export type Theme = 'sunny' | 'ocean' | 'grape' | 'mint'
export type ToolbarPosition = 'left' | 'right' | 'top' | 'bottom'
export const THEMES: Theme[] = ['sunny', 'ocean', 'grape', 'mint']
export const TOOLBAR_POSITIONS: ToolbarPosition[] = ['left', 'bottom', 'right', 'top']

export interface Prefs {
  name: string
  color: string
  theme: Theme
  toolbar: ToolbarPosition
  showCursors: boolean
  /** Pen strokes held still at the end snap to neat shapes. Off unless turned on. */
  snapShapes: boolean
}

export interface RecentBoard {
  id: string
  title: string
  openedAt: number
}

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

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage full or blocked (private mode): the app still works, it just forgets.
  }
}

export function loadPrefs(): Prefs {
  const raw = (read(PREFS_KEY) ?? {}) as Partial<Record<keyof Prefs, unknown>>
  let { name, color } = raw
  if (!isFriendlyName(name) || !isPeerColor(color)) {
    ;({ name, color } = randomIdentity())
  }
  const prefs: Prefs = {
    name: name as string,
    color: color as string,
    theme: THEMES.includes(raw.theme as Theme) ? (raw.theme as Theme) : 'sunny',
    toolbar: TOOLBAR_POSITIONS.includes(raw.toolbar as ToolbarPosition) ? (raw.toolbar as ToolbarPosition) : 'left',
    showCursors: raw.showCursors !== false,
    snapShapes: raw.snapShapes === true,
  }
  write(PREFS_KEY, prefs)
  return prefs
}

export function savePrefs(prefs: Prefs) {
  write(PREFS_KEY, prefs)
}

export function recentBoards(): RecentBoard[] {
  const raw = read(RECENT_KEY)
  if (!Array.isArray(raw)) return []
  return raw
    .filter((b): b is RecentBoard => typeof b?.id === 'string' && typeof b?.openedAt === 'number')
    .map(b => ({ id: b.id, title: typeof b.title === 'string' ? b.title : '', openedAt: b.openedAt }))
    .sort((a, b) => b.openedAt - a.openedAt)
}

export function rememberBoard(board: RecentBoard) {
  write(RECENT_KEY, [board, ...recentBoards().filter(b => b.id !== board.id)].slice(0, MAX_RECENT))
}

export function forgetBoard(id: string) {
  write(RECENT_KEY, recentBoards().filter(b => b.id !== id))
}

/** Where "your boards" come from. Today that's this device; with accounts it can be the
 * account, and the screens that list boards stay as they are. */
export interface BoardList {
  list(): RecentBoard[]
  /** Takes a board off the list. The board itself stays. */
  forget(id: string): void
}

export const deviceBoards: BoardList = { list: recentBoards, forget: forgetBoard }
