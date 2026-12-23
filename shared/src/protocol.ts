// The wire protocol between the browser and the realtime service: JSON text messages
// over one WebSocket per board. API Gateway passes every message to the realtime function.
//
// Browser → service                       Service → browser
//   hello  {name, color, page?, key?, seat?} welcome {you, peers, meta}   reply to hello
//   add    {page, items}                     state   {items, done}        the board, in chunks
//   update {page, items}                     add / update / del / meta    someone's change
//   del    {page, ids}                       join {peer} / leave {id}     who's here
//   clear  {page}                            page {from, page}            the page they're on
//   meta   {meta}                            cursor {from, page, x, y}    where they point
//   cursor {page, x, y} | {page: null}       live {from, page, ink}       ink being drawn
//   live   {page, ink}                       error {code, message}
//   page   {page}   the page you're looking at (so others can follow you)
//   ping   keeps the connection open (API Gateway closes it after 10 idle minutes)
//
// `update` carries several items so a group that is moved, resized or turned together
// is one message (API Gateway bills per message), not one per item.
//
// `clear` is answered with `del` messages naming what was removed, sent to everyone
// including the sender, so screens agree even when a stroke lands during the clear.
//
// `key` in hello is the creator key of a board this browser started (ids.ts): the first
// hello on a new board stores its hash, and an account can later claim the board with
// the key (the accounts API, account.ts). A board in its owner's trash answers hello
// with error `board-deleted` and closes the connection, and so does a board that is
// moved to the trash while people are on it.
//
// A hello without a key, on a short board id nobody has started, is answered with error
// `no-board` and the connection closed: a mistyped link, or a board that expired.
//
// `seat` in hello is the open page's seat (ids.ts), the same across its reconnects. A
// hello with the seat of another connection on the board replaces that connection: it
// was lost without the service hearing (a phone asleep, a change of network), and would
// otherwise linger as a second you until API Gateway notices. Seats are never sent out.
//
// Every message from a browser goes through parseClientMessage before anything acts on
// it: unknown types and fields are dropped, sizes and ranges are checked.

import { LIMITS } from './limits'
import { isFriendlyName, isPeerColor } from './names'
import { isCreatorKey, isItemId, isSeat } from './ids'
import {
  BACKGROUNDS, INK_TOOLS, PAGE_HEIGHT, PAGE_WIDTH, SHAPE_KINDS, STAMP_KINDS,
  type BoardMeta, type Item, type LiveInk, type PagedItem, type Peer, type Shape,
} from './model'

/** API Gateway refuses WebSocket messages over 128 KB. */
export const MAX_MESSAGE_BYTES = 128 * 1024

export type ClientMessage =
  | { type: 'hello'; name: string; color: string; page?: number; key?: string; seat?: string }
  | { type: 'add'; page: number; items: Item[] }
  | { type: 'update'; page: number; items: Item[] }
  | { type: 'del'; page: number; ids: string[] }
  | { type: 'clear'; page: number }
  | { type: 'meta'; meta: Partial<BoardMeta> }
  | { type: 'cursor'; page: number; x: number; y: number }
  | { type: 'cursor'; page: null }
  | { type: 'live'; page: number; ink: LiveInk }
  | { type: 'page'; page: number }
  | { type: 'ping' }

export type ErrorCode =
  | 'invalid' // the message failed validation
  | 'board-full' // the board reached its item or size limit
  | 'room-full' // too many people on the board
  | 'not-joined' // a message before hello, or from an unknown connection
  | 'unavailable' // the service is switched off
  | 'board-deleted' // the board is in the trash, or deleted for good
  | 'no-board' // nobody started a board with this id, or it expired

export type ServerMessage =
  | { type: 'welcome'; you: string; peers: Peer[]; meta: BoardMeta }
  | { type: 'state'; items: PagedItem[]; done: boolean }
  | { type: 'add'; page: number; items: Item[] }
  | { type: 'update'; page: number; items: Item[] }
  | { type: 'del'; page: number; ids: string[] }
  | { type: 'meta'; meta: Partial<BoardMeta> }
  | { type: 'join'; peer: Peer }
  | { type: 'page'; from: string; page: number }
  | { type: 'leave'; id: string }
  | { type: 'cursor'; from: string; page: number | null; x?: number; y?: number }
  | { type: 'live'; from: string; page: number; ink: LiveInk }
  /** For board-full, `page` and `ids` name the items that were not stored. */
  | { type: 'error'; code: ErrorCode; message: string; page?: number; ids?: string[] }

export type ParseResult<T> = { ok: true; msg: T } | { ok: false; error: string }

export const encodeServerMessage = (msg: ServerMessage): string => JSON.stringify(msg)
export const encodeClientMessage = (msg: ClientMessage): string => JSON.stringify(msg)

// ─── validation helpers ─────────────────────────────────────────────────────
// Each check throws Invalid with a short reason; parseClientMessage turns that into
// a result. Validators build fresh objects, so unknown fields never get through.

class Invalid extends Error {}
const fail = (why: string): never => {
  throw new Invalid(why)
}

type Obj = Record<string, unknown>
const obj = (v: unknown, what: string): Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : fail(`${what} must be an object`)

const num = (v: unknown, what: string, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fail(`${what} out of range`)

const int = (v: unknown, what: string, min: number, max: number): number =>
  Number.isInteger(v) ? num(v, what, min, max) : fail(`${what} must be a whole number`)

const str = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.length <= max ? v : fail(`${what} must be text of at most ${max} characters`)

const oneOf = <T extends string>(v: unknown, what: string, options: readonly T[]): T =>
  options.includes(v as T) ? (v as T) : fail(`${what} is not one of ${options.join(', ')}`)

const HEX = /^#[0-9a-fA-F]{6}$/
const color = (v: unknown): string => (typeof v === 'string' && HEX.test(v) ? v : fail('color must be #rrggbb'))
const id = (v: unknown): string => (isItemId(v) ? v : fail('bad id'))

const M = LIMITS.coordinateMargin
const cx = (v: unknown, what = 'x') => num(v, what, -M, PAGE_WIDTH + M)
const cy = (v: unknown, what = 'y') => num(v, what, -M, PAGE_HEIGHT + M)
const page = (v: unknown) => int(v, 'page', 0, LIMITS.maxPages - 1)

function points(v: unknown, maxCoords: number): number[] {
  if (!Array.isArray(v) || v.length < 2 || v.length % 2 !== 0 || v.length > maxCoords) fail('pts must hold 1 or more x,y pairs')
  const pts = v as unknown[]
  return pts.map((p, i) => (i % 2 === 0 ? cx(p) : cy(p)))
}

/** A fill's rings: each closed (3 or more points), all of them within the limits. */
function rings(v: unknown): number[][] {
  if (!Array.isArray(v) || v.length < 1 || v.length > LIMITS.maxFillRings) fail('rings must hold 1 to ' + LIMITS.maxFillRings + ' rings')
  let total = 0
  return (v as unknown[]).map(r => {
    const ring = Array.isArray(r) && r.length >= 6 ? r : fail('a ring needs 3 or more points')
    total += ring.length
    if (total > LIMITS.maxFillPoints * 2) fail('too many points in a fill')
    return points(ring, LIMITS.maxFillPoints * 2)
  })
}

function times(o: Obj, now: number) {
  const latest = now + LIMITS.maxClockSkewMs
  return { t: int(o.t, 't', 1, latest), u: int(o.u, 'u', 1, latest) }
}

/** Checks one board item; returns a clean copy. `now` bounds its times. */
export function parseItem(v: unknown, now: number): Item {
  const o = obj(v, 'item')
  const base = { id: id(o.id), ...times(o, now) }
  switch (o.kind) {
    case 'stroke':
      return {
        kind: 'stroke', ...base,
        tool: oneOf(o.tool, 'tool', INK_TOOLS),
        color: color(o.color),
        size: num(o.size, 'size', 0.5, LIMITS.maxSize),
        pts: points(o.pts, LIMITS.maxStrokePoints * 2),
      }
    case 'shape': {
      const shape: Shape = {
        kind: 'shape', ...base,
        shape: oneOf(o.shape, 'shape', SHAPE_KINDS),
        color: color(o.color),
        size: num(o.size, 'size', 0.5, LIMITS.maxSize),
        x1: cx(o.x1), y1: cy(o.y1), x2: cx(o.x2), y2: cy(o.y2),
      }
      if (o.filled !== undefined && typeof o.filled !== 'boolean') fail('filled must be true or false')
      // Only rectangles and circles have an inside to fill.
      if (o.filled === true && (shape.shape === 'rect' || shape.shape === 'ellipse')) shape.filled = true
      return shape
    }
    case 'fill':
      return {
        kind: 'fill', ...base,
        tool: oneOf(o.tool, 'tool', INK_TOOLS),
        color: color(o.color),
        rings: rings(o.rings),
      }
    case 'stamp':
      return {
        kind: 'stamp', ...base,
        stamp: oneOf(o.stamp, 'stamp', STAMP_KINDS),
        color: color(o.color),
        size: num(o.size, 'size', LIMITS.minStampSize, LIMITS.maxStampSize),
        x: cx(o.x), y: cy(o.y),
      }
    case 'sticky':
      return {
        kind: 'sticky', ...base,
        x: num(o.x, 'x', 0, PAGE_WIDTH), y: num(o.y, 'y', 0, PAGE_HEIGHT),
        color: color(o.color),
        rot: num(o.rot, 'rot', -10, 10),
        text: str(o.text, 'text', LIMITS.maxTextLength),
      }
    case 'text':
      return {
        kind: 'text', ...base,
        x: num(o.x, 'x', 0, PAGE_WIDTH), y: num(o.y, 'y', 0, PAGE_HEIGHT),
        color: color(o.color),
        size: num(o.size, 'size', LIMITS.minFontSize, LIMITS.maxFontSize),
        text: str(o.text, 'text', LIMITS.maxTextLength),
      }
    default:
      return fail('unknown item kind')
  }
}

function parseMeta(v: unknown): Partial<BoardMeta> {
  const o = obj(v, 'meta')
  const meta: Partial<BoardMeta> = {}
  if (o.title !== undefined) meta.title = str(o.title, 'title', LIMITS.maxTitleLength)
  if (o.pages !== undefined) meta.pages = int(o.pages, 'pages', 1, LIMITS.maxPages)
  if (o.background !== undefined) meta.background = oneOf(o.background, 'background', BACKGROUNDS)
  if (Object.keys(meta).length === 0) fail('meta must change something')
  return meta
}

function parseLive(v: unknown): LiveInk {
  const o = obj(v, 'ink')
  return {
    id: id(o.id),
    tool: oneOf(o.tool, 'tool', [...INK_TOOLS, 'laser'] as const),
    color: color(o.color),
    size: num(o.size, 'size', 0.5, LIMITS.maxSize),
    pts: points(o.pts, LIMITS.maxLivePoints),
  }
}

function list<T>(v: unknown, what: string, max: number, each: (x: unknown) => T): T[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > max) fail(`${what} must hold 1 to ${max} entries`)
  return (v as unknown[]).map(each)
}

/**
 * Parses and checks one message from a browser. `now` (the server's clock) bounds the
 * times on items, so nobody can pin their strokes on top of everything drawn later.
 */
export function parseClientMessage(raw: string, now: number = Date.now()): ParseResult<ClientMessage> {
  // UTF-16 length is at most the UTF-8 byte length's upper bound we care about here;
  // check bytes exactly only when it could matter.
  if (raw.length > MAX_MESSAGE_BYTES || (raw.length * 3 > MAX_MESSAGE_BYTES && new TextEncoder().encode(raw).length > MAX_MESSAGE_BYTES)) {
    return { ok: false, error: 'message too large' }
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return { ok: false, error: 'not JSON' }
  }
  try {
    return { ok: true, msg: toMessage(obj(data, 'message'), now) }
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: err.message }
    throw err
  }
}

function toMessage(o: Obj, now: number): ClientMessage {
  switch (o.type) {
    case 'hello':
      if (!isFriendlyName(o.name)) fail('name must come from the name lists')
      if (!isPeerColor(o.color)) fail('color must come from the peer colors')
      if (o.key !== undefined && !isCreatorKey(o.key)) fail('key must be a creator key')
      if (o.seat !== undefined && !isSeat(o.seat)) fail('seat must be a seat')
      return {
        type: 'hello', name: o.name as string, color: o.color as string,
        ...(o.page === undefined ? {} : { page: page(o.page) }),
        ...(o.key === undefined ? {} : { key: o.key as string }),
        ...(o.seat === undefined ? {} : { seat: o.seat as string }),
      }
    case 'add':
      return { type: 'add', page: page(o.page), items: list(o.items, 'items', LIMITS.maxItemsPerMessage, i => parseItem(i, now)) }
    case 'update':
      return { type: 'update', page: page(o.page), items: list(o.items, 'items', LIMITS.maxItemsPerMessage, i => parseItem(i, now)) }
    case 'del':
      return { type: 'del', page: page(o.page), ids: list(o.ids, 'ids', LIMITS.maxIdsPerMessage, id) }
    case 'clear':
      return { type: 'clear', page: page(o.page) }
    case 'meta':
      return { type: 'meta', meta: parseMeta(o.meta) }
    case 'cursor':
      if (o.page === null) return { type: 'cursor', page: null }
      return { type: 'cursor', page: page(o.page), x: cx(o.x), y: cy(o.y) }
    case 'live':
      return { type: 'live', page: page(o.page), ink: parseLive(o.ink) }
    case 'page':
      return { type: 'page', page: page(o.page) }
    case 'ping':
      return { type: 'ping' }
    default:
      return fail('unknown message type')
  }
}
