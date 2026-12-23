// The realtime service: what happens when a browser connects, sends a message, or
// leaves. Written against a Store and a Sender so the same code runs in Lambda (behind
// API Gateway's WebSocket API, with DynamoDB) and locally (a plain WebSocket server,
// in memory). See docs/architecture.md for the whole picture.
//
// A page that reconnects says so with its seat (protocol.ts), and replaces its old
// connection at once: one lost without a disconnect reaching the service (a phone asleep,
// a change of network) would otherwise stay on the board as a second you.
//
// A board in its owner's trash can't be opened: hello is answered with `board-deleted`
// and the connection closed. Moving a board to the trash closes everyone's connection to
// it the same way (endBoard, called by the accounts API).
//
// A short board id nobody has started, or whose board expired, is answered with `no-board`
// the same way, so a mistyped link says so rather than opening an empty board. Boards with
// the older UUIDs open empty, as they always have: those links are never typed, and pages
// opened before `no-board` existed don't know it.
//
// Every browser message is validated (parseClientMessage) and counted against the
// connection's rate limit before anything else. Board changes are stored first and then
// passed on to everyone else on the board, so someone who joins mid-change either finds
// it in the board they load or receives it as a message.

import { createHash } from 'node:crypto'
import {
  LIMITS, isBoardId, isShortBoardId, parseClientMessage,
  type ClientMessage, type ErrorCode, type PagedItem, type Peer, type ServerMessage,
} from '@grooveboard/shared'
import { hashCreatorKey, type ConnectionRecord, type Store } from '../store/types'
import type { Sender } from './sender'

export interface RealtimeConfig {
  /** The kill switch: refuse every new connection. */
  disabled: boolean
  /** Sites whose pages may connect (the browser's Origin header). Empty allows any. */
  allowedOrigins: string[]
  /** Mixed into IP hashes so the stored hashes can't be matched to addresses. */
  ipSalt: string
}

export interface Realtime {
  onConnect(e: { connectionId: string; board?: string; origin?: string; ip?: string }): Promise<{ status: number }>
  onDisconnect(e: { connectionId: string }): Promise<void>
  onMessage(e: { connectionId: string; body: string }): Promise<void>
}

export interface RealtimeDeps {
  store: Store
  sender: Sender
  config: RealtimeConfig
  now?: () => number
  log?: (entry: Record<string, unknown>) => void
}

/** Bytes of JSON per `state` or `del` message: under API Gateway's 128 KB, with room to spare. */
const CHUNK_BYTES = 96_000

export function createRealtime({ store, sender, config, now = Date.now, log = defaultLog }: RealtimeDeps): Realtime {
  const hashIp = (ip: string) => createHash('sha256').update(`${config.ipSalt}:${ip}`).digest('base64url').slice(0, 22)

  async function send(id: string, msg: ServerMessage) {
    if ((await sender.send(id, msg)) === 'gone') await store.removeConnection(id)
  }

  const error = (id: string, code: ErrorCode, message: string, extra: object = {}) =>
    send(id, { type: 'error', code, message, ...extra } as ServerMessage)

  /** Sends to every connection on the board, except `except`. */
  async function broadcast(board: string, msgs: ServerMessage[], except?: string) {
    const conns = await store.listConnections(board, now())
    await Promise.all(
      conns.filter(c => c.id !== except).map(async c => {
        for (const msg of msgs) {
          if ((await sender.send(c.id, msg)) === 'gone') {
            await store.removeConnection(c.id)
            return
          }
        }
      }),
    )
  }

  async function hello(conn: ConnectionRecord, msg: Extract<ClientMessage, { type: 'hello' }>) {
    const { id, board } = conn
    const opened = await store.openBoard(board, now(), msg.key && hashCreatorKey(msg.key))
    if (opened === 'trashed') {
      log({ event: 'refused', reason: 'board-deleted', board, conn: id })
      return shut(id)
    }
    if (opened === 'missing' && isShortBoardId(board)) {
      log({ event: 'refused', reason: 'no-board', conn: id })
      return closeWith(store, sender, id, NO_BOARD)
    }
    let present = await store.listConnections(board, now())
    const lost = msg.seat ? present.filter(c => c.id !== id && c.seat === msg.seat) : []
    if (lost.length) {
      for (const c of lost) {
        // Forgotten first, so the disconnect that closing it may bring announces nothing.
        await store.removeConnection(c.id)
        await sender.close(c.id)
      }
      present = present.filter(c => !lost.includes(c))
      await broadcast(board, lost.map(c => ({ type: 'leave', id: c.id }) as const), id)
      log({ event: 'replaced', board, conn: id, lost: lost.length })
    }
    if (present.length > LIMITS.maxPeersPerBoard) {
      await error(id, 'room-full', `This board already has ${LIMITS.maxPeersPerBoard} people on it.`)
      await sender.close(id)
      return
    }
    const where = msg.page === undefined ? {} : { page: msg.page }
    await store.setPresence(id, board, { name: msg.name, color: msg.color, ...where, ...(msg.seat ? { seat: msg.seat } : {}) }, now())
    const [meta, items] = await Promise.all([store.getMeta(board), store.loadItems(board)])
    // Field by field: a connection's seat stays here.
    const peers = present.flatMap((c): Peer[] =>
      c.id !== id && c.name && c.color ? [{ id: c.id, name: c.name, color: c.color, ...(c.page === undefined ? {} : { page: c.page }) }] : [])
    await send(id, { type: 'welcome', you: id, peers, meta })
    const chunks = chunkItems(items, CHUNK_BYTES)
    for (let i = 0; i < chunks.length; i++) {
      await send(id, { type: 'state', items: chunks[i], done: i === chunks.length - 1 })
    }
    await broadcast(board, [{ type: 'join', peer: { id, name: msg.name, color: msg.color, ...where } }], id)
    log({ event: 'hello', board, conn: id, items: items.length, peers: peers.length })
  }

  /** Tells a connection its board was deleted, and ends it. */
  const shut = (id: string) => closeWith(store, sender, id, DELETED)

  async function handle(conn: ConnectionRecord, msg: ClientMessage) {
    const { id, board } = conn
    switch (msg.type) {
      case 'hello':
        return hello(conn, msg)
      case 'add': {
        const result = await store.addItems(board, msg.page, msg.items, now())
        if (!result.ok && result.reason === 'board-deleted') return shut(id)
        if (!result.ok) {
          return error(id, 'board-full', 'This board is full. Clear a page or start a new board.', {
            page: msg.page, ids: msg.items.map(i => i.id),
          })
        }
        return broadcast(board, [msg], id)
      }
      case 'update': {
        const won = await Promise.all(msg.items.map(item => store.updateItem(board, msg.page, item, now())))
        const items = msg.items.filter((_, i) => won[i])
        if (items.length) await broadcast(board, [{ type: 'update', page: msg.page, items }], id)
        return
      }
      case 'del': {
        const ids = await store.deleteItems(board, msg.page, msg.ids)
        if (ids.length) await broadcast(board, [{ type: 'del', page: msg.page, ids }], id)
        return
      }
      case 'clear': {
        const ids = await store.clearPage(board, msg.page)
        const msgs = chunkIds(ids, CHUNK_BYTES).map(chunk => ({ type: 'del', page: msg.page, ids: chunk }) as const)
        if (msgs.length) await broadcast(board, msgs) // the sender too: see protocol.ts
        return
      }
      case 'meta':
        if (!(await store.setMeta(board, msg.meta, now()))) return shut(id)
        return broadcast(board, [msg], id)
      case 'cursor':
        return broadcast(board, [msg.page === null ? { type: 'cursor', from: id, page: null } : { type: 'cursor', from: id, page: msg.page, x: msg.x, y: msg.y }], id)
      case 'live':
        return broadcast(board, [{ type: 'live', from: id, page: msg.page, ink: msg.ink }], id)
      case 'page':
        await store.setPage(id, board, msg.page)
        return broadcast(board, [{ type: 'page', from: id, page: msg.page }], id)
      case 'ping':
        return
    }
  }

  return {
    async onConnect({ connectionId, board, origin, ip }) {
      if (config.disabled) return { status: 503 }
      if (!isBoardId(board)) return { status: 400 }
      if (config.allowedOrigins.length && !config.allowedOrigins.includes(origin ?? '')) {
        log({ event: 'refused', reason: 'origin', origin })
        return { status: 403 }
      }
      const ipHash = hashIp(ip ?? 'unknown')
      if ((await store.countConnectionsFromIp(ipHash, now())) >= LIMITS.maxConnectionsPerIp) {
        log({ event: 'refused', reason: 'ip-cap', board })
        return { status: 429 }
      }
      await store.addConnection({ id: connectionId, board, ipHash, now: now() })
      return { status: 200 }
    },

    async onDisconnect({ connectionId }) {
      const conn = await store.removeConnection(connectionId)
      if (conn) await broadcast(conn.board, [{ type: 'leave', id: connectionId }])
    },

    async onMessage({ connectionId, body }) {
      const parsed = parseClientMessage(body, now())
      if (!parsed.ok) {
        log({ event: 'invalid', conn: connectionId, error: parsed.error })
        return error(connectionId, 'invalid', parsed.error)
      }
      const use = await store.useConnection(connectionId, now())
      if (!use) return error(connectionId, 'not-joined', 'Reconnect to the board first.')
      if (!use.allowed) {
        log({ event: 'rate-limited', conn: connectionId, board: use.conn.board })
        return
      }
      await handle(use.conn, parsed.msg)
    },
  }
}

const DELETED: ServerMessage = { type: 'error', code: 'board-deleted', message: 'This board was deleted.' }
const NO_BOARD: ServerMessage = { type: 'error', code: 'no-board', message: 'There is no board with this link.' }

async function closeWith(store: Pick<Store, 'removeConnection'>, sender: Sender, id: string, why: ServerMessage) {
  await sender.send(id, why)
  await sender.close(id)
  await store.removeConnection(id)
}

/** Ends everyone's connection to a board that was just moved to the trash or deleted,
 * telling each browser why. The accounts API calls this. */
export async function endBoard({ store, sender, now = Date.now }: Pick<RealtimeDeps, 'store' | 'sender' | 'now'>, board: string) {
  const conns = await store.listConnections(board, now())
  await Promise.all(conns.map(c => closeWith(store, sender, c.id, DELETED)))
}

/** Splits items into groups whose JSON stays under maxBytes. Always at least one group. */
export function chunkItems(items: PagedItem[], maxBytes: number): PagedItem[][] {
  const chunks: PagedItem[][] = [[]]
  let size = 2
  for (const entry of items) {
    const n = Buffer.byteLength(JSON.stringify(entry)) + 1
    if (size + n > maxBytes && chunks.at(-1)!.length) {
      chunks.push([])
      size = 2
    }
    chunks.at(-1)!.push(entry)
    size += n
  }
  return chunks
}

function chunkIds(ids: string[], maxBytes: number): string[][] {
  const out: string[][] = []
  let size = 0
  for (const id of ids) {
    if (!out.length || size + id.length + 3 > maxBytes) {
      out.push([])
      size = 2
    }
    out.at(-1)!.push(id)
    size += id.length + 3
  }
  return out
}

const defaultLog = (entry: Record<string, unknown>) => console.log(JSON.stringify(entry))
