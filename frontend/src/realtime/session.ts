// One open board: the connection to the realtime service, the board's contents, who
// else is here, and your own undo history. Framework-free (React reads it through
// useBoardSession), so it is tested without a browser.
//
// Joining: open the WebSocket → hello → welcome (who's here) → state, in chunks (the
// board). Changes that arrive before the last chunk are held and applied after it.
// Every hello carries this session's seat, the same across reconnects, so the service
// replaces a connection that was lost without it hearing, rather than showing you twice.
//
// Joining takes a second or two, so meanwhile the board shows this device's copy from
// last time (lib/boardCopies.ts), if it has one: most boards haven't changed since. The
// service's copy replaces it on joining, like after being offline (below), and the copy
// is kept up to date while connected, so it is the board as the service has it.
//
// Your changes show at once, and go to the service right away when connected. While not
// connected they wait in the outbox; on (re)joining, the board is rebuilt from the
// service's copy plus the outbox, so deletions made by others while you were away are
// not lost and your own changes are not either. Changes sent in the last few seconds
// before a drop are sent again: every change is safe to repeat.
//
// Rapid changes are batched: deletes from one erasing gesture go out together, and a
// dragged sticky sends a few positions a second. The service copies every message to
// everyone else on the board, and API Gateway bills each copy, so cursors and ink being
// drawn are paced by the size of the room (pace) and only sent when someone is there.
//
// Undo is per person: it undoes your changes, never other people's (History).

import {
  applyOp, createClock, emptyBoard, findItem, newSeat, pageItems, LIMITS,
  type BoardMeta, type BoardOp, type BoardState, type ClientMessage, type Clock,
  type Item, type LiveInk, type Peer, type ServerMessage,
} from '@grooveboard/shared'
import type { BoardCopies } from '../lib/boardCopies'
import { History } from '../lib/history'
import { LASER_FADE_MS } from '../drawing/render'

export interface SocketLike {
  readyState: number
  send(data: string): void
  close(): void
  onopen: ((ev?: unknown) => void) | null
  onmessage: ((ev: { data: string }) => void) | null
  onclose: ((ev?: unknown) => void) | null
  onerror: ((ev?: unknown) => void) | null
}

export type Change = Exclude<BoardOp, { type: 'load' }>
/** 'deleted': the board is in its owner's trash, or deleted for good. 'missing': there is
 * no board with this id (a mistyped link), or it expired. */
export type Status = 'connecting' | 'live' | 'offline' | 'room-full' | 'deleted' | 'missing'
export type Notice = { kind: 'board-full' } | { kind: 'unavailable' }
/** Where the board on screen came from: 'none' yet (the service's copy is on its way, and
 * this device has none), 'saved' (this device's copy from last time, until the service's
 * arrives), or 'current' (the service's, kept up to date; a new board is 'current' from
 * the start, as it is empty). */
export type Copy = 'none' | 'saved' | 'current'

export interface CursorInfo {
  page: number
  x: number
  y: number
  at: number
}

/** Someone else's ink while they draw it. `times` holds when each point arrived
 * (a laser pointer fades point by point). */
export interface LiveStroke {
  from: string
  page: number
  id: string
  tool: LiveInk['tool']
  color: string
  size: number
  pts: number[]
  times: number[]
  at: number
}

export interface SessionSnapshot {
  board: BoardState
  status: Status
  me: string | null
  peers: Peer[]
  cursors: Record<string, CursorInfo>
  live: Record<string, LiveStroke>
  canUndo: boolean
  canRedo: boolean
  /** Changes not yet sent. */
  pending: number
  notice: Notice | null
  copy: Copy
}

export interface SessionOptions {
  /** The realtime service, e.g. wss://ws.grooveboard.online */
  url: string
  boardId: string
  identity: { name: string; color: string }
  /** The creator key, for a board started on this browser and not claimed yet
   * (lib/creatorKeys.ts): the first hello starts the board with it. */
  creatorKey?: string
  /** This device's copies of boards: the board shows at once from its copy. */
  copies?: BoardCopies
  /** A board just started: it is empty, so there's nothing to wait for. */
  fresh?: boolean
  socket?: (url: string) => SocketLike
}

const OPEN = 1
const FLUSH_MS = 120 // batched deletes and updates, at most every…
const FLUSH_MAX_MS = 1000
const CURSOR_MS: [number, number] = [150, 2000] // cursors every 150 ms … off past 2 s
const LIVE_MS: [number, number] = [100, 1000] // ink being drawn every 100 ms … off past 1 s
const PING_MS = 5 * 60_000 // API Gateway closes connections after 10 idle minutes
const RESEND_WINDOW_MS = 5000
const LIVE_STALE_MS = 3000
const BYTES_PER_MESSAGE = 100_000
const SAVE_COPY_MS = 3000 // this device's copy of the board is saved at most every…

type Edit = { group?: string }

export class BoardSession {
  readonly clock: Clock = createClock()
  private readonly seat = newSeat()
  private snap: SessionSnapshot
  private listeners = new Set<() => void>()
  private history = new History<Change>()
  private ws: SocketLike | null = null
  private stopped = false
  private attempts = 0
  private joined = false
  private snapshotItems: { page: number; item: Item }[] = []
  private held: ServerMessage[] = []
  private outbox: ClientMessage[] = []
  private sentLog: { msg: ClientMessage; at: number }[] = []
  /** Updates waiting to go: page → item id → newest version. */
  private pendingUpdates = new Map<number, Map<string, Item>>()
  private page = 0
  private pendingDels = new Map<number, Set<string>>()
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private sweepTimer: ReturnType<typeof setInterval> | null = null
  private cursorTimer: ReturnType<typeof setTimeout> | null = null
  private cursorNext: ClientMessage | null = null
  private cursorSentAt = 0
  private liveBuffer = new Map<string, { page: number; ink: LiveInk }>()
  private liveTimer: ReturnType<typeof setTimeout> | null = null
  private liveSentAt = 0
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  /** The service's copy of the board has arrived, at least once. */
  private loaded = false

  constructor(private opts: SessionOptions) {
    this.snap = {
      board: emptyBoard(), status: 'connecting', me: null, peers: [], cursors: {}, live: {},
      canUndo: false, canRedo: false, pending: 0, notice: null, copy: opts.fresh ? 'current' : 'none',
    }
  }

  // ─── lifecycle ────────────────────────────────────────────────────────────

  start() {
    this.stopped = false
    this.connect()
    void this.showSaved()
    this.pingTimer = setInterval(() => this.sendNow({ type: 'ping' }), PING_MS)
    this.sweepTimer = setInterval(() => this.sweepLive(), 1000)
  }

  stop() {
    this.stopped = true
    this.saveCopyNow()
    for (const t of [this.flushTimer, this.reconnectTimer, this.cursorTimer, this.liveTimer]) if (t) clearTimeout(t)
    for (const t of [this.pingTimer, this.sweepTimer]) if (t) clearInterval(t)
    this.flushTimer = this.reconnectTimer = this.cursorTimer = this.liveTimer = null
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.onclose = ws.onmessage = ws.onerror = null
      // Closing a socket that is still connecting makes browsers log an error.
      if (ws.readyState === 0) ws.onopen = () => ws.close()
      else ws.close()
    }
  }

  /** Try again now (the browser came back online, or the tab became visible). */
  retryNow() {
    if (this.stopped || this.turnedAway() || (this.ws && this.ws.readyState <= OPEN)) return
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.connect()
  }

  /** Try to join again after the board had too many people, or once it is restored. */
  rejoin() {
    if (this.stopped || !this.turnedAway()) return
    this.ws?.close()
    this.set({ status: 'connecting' })
    this.connect()
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getSnapshot = () => this.snap

  private set(patch: Partial<SessionSnapshot>) {
    this.snap = { ...this.snap, ...patch }
    if (patch.board && this.joined) this.scheduleSave()
    this.listeners.forEach(l => l())
  }

  private connect() {
    const url = new URL(this.opts.url)
    url.searchParams.set('board', this.opts.boardId)
    const ws = (this.opts.socket ?? (u => new WebSocket(u) as unknown as SocketLike))(url.toString())
    this.ws = ws
    this.joined = false
    ws.onopen = () => {
      this.attempts = 0
      const key = this.opts.creatorKey
      this.sendNow({ type: 'hello', ...this.opts.identity, page: this.page, ...(key ? { key } : {}), seat: this.seat })
    }
    ws.onmessage = e => {
      try {
        this.receive(JSON.parse(e.data) as ServerMessage)
      } catch (err) {
        console.warn('GrooveBoard: could not handle a message', err)
      }
    }
    ws.onclose = () => this.onClosed(ws)
    ws.onerror = () => {} // onclose follows
  }

  private onClosed(ws: SocketLike) {
    if (ws !== this.ws) return
    this.saveCopyNow() // the board as it was while connected
    this.ws = null
    this.joined = false
    // Changes sent just before the drop may not have arrived: send them again.
    const recent = this.sentLog.filter(s => s.at > Date.now() - RESEND_WINDOW_MS).map(s => s.msg)
    this.sentLog = []
    this.outbox = [...recent, ...this.outbox]
    this.set({ peers: [], cursors: {}, live: {}, pending: this.outbox.length })
    if (this.stopped || this.turnedAway()) return
    this.set({ status: 'offline' })
    const delay = Math.min(15_000, 500 * 2 ** this.attempts) + Math.random() * 250
    this.attempts++
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, delay)
  }

  // ─── incoming ─────────────────────────────────────────────────────────────

  private receive(msg: ServerMessage) {
    switch (msg.type) {
      case 'welcome':
        this.snapshotItems = []
        this.held = []
        this.set({ me: msg.you, peers: msg.peers })
        this.pendingMeta = msg.meta
        return
      case 'state':
        this.snapshotItems.push(...msg.items)
        if (msg.done) this.finishJoin()
        return
      case 'error':
        return this.onError(msg)
    }
    if (!this.joined) {
      this.held.push(msg)
      return
    }
    this.applyRemote(msg)
  }

  private pendingMeta: BoardMeta | null = null

  private finishJoin() {
    let board: BoardState = { ...emptyBoard(), meta: this.pendingMeta ?? emptyBoard().meta }
    board = applyOp(board, { type: 'load', items: this.snapshotItems })
    for (const { item } of this.snapshotItems) this.clock.observe(item.t)
    this.snapshotItems = []
    this.snap = { ...this.snap, board }
    for (const msg of this.held) this.applyRemote(msg, false)
    this.held = []
    // Your changes that the service hasn't seen yet go on top, and then to the service.
    const outbox = this.outbox
    this.outbox = []
    for (const msg of outbox) {
      const op = changeOf(msg)
      if (op) this.snap = { ...this.snap, board: applyOp(this.snap.board, op) }
    }
    this.joined = true
    this.loaded = true
    this.set({ status: 'live', copy: 'current', notice: this.snap.notice?.kind === 'unavailable' ? null : this.snap.notice })
    for (const msg of outbox) this.sendNow(msg)
    this.set({ pending: 0 })
    this.saveCopy()
  }

  // ─── this device's copy ───────────────────────────────────────────────────

  /** Shows this device's copy of the board until the service's arrives. */
  private async showSaved() {
    const saved = await this.opts.copies?.load(this.opts.boardId)
    if (!saved || this.stopped || this.loaded || this.snap.copy === 'saved' || this.gone()) return
    for (const page of Object.values(saved.pages)) {
      for (const item of Object.values(page)) {
        this.clock.observe(item.t)
        this.clock.observe(item.u)
      }
    }
    // Changes made in the meantime go on top, as on joining.
    this.flush()
    let board = saved
    for (const msg of this.outbox) {
      const op = changeOf(msg)
      if (op) board = applyOp(board, op)
    }
    this.set({ board, copy: 'saved' })
  }

  private scheduleSave() {
    if (this.opts.copies && !this.gone()) this.saveTimer ??= setTimeout(() => this.saveCopy(), SAVE_COPY_MS)
  }

  /** Saves this device's copy now, if it has changed (the page is being hidden or left). */
  saveCopyNow() {
    if (this.saveTimer) this.saveCopy()
  }

  /** Only while connected: the copy is the board as the service has it (with your
   * changes, just sent). Changes made offline aren't in it: they may never get there. */
  private saveCopy() {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    if (this.joined && !this.gone()) void this.opts.copies?.save(this.opts.boardId, this.snap.board)
  }

  private applyRemote(msg: ServerMessage, notify = true) {
    const s = this.snap
    let patch: Partial<SessionSnapshot>
    switch (msg.type) {
      case 'add': {
        for (const item of msg.items) this.clock.observe(item.t)
        const ids = new Set(msg.items.map(i => i.id))
        const live = Object.fromEntries(Object.entries(s.live).filter(([, l]) => !ids.has(l.id)))
        patch = { board: applyOp(s.board, msg), live }
        break
      }
      case 'update':
        for (const item of msg.items) this.clock.observe(item.u)
        patch = { board: applyOp(s.board, msg) }
        break
      case 'page':
        patch = { peers: s.peers.map(p => (p.id === msg.from ? { ...p, page: msg.page } : p)) }
        break
      case 'del':
      case 'meta':
        patch = { board: applyOp(s.board, msg) }
        break
      case 'join':
        patch = { peers: [...s.peers.filter(p => p.id !== msg.peer.id), msg.peer] }
        break
      case 'leave': {
        const { [msg.id]: _gone, ...cursors } = s.cursors
        const live = Object.fromEntries(Object.entries(s.live).filter(([, l]) => l.from !== msg.id))
        patch = { peers: s.peers.filter(p => p.id !== msg.id), cursors, live }
        break
      }
      case 'cursor': {
        const { [msg.from]: _old, ...rest } = s.cursors
        patch = { cursors: msg.page === null ? rest : { ...rest, [msg.from]: { page: msg.page, x: msg.x ?? 0, y: msg.y ?? 0, at: Date.now() } } }
        break
      }
      case 'live': {
        const key = `${msg.from}:${msg.ink.id}`
        const prev = s.live[key]
        const now = Date.now()
        const times = Array(msg.ink.pts.length / 2).fill(now)
        patch = {
          live: {
            ...s.live,
            [key]: prev
              ? { ...prev, pts: [...prev.pts, ...msg.ink.pts], times: [...prev.times, ...times], at: now }
              : { from: msg.from, page: msg.page, ...msg.ink, times, at: now },
          },
        }
        break
      }
      default:
        return
    }
    if (notify) this.set(patch)
    else this.snap = { ...this.snap, ...patch }
  }

  private onError(msg: Extract<ServerMessage, { type: 'error' }>) {
    switch (msg.code) {
      case 'board-full':
        if (msg.page !== undefined && msg.ids?.length) {
          this.set({ board: applyOp(this.snap.board, { type: 'del', page: msg.page, ids: msg.ids }) })
        }
        this.set({ notice: { kind: 'board-full' } })
        return
      case 'room-full':
        this.set({ status: 'room-full' })
        return
      case 'board-deleted':
      case 'no-board':
        // Nothing to keep trying: changes not sent can't go anywhere either. No copy to
        // keep: nobody can open it now.
        this.outbox = []
        this.sentLog = []
        if (this.saveTimer) clearTimeout(this.saveTimer)
        this.saveTimer = null
        void this.opts.copies?.remove(this.opts.boardId)
        this.set({ status: msg.code === 'no-board' ? 'missing' : 'deleted', pending: 0, peers: [], cursors: {}, live: {} })
        return
      case 'unavailable':
        this.set({ notice: { kind: 'unavailable' } })
        return
      case 'not-joined':
        this.ws?.close() // reconnects
        return
      case 'invalid':
        console.warn('GrooveBoard: the service refused a message:', msg.message)
    }
  }

  /** Nobody can open this board. */
  private gone() {
    return this.snap.status === 'deleted' || this.snap.status === 'missing'
  }

  /** The service said no (crowded, deleted or missing): don't reconnect on our own. */
  private turnedAway() {
    return this.snap.status === 'room-full' || this.gone()
  }

  private sweepLive() {
    const now = Date.now()
    // A laser trail stays until it has faded out.
    const fresh = (l: LiveStroke) => now - l.at < (l.tool === 'laser' ? Math.max(LIVE_STALE_MS, LASER_FADE_MS) : LIVE_STALE_MS)
    const entries = Object.entries(this.snap.live)
    if (entries.some(([, l]) => !fresh(l))) {
      this.set({ live: Object.fromEntries(entries.filter(([, l]) => fresh(l))) })
    }
  }

  // ─── your changes ─────────────────────────────────────────────────────────

  add(page: number, items: Item[], opts: Edit = {}) {
    if (!items.length) return
    // The finished stroke replaces its ink-in-progress.
    for (const item of items) this.liveBuffer.delete(item.id)
    this.record({ undo: [{ type: 'del', page, ids: items.map(i => i.id) }], redo: [{ type: 'add', page, items }], group: opts.group })
    this.apply({ type: 'add', page, items })
  }

  /** `before` makes the change undoable; leave it out for in-between steps of a drag. */
  update(page: number, item: Item, opts: Edit & { before?: Item } = {}) {
    if (opts.before) {
      this.record({ undo: [{ type: 'update', page, items: [opts.before] }], redo: [{ type: 'update', page, items: [item] }], group: opts.group })
    }
    this.apply({ type: 'update', page, items: [item] })
  }

  /** The page you're looking at, so others can follow you. Sent when it changes (and
   * in hello), even with nobody else here: the service remembers it for newcomers. */
  setPage(page: number) {
    if (page === this.page) return
    this.page = page
    if (this.joined) this.sendNow({ type: 'page', page })
  }

  remove(page: number, ids: string[], opts: Edit = {}) {
    const found = ids.map(id => this.snap.board.pages[page]?.[id]).filter((i): i is Item => !!i)
    if (!found.length) return
    this.record({ undo: [{ type: 'add', page, items: found }], redo: [{ type: 'del', page, ids: found.map(i => i.id) }], group: opts.group })
    this.apply({ type: 'del', page, ids: found.map(i => i.id) })
  }

  clear(page: number) {
    const items = pageItems(this.snap.board, page)
    if (!items.length) return
    this.record({ undo: [{ type: 'add', page, items }], redo: [{ type: 'clear', page }] })
    this.apply({ type: 'clear', page })
  }

  setMeta(meta: Partial<BoardMeta>) {
    this.apply({ type: 'meta', meta })
  }

  undo() {
    const changes = this.history.undo()
    if (changes) this.replay(changes)
  }

  redo() {
    const changes = this.history.redo()
    if (changes) this.replay(changes)
  }

  dismissNotice() {
    this.set({ notice: null })
  }

  find(id: string) {
    return findItem(this.snap.board, id)
  }

  private replay(changes: Change[]) {
    for (const change of changes) this.apply(this.restamp(change))
    this.flush()
    this.syncHistory()
  }

  /** Undo and redo must win over the versions they replace: give items a fresh `u`. */
  private restamp(change: Change): Change {
    if (change.type === 'add') return { ...change, items: change.items.map(i => ({ ...i, u: this.clock.next() })) }
    if (change.type === 'update') {
      // Only bring back an earlier version if the item is still there.
      const page = this.snap.board.pages[change.page]
      return { ...change, items: change.items.map(i => (page?.[i.id] ? { ...i, u: this.clock.next() } : i)) }
    }
    return change
  }

  private record(entry: { undo: Change[]; redo: Change[]; group?: string }) {
    this.history.push(entry)
    this.syncHistory()
  }

  private syncHistory() {
    this.set({ canUndo: this.history.canUndo, canRedo: this.history.canRedo })
  }

  private apply(change: Change) {
    this.set({ board: applyOp(this.snap.board, change) })
    for (const msg of messagesFor(change)) this.queue(msg)
  }

  // ─── sending ──────────────────────────────────────────────────────────────

  private queue(msg: ClientMessage) {
    if (msg.type === 'update') {
      const waiting = this.pendingUpdates.get(msg.page) ?? new Map<string, Item>()
      for (const item of msg.items) waiting.set(item.id, item)
      this.pendingUpdates.set(msg.page, waiting)
      return this.scheduleFlush()
    }
    if (msg.type === 'del') {
      const set = this.pendingDels.get(msg.page) ?? new Set()
      msg.ids.forEach(id => set.add(id))
      this.pendingDels.set(msg.page, set)
      return this.scheduleFlush()
    }
    this.flush() // anything waiting goes first, to keep the order
    this.sendOrHold(msg)
  }

  private scheduleFlush() {
    const ms = Math.min(FLUSH_MAX_MS, pace(this.snap.peers.length, FLUSH_MS, Infinity) ?? FLUSH_MS)
    this.flushTimer ??= setTimeout(() => {
      this.flushTimer = null
      this.flush()
    }, ms)
  }

  private flush() {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    const msgs: ClientMessage[] = []
    for (const [page, ids] of this.pendingDels) {
      const list = [...ids]
      for (let i = 0; i < list.length; i += LIMITS.maxIdsPerMessage) msgs.push({ type: 'del', page, ids: list.slice(i, i + LIMITS.maxIdsPerMessage) })
    }
    for (const [page, items] of this.pendingUpdates) msgs.push(...batches([...items.values()]).map(b => ({ type: 'update', page, items: b }) as const))
    this.pendingDels.clear()
    this.pendingUpdates.clear()
    msgs.forEach(m => this.sendOrHold(m))
  }

  private sendOrHold(msg: ClientMessage) {
    if (this.joined && this.ws?.readyState === OPEN) {
      this.sendNow(msg)
      this.sentLog = [...this.sentLog.filter(s => s.at > Date.now() - RESEND_WINDOW_MS), { msg, at: Date.now() }]
    } else {
      this.outbox.push(msg)
      this.set({ pending: this.outbox.length })
    }
  }

  private sendNow(msg: ClientMessage) {
    if (this.ws?.readyState === OPEN) this.ws.send(JSON.stringify(msg))
  }

  // ─── presence ─────────────────────────────────────────────────────────────

  private get audience() {
    return this.joined && this.snap.peers.length > 0
  }

  /** Where your pointer is on the page. Sent only when someone else is here. */
  cursor(page: number, x: number, y: number) {
    this.throttleCursor({ type: 'cursor', page, x: Math.round(x), y: Math.round(y) })
  }

  cursorGone() {
    this.throttleCursor({ type: 'cursor', page: null })
  }

  private throttleCursor(msg: ClientMessage) {
    const interval = this.audience ? pace(this.snap.peers.length, ...CURSOR_MS) : null
    if (interval === null) return
    const wait = this.cursorSentAt + interval - Date.now()
    if (wait <= 0) {
      this.cursorSentAt = Date.now()
      this.sendNow(msg)
      return
    }
    this.cursorNext = msg
    this.cursorTimer ??= setTimeout(() => {
      this.cursorTimer = null
      if (this.cursorNext && this.audience) {
        this.cursorSentAt = Date.now()
        this.sendNow(this.cursorNext)
      }
      this.cursorNext = null
    }, wait)
  }

  /** Ink being drawn right now (new points only), so others see it appear. Sent in
   * batches, paced by the room's size, and only when someone else is here. */
  live(page: number, ink: LiveInk) {
    const interval = this.audience ? pace(this.snap.peers.length, ...LIVE_MS) : null
    if (interval === null || !ink.pts.length) {
      this.liveBuffer.clear()
      return
    }
    const prev = this.liveBuffer.get(ink.id)
    // Others only need the newest points of a long batch: the finished stroke has them all.
    const pts = [...(prev?.ink.pts ?? []), ...ink.pts].slice(-LIMITS.maxLivePoints)
    this.liveBuffer.set(ink.id, { page, ink: { ...ink, pts } })
    const wait = this.liveSentAt + interval - Date.now()
    if (wait <= 0) return this.flushLive()
    this.liveTimer ??= setTimeout(() => this.flushLive(), wait)
  }

  private flushLive() {
    if (this.liveTimer) clearTimeout(this.liveTimer)
    this.liveTimer = null
    if (this.audience) {
      for (const { page, ink } of this.liveBuffer.values()) this.sendNow({ type: 'live', page, ink })
      this.liveSentAt = Date.now()
    }
    this.liveBuffer.clear()
  }

  get hasAudience() {
    return this.audience
  }
}

/** The service copies each message to everyone else on the board, and API Gateway
 * bills every copy. A room's cursors (and, separately, its ink in progress) are paced
 * to about this many copies a second in all, whatever the room's size. */
export const ROOM_COPIES_PER_SECOND = 40

/** How often each person may send, in ms, with `others` people to copy it to: at least
 * `minMs` apart; null (don't send) when nobody else is here or it would be slower than
 * `maxMs`, too slow to be useful. */
export function pace(others: number, minMs: number, maxMs: number): number | null {
  if (others <= 0) return null
  const ms = Math.max(minMs, ((others + 1) * others * 1000) / ROOM_COPIES_PER_SECOND)
  return ms > maxMs ? null : ms
}

/** The message(s) a change becomes: big adds and updates are split to fit API Gateway's limit. */
export function messagesFor(change: Change): ClientMessage[] {
  if (change.type !== 'add' && change.type !== 'update') return [change]
  return batches(change.items).map(items => ({ type: change.type, page: change.page, items }))
}

/** Items split into groups that fit in one message. */
function batches(items: Item[]): Item[][] {
  const out: Item[][] = []
  let batch: Item[] = []
  let bytes = 0
  for (const item of items) {
    const n = JSON.stringify(item).length
    if (batch.length && (batch.length >= LIMITS.maxItemsPerMessage || bytes + n > BYTES_PER_MESSAGE)) {
      out.push(batch)
      batch = []
      bytes = 0
    }
    batch.push(item)
    bytes += n
  }
  if (batch.length) out.push(batch)
  return out
}

function changeOf(msg: ClientMessage): Change | null {
  switch (msg.type) {
    case 'add':
    case 'update':
    case 'del':
    case 'clear':
    case 'meta':
      return msg
    default:
      return null
  }
}
