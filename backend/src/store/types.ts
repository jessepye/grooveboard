// Where the realtime service keeps boards and connections. Two implementations pass the
// same tests (store.contract.ts): MemoryStore for local development, DynamoStore in AWS.

import { createHash } from 'node:crypto'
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
  /** The seat of the open page it belongs to, if it said (protocol.ts). Never sent to browsers. */
  seat?: string
}

/** What hello says about a connection. */
export interface Presence {
  name: string
  color: string
  page?: number
  seat?: string
}

export type AddResult = { ok: true } | { ok: false; reason: 'board-full' | 'board-deleted' }

/** 'trashed': in its owner's trash, or deleted for good and waiting to be removed. */
export type BoardState = 'open' | 'trashed'
/** 'missing': never started, or expired and removed. */
export type OpenResult = BoardState | 'missing'

/** A board an account made, as its owner sees it. */
export interface OwnedBoard {
  id: string
  title: string
  /** Set while it is in the trash. */
  trashedAt?: number
}

export interface Store {
  addConnection(c: { id: string; board: string; ipHash: string; now: number }): Promise<void>
  /** Forgets a connection; returns what it was, or null if it was unknown. */
  removeConnection(id: string): Promise<ConnectionRecord | null>
  /** Looks a connection up and counts one message against its rate window.
   * Null when the connection is unknown. */
  useConnection(id: string, now: number): Promise<{ conn: ConnectionRecord; allowed: boolean } | null>
  setPresence(id: string, board: string, who: Presence, now: number): Promise<void>
  /** The page a connection is looking at. Does nothing for a connection that is gone. */
  setPage(id: string, board: string, page: number): Promise<void>
  /** Open connections on a board (read consistently: someone who just joined is included). */
  listConnections(board: string, now: number): Promise<BoardConnection[]>
  countConnectionsFromIp(ipHash: string, now: number): Promise<number>

  getMeta(board: string): Promise<BoardMeta>
  /** Saves settings; false (and nothing saved) if the board is in the trash. */
  setMeta(board: string, meta: Partial<BoardMeta>, now: number): Promise<boolean>
  /** Someone opens the board. An open board is kept for another retention period; one in
   * the trash is left alone. A board that doesn't exist yet is started if `keyHash` (the
   * hash of its creator's key) comes along, so the creator can claim it later; without
   * one it is 'missing', and nothing is saved. */
  openBoard(board: string, now: number, keyHash?: string): Promise<OpenResult>
  /** Adds items, unless that would take the board past its item or size limit, or it is
   * in the trash. */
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

  // Ownership (the accounts API). `owner` is the account's id.
  /** Makes `owner` the board's owner if `keyHash` is the hash of its creator's key, or
   * the board doesn't exist yet (then it starts it). False if someone else made it or
   * owns it, or it is in the trash. */
  claimBoard(board: string, keyHash: string, owner: string, now: number): Promise<boolean>
  /** The boards an account owns, in the trash or not. */
  ownedBoards(owner: string): Promise<OwnedBoard[]>
  /** Moves a board its owner made to the trash: nobody can open it, and it is deleted
   * LIMITS.trashDays later. False if it isn't theirs or is in the trash already. */
  trashBoard(board: string, owner: string, now: number): Promise<boolean>
  /** Takes a board out of its owner's trash. False if it isn't theirs or isn't there. */
  restoreBoard(board: string, owner: string, now: number): Promise<boolean>
  /** Deletes a board its owner made, for good: it stops being anyone's, can't be opened
   * or restored, and is removed (in DynamoDB, by TTL and the cleanup function). Returns
   * what it was, or null if it isn't theirs. */
  destroyBoard(board: string, owner: string, now: number): Promise<BoardState | null>
}

/** What the service keeps of a creator key (shared/src/ids.ts): never the key itself. */
export const hashCreatorKey = (key: string): string => createHash('sha256').update(key).digest('base64url')

export const CONNECTION_TTL_MS = (2 * 60 + 15) * 60_000 // API Gateway ends connections at 2 hours
export const DAY_MS = 24 * 3600_000

/** Bytes a stored item counts against the board's size limit. */
export const itemBytes = (item: Item): number => Buffer.byteLength(JSON.stringify(item))
