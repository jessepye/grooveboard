// Where the realtime service keeps boards and connections. Two implementations pass the
// same tests (store.contract.ts): MemoryStore for local development, DynamoStore in AWS.

import type { BoardMeta, Item, PagedItem } from '@grooveboard/shared'

export interface ConnectionRecord {
  id: string
  board: string
  /** A salted hash of the IP address; the address itself is never stored. */
  ipHash: string
  connectedAt: number
}

/** A connection on a board. Name and color appear once it has said hello. */
export interface BoardConnection {
  id: string
  name?: string
  color?: string
  /** The page they are looking at, once they have said. */
  page?: number
}

export type AddResult = { ok: true } | { ok: false; reason: 'board-full' }

export interface Store {
  addConnection(c: { id: string; board: string; ipHash: string; now: number }): Promise<void>
  /** Forgets a connection; returns what it was, or null if it was unknown. */
  removeConnection(id: string): Promise<ConnectionRecord | null>
  /** Looks a connection up and counts one message against its rate window.
   * Null when the connection is unknown. */
  useConnection(id: string, now: number): Promise<{ conn: ConnectionRecord; allowed: boolean } | null>
  setPresence(id: string, board: string, who: { name: string; color: string; page?: number }, now: number): Promise<void>
  /** The page a connection is looking at. Does nothing for a connection that is gone. */
  setPage(id: string, board: string, page: number): Promise<void>
  /** Open connections on a board (read consistently: someone who just joined is included). */
  listConnections(board: string, now: number): Promise<BoardConnection[]>
  countConnectionsFromIp(ipHash: string, now: number): Promise<number>

  getMeta(board: string): Promise<BoardMeta>
  setMeta(board: string, meta: Partial<BoardMeta>, now: number): Promise<void>
  /** Keeps a board that exists for another retention period (it was opened). */
  touchBoard(board: string, now: number): Promise<void>
  /** Adds items, unless that would take the board past its item or size limit. */
  addItems(board: string, page: number, items: Item[], now: number): Promise<AddResult>
  /** Replaces an item if it still exists and the new version is newer. */
  updateItem(board: string, page: number, item: Item, now: number): Promise<boolean>
  /** Returns the ids that were there and are now deleted. */
  deleteItems(board: string, page: number, ids: string[]): Promise<string[]>
  /** Deletes everything on a page; returns the ids deleted. */
  clearPage(board: string, page: number): Promise<string[]>
  loadItems(board: string): Promise<PagedItem[]>
  /** Removes everything stored for a board (retention cleanup). */
  deleteBoard(board: string): Promise<void>
}

export const CONNECTION_TTL_MS = (2 * 60 + 15) * 60_000 // API Gateway ends connections at 2 hours
export const DAY_MS = 24 * 3600_000

/** Bytes a stored item counts against the board's size limit. */
export const itemBytes = (item: Item): number => Buffer.byteLength(JSON.stringify(item))
