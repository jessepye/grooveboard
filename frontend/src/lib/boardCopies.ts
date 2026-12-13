// Copies of the boards opened on this device, so a board you come back to shows at once
// instead of a blank page while the realtime service sends it (a second or two). The
// service's copy replaces it as soon as it arrives, with any changes made in between on
// top (realtime/session.ts), so a copy that's out of date is put right by itself.
//
// Kept in IndexedDB, not localStorage: a board can be up to 5 MB, about all that
// localStorage holds for the whole site. Only the boards opened last are kept
// (MAX_COPIES). Taking a board off your list, deleting it and signing out delete copies
// too (account/account.ts): on a shared Chromebook, the next person finds nothing of
// yours. Where IndexedDB is missing or blocked, nothing is kept and boards load as before.

import type { BoardState } from '@grooveboard/shared'

export interface BoardCopies {
  /** The copy kept last time, or null: none, or it can't be read. */
  load(id: string): Promise<BoardState | null>
  /** Keeps this copy in place of the last. */
  save(id: string, board: BoardState): Promise<void>
  remove(id: string): Promise<void>
  /** Deletes every copy. */
  clear(): Promise<void>
}

/** Boards kept. The ones saved longest ago go first. */
export const MAX_COPIES = 20

const DB_NAME = 'grooveboard'
const DB_VERSION = 1
const STORE = 'boards'
/** The shape of a kept copy: copies kept in another shape (by an older or newer version of
 * the app) are ignored, and replaced the next time the board opens. */
const FORMAT = 1

interface Kept {
  id: string
  /** When it was saved: the oldest go first. */
  at: number
  format: number
  board: BoardState
}

export function indexedDbCopies(idb: IDBFactory | undefined = globalThis.indexedDB, now: () => number = Date.now): BoardCopies {
  let opening: Promise<IDBDatabase | null> | null = null

  const open = () => (opening ??= new Promise<IDBDatabase | null>(resolve => {
    if (!idb) return resolve(null)
    try {
      const req = idb.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('at', 'at')
      req.onsuccess = () => {
        const db = req.result
        // A newer version of the app, in another tab, needs the database: let it have it.
        db.onversionchange = () => {
          db.close()
          opening = null
        }
        resolve(db)
      }
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null) // blocked by the browser's settings
    }
  }))

  /** One transaction; resolves with the request's result once it is done, or undefined if it failed. */
  async function run<T>(mode: IDBTransactionMode, request: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    const db = await open()
    if (!db) return undefined
    return new Promise(resolve => {
      try {
        const tx = db.transaction(STORE, mode)
        const req = request(tx.objectStore(STORE))
        tx.oncomplete = () => resolve(req ? req.result : undefined)
        tx.onerror = tx.onabort = () => resolve(undefined) // the disk is full, say: no copy
      } catch {
        resolve(undefined)
      }
    })
  }

  return {
    async load(id) {
      const kept = (await run('readonly', store => store.get(id) as IDBRequest<Kept | undefined>))
      return kept?.format === FORMAT && isBoard(kept.board) ? kept.board : null
    },
    async save(id, board) {
      await run('readwrite', store => {
        store.put({ id, at: now(), format: FORMAT, board } satisfies Kept)
        // Oldest first: the ones past MAX_COPIES go.
        const keys = store.index('at').getAllKeys()
        keys.onsuccess = () => {
          const extra = keys.result.length - MAX_COPIES
          if (extra > 0) for (const key of keys.result.slice(0, extra)) store.delete(key)
        }
      })
    },
    async remove(id) {
      await run('readwrite', store => store.delete(id))
    },
    async clear() {
      await run('readwrite', store => store.clear())
    },
  }
}

const isBoard = (b: unknown): b is BoardState =>
  typeof b === 'object' && b !== null &&
  typeof (b as BoardState).meta === 'object' && (b as BoardState).meta !== null &&
  typeof (b as BoardState).pages === 'object' && (b as BoardState).pages !== null

/** This device's copies. */
export const boardCopies: BoardCopies = indexedDbCopies()

