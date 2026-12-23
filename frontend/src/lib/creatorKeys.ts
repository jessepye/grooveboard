// The creator keys of boards started on this browser (shared/src/ids.ts), kept until an
// account claims them. "Start a new board" makes one; the board's first hello carries it,
// so the service keeps its hash; signed in (then, or the next time), the account claims
// the board with it, and the key is dropped. Only a board's owner can delete it.
//
// Keys for boards nobody signed in to claim are dropped after a while: by then the board
// has usually expired, and claiming it would only start an empty one.

import type { Claim } from '@grooveboard/shared'
import { newCreatorKey } from '@grooveboard/shared'

const KEY = 'grooveboard:made'
const KEEP_MS = 60 * 24 * 3600_000

type Made = Record<string, { key: string; at: number }>

function read(): Made {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Made) : {}
  } catch {
    return {}
  }
}

function write(made: Made) {
  try {
    if (Object.keys(made).length) localStorage.setItem(KEY, JSON.stringify(made))
    else localStorage.removeItem(KEY)
  } catch {
    // Storage full or blocked: the board can't be claimed later, and works all the same
    // (`unsaved` starts it).
  }
}

/** Keys made since the page opened. Storage may be blocked, and without its key a new
 * board can't be started at all. */
const unsaved = new Map<string, string>()

/** Where an account finds the keys to claim (a stand-in in tests). */
export interface CreatorKeys {
  /** Makes and keeps a key for a board this browser is starting. */
  make(board: string): string
  /** The key of a board started here and not claimed yet. */
  get(board: string): string | undefined
  /** Keys waiting to be claimed, oldest first. */
  waiting(): Claim[]
  /** Forgets keys: claimed, or refused. */
  drop(boards: string[]): void
}

export const creatorKeys: CreatorKeys = {
  make(board) {
    const key = newCreatorKey()
    unsaved.set(board, key)
    write({ ...read(), [board]: { key, at: Date.now() } })
    return key
  },
  get: board => read()[board]?.key ?? unsaved.get(board),
  waiting() {
    const made = read()
    const fresh = Object.entries(made).filter(([, m]) => typeof m?.key === 'string' && Date.now() - m.at < KEEP_MS)
    if (fresh.length !== Object.keys(made).length) write(Object.fromEntries(fresh))
    return fresh.sort(([, a], [, b]) => a.at - b.at).map(([board, m]) => ({ board, key: m.key }))
  },
  drop(boards) {
    const made = read()
    for (const b of boards) {
      delete made[b]
      unsaved.delete(b)
    }
    write(made)
  },
}
