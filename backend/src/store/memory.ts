// The Store kept in memory: for `npm run dev` and unit tests. It behaves like the
// DynamoDB one (same contract tests), minus durability: a restart forgets everything.

import { DEFAULT_META, LIMITS, type BoardMeta, type Item, type PagedItem } from '@grooveboard/shared'
import {
  CONNECTION_TTL_MS, DAY_MS, itemBytes,
  type AddResult, type BoardConnection, type BoardState, type ConnectionRecord, type OpenResult, type OwnedBoard, type Presence, type Store,
} from './types'

interface Conn extends ConnectionRecord {
  expiresAt: number
  window: number
  count: number
  name?: string
  color?: string
  page?: number
  seat?: string
}

interface Board {
  meta: Partial<BoardMeta>
  items: Map<string, { page: number; item: Item; bytes: number }>
  bytes: number
  expiresAt: number
  keyHash?: string
  owner?: string
  trashedAt?: number
}

export interface BoardLimits {
  maxBoardItems: number
  maxBoardBytes: number
}

export class MemoryStore implements Store {
  limits: BoardLimits = { maxBoardItems: LIMITS.maxBoardItems, maxBoardBytes: LIMITS.maxBoardBytes }
  private conns = new Map<string, Conn>()
  private boards = new Map<string, Board>()

  /** Everything held, for tests that check what is (not) stored. */
  dump() {
    return { conns: [...this.conns.values()], boards: [...this.boards.entries()] }
  }

  async addConnection({ id, board, ipHash, now }: { id: string; board: string; ipHash: string; now: number }) {
    this.conns.set(id, { id, board, ipHash, connectedAt: now, expiresAt: now + CONNECTION_TTL_MS, window: windowOf(now), count: 0 })
  }

  async removeConnection(id: string) {
    const c = this.conns.get(id)
    if (!c) return null
    this.conns.delete(id)
    return record(c)
  }

  async useConnection(id: string, now: number) {
    const c = this.conns.get(id)
    if (!c) return null
    const w = windowOf(now)
    if (w !== c.window) {
      c.window = w
      c.count = 0
    }
    if (c.count >= LIMITS.maxMessagesPerWindow) return { conn: record(c), allowed: false }
    c.count++
    return { conn: record(c), allowed: true }
  }

  async setPresence(id: string, _board: string, who: Presence) {
    const c = this.conns.get(id)
    if (c) Object.assign(c, who)
  }

  async setPage(id: string, _board: string, page: number) {
    const c = this.conns.get(id)
    if (c) c.page = page
  }

  async listConnections(board: string, now: number): Promise<BoardConnection[]> {
    return [...this.conns.values()]
      .filter(c => c.board === board && c.expiresAt > now)
      .map(c => (c.name
        ? { id: c.id, name: c.name, color: c.color, ...(c.page === undefined ? {} : { page: c.page }), ...(c.seat === undefined ? {} : { seat: c.seat }) }
        : { id: c.id }))
  }

  async countConnectionsFromIp(ipHash: string, now: number) {
    return [...this.conns.values()].filter(c => c.ipHash === ipHash && c.expiresAt > now).length
  }

  async getMeta(board: string): Promise<BoardMeta> {
    return { ...DEFAULT_META, ...this.boards.get(board)?.meta }
  }

  async setMeta(board: string, meta: Partial<BoardMeta>, now: number) {
    if (this.boards.get(board)?.trashedAt !== undefined) return false
    const b = this.board(board, now)
    b.meta = { ...b.meta, ...meta }
    return true
  }

  async openBoard(board: string, now: number, keyHash?: string): Promise<OpenResult> {
    const b = this.boards.get(board)
    if (b?.trashedAt !== undefined) return 'trashed'
    if (b) b.expiresAt = now + LIMITS.retentionDays * DAY_MS
    else if (keyHash) this.board(board, now).keyHash = keyHash
    else return 'missing'
    return 'open'
  }

  async addItems(board: string, page: number, items: Item[], now: number): Promise<AddResult> {
    if (this.boards.get(board)?.trashedAt !== undefined) return { ok: false, reason: 'board-deleted' }
    const b = this.board(board, now)
    const sizes = items.map(itemBytes)
    const bytes = sizes.reduce((a, s) => a + s, 0)
    if (b.items.size + items.length > this.limits.maxBoardItems || b.bytes + bytes > this.limits.maxBoardBytes) {
      return { ok: false, reason: 'board-full' }
    }
    items.forEach((item, i) => b.items.set(key(page, item.id), { page, item, bytes: sizes[i] }))
    b.bytes += bytes
    return { ok: true }
  }

  async updateItem(board: string, page: number, item: Item) {
    const entry = this.boards.get(board)?.items.get(key(page, item.id))
    if (!entry || entry.item.u > item.u) return false
    entry.item = item
    return true
  }

  async deleteItems(board: string, page: number, ids: string[]) {
    const b = this.boards.get(board)
    if (!b) return []
    const deleted: string[] = []
    for (const id of new Set(ids)) {
      const entry = b.items.get(key(page, id))
      if (!entry) continue
      b.items.delete(key(page, id))
      b.bytes -= entry.bytes
      deleted.push(id)
    }
    return deleted
  }

  async clearPage(board: string, page: number) {
    const b = this.boards.get(board)
    if (!b) return []
    const ids = [...b.items.values()].filter(e => e.page === page).map(e => e.item.id)
    return this.deleteItems(board, page, ids)
  }

  async loadItems(board: string): Promise<PagedItem[]> {
    return [...(this.boards.get(board)?.items.values() ?? [])].map(({ page, item }) => ({ page, item }))
  }

  async deleteBoard(board: string) {
    this.boards.delete(board)
  }

  async claimBoard(board: string, keyHash: string, owner: string, now: number) {
    const b = this.boards.get(board)
    if (b && (b.trashedAt !== undefined || b.keyHash !== keyHash || (b.owner && b.owner !== owner))) return false
    const claimed = b ?? this.board(board, now)
    claimed.keyHash = keyHash
    claimed.owner = owner
    return true
  }

  async ownedBoards(owner: string): Promise<OwnedBoard[]> {
    return [...this.boards.entries()]
      .filter(([, b]) => b.owner === owner)
      .map(([id, b]) => ({ id, title: b.meta.title ?? DEFAULT_META.title, ...(b.trashedAt === undefined ? {} : { trashedAt: b.trashedAt }) }))
  }

  async trashBoard(board: string, owner: string, now: number) {
    const b = this.boards.get(board)
    if (!b || b.owner !== owner || b.trashedAt !== undefined) return false
    b.trashedAt = now
    b.expiresAt = now + LIMITS.trashDays * DAY_MS
    return true
  }

  async restoreBoard(board: string, owner: string, now: number) {
    const b = this.boards.get(board)
    if (!b || b.owner !== owner || b.trashedAt === undefined) return false
    delete b.trashedAt
    b.expiresAt = now + LIMITS.retentionDays * DAY_MS
    return true
  }

  async destroyBoard(board: string, owner: string, now: number): Promise<BoardState | null> {
    const b = this.boards.get(board)
    if (!b || b.owner !== owner) return null
    const was: BoardState = b.trashedAt === undefined ? 'open' : 'trashed'
    // What DynamoDB keeps until its TTL removes it: a board nobody owns or can open.
    this.boards.set(board, { meta: {}, items: new Map(), bytes: 0, expiresAt: now, trashedAt: b.trashedAt ?? now })
    return was
  }

  private board(id: string, now: number): Board {
    let b = this.boards.get(id)
    if (!b) {
      b = { meta: {}, items: new Map(), bytes: 0, expiresAt: 0 }
      this.boards.set(id, b)
    }
    b.expiresAt = now + LIMITS.retentionDays * DAY_MS
    return b
  }
}

const key = (page: number, id: string) => `${page}#${id}`
const windowOf = (now: number) => Math.floor(now / (LIMITS.rateWindowSeconds * 1000))
const record = ({ id, board, ipHash, connectedAt }: Conn): ConnectionRecord => ({ id, board, ipHash, connectedAt })
