// Accounts: what a signed-in person's account keeps, and the checks the accounts API
// runs on everything a browser sends it (the same checks the browser can run first).
//
// An account keeps its settings and its boards list, and owns the boards it made:
//   - settings: the made-up name and color others see, theme, toolbar side, and the
//     switches in Settings, so they follow you to another device;
//   - your boards: the id, title and when you last opened each board, so "Your boards"
//     is the same list on every device;
//   - the boards it made (claimed with the creator key of the browser that started them,
//     ids.ts): only it can delete them. A deleted board goes to the account's trash,
//     where nobody can open it, and is deleted for good LIMITS.trashDays later, or at
//     once with "Delete forever". Deleting the account deletes every board it made.
// Signing in (email and password) is Amazon Cognito's job; the accounts API only ever
// sees the account's id, from a token Cognito signed (docs/architecture.md, "Accounts").
//
// Accounts API (https://api.<domain>; locally http://<host>:3001/api):
//   GET    /me              → {prefs, boards}    prefs is null until the first save
//   PUT    /me/prefs        {prefs}              replaces the settings
//   POST   /me/boards       {boards}             adds boards, or updates them if newer
//   DELETE /me/boards/<id>                       takes one off the list (the board stays)
//   POST   /me/claims       {claims}  → {owned}  claims boards made on this browser
//   POST   /me/boards/<id>/trash                 moves a board you made to the trash
//   POST   /me/boards/<id>/restore               takes it back out of the trash
//   DELETE /me/trash/<id>                        deletes a board in the trash for good
//   DELETE /me                                   deletes the account, all it keeps, and
//                                                every board it made

import { isBoardId, isCreatorKey } from './ids'
import { LIMITS } from './limits'
import { isFriendlyName, isPeerColor } from './names'

export const THEMES = ['sunny', 'ocean', 'grape', 'mint'] as const
export type Theme = (typeof THEMES)[number]
export const TOOLBAR_POSITIONS = ['left', 'bottom', 'right', 'top'] as const
export type ToolbarPosition = (typeof TOOLBAR_POSITIONS)[number]
/** Where you want the toolbar: 'auto' puts it on the side that leaves the page the most
 * room, and moves it when the screen turns. */
export const TOOLBAR_SETTINGS = ['auto', ...TOOLBAR_POSITIONS] as const
export type ToolbarSetting = (typeof TOOLBAR_SETTINGS)[number]

export interface UserPrefs {
  name: string
  color: string
  theme: Theme
  toolbarSide: ToolbarSetting
  showCursors: boolean
  /** Pen strokes held still at the end snap to neat shapes. Off unless turned on. */
  snapShapes: boolean
}

/** A board on someone's list: on this device, or in their account. */
export interface SavedBoard {
  id: string
  title: string
  /** When they last opened it (ms). The newer of two copies wins, title and all. */
  openedAt: number
}

/** A board in its owner's trash. */
export interface TrashedBoard {
  id: string
  title: string
  /** When it went in the trash (ms); it is deleted for good LIMITS.trashDays later. */
  trashedAt: number
}

export interface AccountData {
  prefs: UserPrefs | null
  boards: SavedBoard[]
  /** Boards this account made, out of the trash: it can delete them. */
  owned: string[]
  /** This account's boards in the trash, the latest deleted first. */
  trash: TrashedBoard[]
}

/** "I started this board here": a board id and the creator key this browser made for it. */
export interface Claim {
  board: string
  key: string
}

/** When a board in the trash is deleted for good. */
export const trashEndsAt = (b: TrashedBoard) => b.trashedAt + LIMITS.trashDays * 24 * 3600_000

/** The newest first. */
export const byOpenedAt = (a: SavedBoard, b: SavedBoard) => b.openedAt - a.openedAt

/** Two lists of boards as one: each board once, the copy opened last. */
export function mergeBoards(...lists: SavedBoard[][]): SavedBoard[] {
  const out = new Map<string, SavedBoard>()
  for (const list of lists) {
    for (const b of list) {
      const had = out.get(b.id)
      if (!had || b.openedAt > had.openedAt) out.set(b.id, b)
    }
  }
  return [...out.values()].sort(byOpenedAt)
}

export const samePrefs = (a: UserPrefs | null, b: UserPrefs | null): boolean =>
  a === b || (!!a && !!b && (Object.keys(a) as (keyof UserPrefs)[]).every(k => a[k] === b[k]))

// ─── validation ───────────────────────────────────────────────────────────────

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string }

/** Times before this are not real "opened at" times (GrooveBoard didn't exist). */
const EARLIEST = Date.UTC(2026, 0, 1)

class Invalid extends Error {}
const fail = (why: string): never => {
  throw new Invalid(why)
}
type Obj = Record<string, unknown>
const obj = (v: unknown, what: string): Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : fail(`${what} must be an object`)
const oneOf = <T extends string>(v: unknown, what: string, options: readonly T[]): T =>
  options.includes(v as T) ? (v as T) : fail(`${what} is not one of ${options.join(', ')}`)
const bool = (v: unknown, what: string): boolean => (typeof v === 'boolean' ? v : fail(`${what} must be true or false`))

function checked<T>(make: () => T): Checked<T> {
  try {
    return { ok: true, value: make() }
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: err.message }
    throw err
  }
}

function prefs(v: unknown): UserPrefs {
  const o = obj(v, 'prefs')
  if (!isFriendlyName(o.name)) fail('name must come from the name lists')
  if (!isPeerColor(o.color)) fail('color must come from the peer colors')
  return {
    name: o.name as string,
    color: o.color as string,
    theme: oneOf(o.theme, 'theme', THEMES),
    toolbarSide: oneOf(o.toolbarSide, 'toolbarSide', TOOLBAR_SETTINGS),
    showCursors: bool(o.showCursors, 'showCursors'),
    snapShapes: bool(o.snapShapes, 'snapShapes'),
  }
}

function board(v: unknown, now: number): SavedBoard {
  const o = obj(v, 'board')
  if (!isBoardId(o.id)) fail('id must be a board id')
  if (typeof o.title !== 'string' || o.title.length > LIMITS.maxTitleLength) fail(`title must be text of at most ${LIMITS.maxTitleLength} characters`)
  const at = o.openedAt
  if (!Number.isInteger(at) || (at as number) < EARLIEST || (at as number) > now + LIMITS.maxClockSkewMs) fail('openedAt out of range')
  return { id: (o.id as string).toLowerCase(), title: o.title as string, openedAt: at as number }
}

/** The body of PUT /me/prefs: {prefs}. Unknown fields are dropped. */
export const parsePrefsBody = (body: unknown): Checked<UserPrefs> => checked(() => prefs(obj(body, 'body').prefs))

/** Settings saved before (by this app or an older one), or null if they don't pass. */
export const checkPrefs = (v: unknown): UserPrefs | null => {
  const r = checked(() => prefs(v))
  return r.ok ? r.value : null
}

/** The body of POST /me/claims: {claims}, 1 to LIMITS.maxBoardsPerRequest of them. */
export function parseClaimsBody(body: unknown): Checked<Claim[]> {
  return checked(() => {
    const list = obj(body, 'body').claims
    if (!Array.isArray(list) || list.length < 1 || list.length > LIMITS.maxBoardsPerRequest) {
      fail(`claims must hold 1 to ${LIMITS.maxBoardsPerRequest} claims`)
    }
    const out = new Map<string, Claim>()
    for (const v of list as unknown[]) {
      const o = obj(v, 'claim')
      if (!isBoardId(o.board)) fail('board must be a board id')
      if (!isCreatorKey(o.key)) fail('key must be a creator key')
      const board = (o.board as string).toLowerCase()
      out.set(board, { board, key: o.key as string })
    }
    return [...out.values()]
  })
}

/** The body of POST /me/boards: {boards}, 1 to LIMITS.maxBoardsPerRequest of them. */
export function parseBoardsBody(body: unknown, now: number = Date.now()): Checked<SavedBoard[]> {
  return checked(() => {
    const list = obj(body, 'body').boards
    if (!Array.isArray(list) || list.length < 1 || list.length > LIMITS.maxBoardsPerRequest) {
      fail(`boards must hold 1 to ${LIMITS.maxBoardsPerRequest} boards`)
    }
    return mergeBoards((list as unknown[]).map(b => board(b, now)))
  })
}
