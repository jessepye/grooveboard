import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyOp, emptyBoard, isSeat, pageItems, type BoardState, type ClientMessage, type Item, type ServerMessage, type Sticky, type Stroke } from '@grooveboard/shared'
import { memoryCopies } from '../test/fakeServices'
import { BoardSession, pace, ROOM_COPIES_PER_SECOND, type SessionOptions, type SocketLike } from './session'

const BOARD = '6f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d'
const ME = { name: 'Happy Panda', color: '#F25B3A' }

class FakeSocket implements SocketLike {
  static all: FakeSocket[] = []
  readyState = 0
  sent: ClientMessage[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(public url: string) {
    FakeSocket.all.push(this)
  }
  send(data: string) {
    this.sent.push(JSON.parse(data))
  }
  close() {
    this.readyState = 3
    this.onclose?.()
  }
  // test helpers
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  receive(msg: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
  drop() {
    this.readyState = 3
    this.onclose?.()
  }
  types() {
    return this.sent.map(m => m.type)
  }
}

const stroke = (id: string, t = 100, over: Partial<Stroke> = {}): Stroke => ({
  kind: 'stroke', id, t, u: t, tool: 'pen', color: '#2A2118', size: 4, pts: [1, 2, 3, 4], ...over,
})
const sticky = (id: string, over: Partial<Sticky> = {}): Sticky => ({
  kind: 'sticky', id, t: 100, u: 100, x: 10, y: 10, color: '#FFE066', rot: 0, text: '', ...over,
})

const welcome = (peers: { id: string; name: string; color: string }[] = []): ServerMessage => ({
  type: 'welcome', you: 'me', peers, meta: { title: '', pages: 1, background: 'blank' },
})

describe('BoardSession', () => {
  let session: BoardSession
  const sock = () => FakeSocket.all.at(-1)!

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_800_000_000_000)
    FakeSocket.all = []
    session = new BoardSession({ url: 'ws://test', boardId: BOARD, identity: ME, socket: url => new FakeSocket(url) })
    session.start()
  })
  afterEach(() => {
    session.stop()
    vi.useRealTimers()
  })

  const join = (peers: { id: string; name: string; color: string }[] = [], items: ServerMessage & { type: 'state' } = { type: 'state', items: [], done: true }) => {
    sock().open()
    sock().receive(welcome(peers))
    sock().receive(items)
  }

  it('connects to the board and says hello', () => {
    expect(sock().url).toBe(`ws://test/?board=${BOARD}`)
    expect(session.getSnapshot().status).toBe('connecting')
    sock().open()
    expect(sock().sent).toEqual([{ type: 'hello', ...ME, page: 0, seat: expect.any(String) }])
  })

  it('keeps its seat across reconnects, and only this session has it', () => {
    sock().open()
    const seat = (sock().sent[0] as { seat: string }).seat
    expect(isSeat(seat)).toBe(true)
    sock().drop()
    vi.advanceTimersByTime(1000)
    sock().open()
    expect(sock().sent[0]).toMatchObject({ type: 'hello', seat })
    const other = new BoardSession({ url: 'ws://test', boardId: BOARD, identity: ME, socket: url => new FakeSocket(url) })
    other.start()
    sock().open()
    expect((sock().sent[0] as { seat: string }).seat).not.toBe(seat)
    other.stop()
  })

  it('loads the board from chunked state, holding changes that arrive meanwhile', () => {
    sock().open()
    sock().receive(welcome([{ id: 'p1', name: 'Brave Otter', color: '#4FB3E8' }]))
    sock().receive({ type: 'state', items: [{ page: 0, item: stroke('aaaaaa') }], done: false })
    sock().receive({ type: 'del', page: 0, ids: ['aaaaaa'] }) // arrives before the board finished loading
    sock().receive({ type: 'add', page: 1, items: [stroke('cccccc')] })
    expect(session.getSnapshot().status).toBe('connecting')
    sock().receive({ type: 'state', items: [{ page: 0, item: stroke('bbbbbb') }], done: true })

    const s = session.getSnapshot()
    expect(s.status).toBe('live')
    expect(s.me).toBe('me')
    expect(s.peers).toEqual([{ id: 'p1', name: 'Brave Otter', color: '#4FB3E8' }])
    expect(pageItems(s.board, 0).map(i => i.id)).toEqual(['bbbbbb'])
    expect(pageItems(s.board, 1).map(i => i.id)).toEqual(['cccccc'])
  })

  it('keeps what you draw before the board loads, and sends it once joined', () => {
    session.add(0, [stroke('mine01')])
    expect(pageItems(session.getSnapshot().board, 0).map(i => i.id)).toEqual(['mine01'])
    expect(session.getSnapshot().pending).toBe(1)
    join([], { type: 'state', items: [{ page: 0, item: stroke('theirs', 50) }], done: true })
    expect(pageItems(session.getSnapshot().board, 0).map(i => i.id)).toEqual(['theirs', 'mine01'])
    expect(sock().types()).toEqual(['hello', 'add'])
    expect(session.getSnapshot().pending).toBe(0)
  })

  it('sends changes straight away once live, and applies other people’s', () => {
    join()
    session.add(0, [stroke('mine01')])
    expect(sock().sent.at(-1)).toEqual({ type: 'add', page: 0, items: [stroke('mine01')] })
    sock().receive({ type: 'add', page: 0, items: [stroke('theirs', 5000)] })
    expect(pageItems(session.getSnapshot().board, 0).map(i => i.id)).toEqual(['mine01', 'theirs'])
    // The clock moved past the time it saw, so the next thing drawn sorts on top.
    expect(session.clock.next()).toBeGreaterThan(5000)
  })

  it('undoes and redoes your own changes, not other people’s', () => {
    join()
    session.add(0, [stroke('mine01')])
    sock().receive({ type: 'add', page: 0, items: [stroke('theirs')] })
    expect(session.getSnapshot().canUndo).toBe(true)
    session.undo()
    expect(sock().sent.at(-1)).toEqual({ type: 'del', page: 0, ids: ['mine01'] })
    expect(pageItems(session.getSnapshot().board, 0).map(i => i.id)).toEqual(['theirs'])
    session.redo()
    const redo = sock().sent.at(-1) as Extract<ClientMessage, { type: 'add' }>
    expect(redo.type).toBe('add')
    expect(redo.items[0].id).toBe('mine01')
    expect(redo.items[0].u).toBeGreaterThan(100) // newer than the original, so it wins
  })

  it('makes one undo step of a whole erasing gesture, and sends the deletes together', () => {
    join()
    sock().receive({ type: 'add', page: 0, items: [stroke('aaaaaa'), stroke('bbbbbb')] })
    session.remove(0, ['aaaaaa'], { group: 'erase-1' })
    session.remove(0, ['bbbbbb'], { group: 'erase-1' })
    expect(sock().types()).toEqual(['hello'])
    vi.advanceTimersByTime(150)
    expect(sock().sent.at(-1)).toEqual({ type: 'del', page: 0, ids: ['aaaaaa', 'bbbbbb'] })
    session.undo()
    expect(pageItems(session.getSnapshot().board, 0).map(i => i.id)).toEqual(['aaaaaa', 'bbbbbb'])
    expect(session.getSnapshot().canUndo).toBe(false)
  })

  it('sends only the latest of rapid updates (dragging a sticky)', () => {
    join()
    session.add(0, [sticky('note01')])
    for (const x of [20, 30, 40]) session.update(0, sticky('note01', { x, u: session.clock.next() }))
    vi.advanceTimersByTime(150)
    const updates = sock().sent.filter(m => m.type === 'update')
    expect(updates).toHaveLength(1)
    expect((updates[0] as { items: Sticky[] }).items.map(i => i.x)).toEqual([40])
  })

  it('sends the updates of a group moved together as one message per page', () => {
    join()
    session.add(0, [sticky('note01'), sticky('note02')])
    session.add(1, [sticky('note03')])
    session.update(0, sticky('note01', { x: 50, u: session.clock.next() }))
    session.update(0, sticky('note02', { x: 60, u: session.clock.next() }))
    session.update(1, sticky('note03', { x: 70, u: session.clock.next() }))
    vi.advanceTimersByTime(150)
    const updates = sock().sent.filter(m => m.type === 'update') as { page: number; items: Sticky[] }[]
    expect(updates.map(u => [u.page, u.items.map(i => i.x)])).toEqual([[0, [50, 60]], [1, [70]]])
  })

  it('undoes a group change in one step, sent as one message', () => {
    join()
    session.add(0, [sticky('note01'), sticky('note02')])
    session.update(0, sticky('note01', { x: 50, u: session.clock.next() }), { before: sticky('note01'), group: 'g1' })
    session.update(0, sticky('note02', { x: 60, u: session.clock.next() }), { before: sticky('note02'), group: 'g1' })
    vi.advanceTimersByTime(150)
    sock().sent = []
    session.undo()
    expect(pageItems(session.getSnapshot().board, 0).map(i => (i as Sticky).x)).toEqual([10, 10])
    expect(sock().sent).toEqual([{ type: 'update', page: 0, items: [expect.objectContaining({ id: 'note02' }), expect.objectContaining({ id: 'note01' })] }])
  })

  it('applies an update of several items from someone else', () => {
    join()
    session.add(0, [sticky('note01'), sticky('note02')])
    sock().receive({ type: 'update', page: 0, items: [sticky('note01', { x: 80, u: 9e12 }), sticky('note02', { x: 90, u: 9e12 })] })
    expect(pageItems(session.getSnapshot().board, 0).map(i => (i as Sticky).x)).toEqual([80, 90])
  })

  it('says which page you are on: in hello, and whenever it changes', () => {
    session.setPage(2)
    sock().open()
    expect(sock().sent).toEqual([{ type: 'hello', ...ME, page: 2, seat: expect.any(String) }])
    sock().receive(welcome())
    sock().receive({ type: 'state', items: [], done: true })
    session.setPage(2)
    session.setPage(3)
    expect(sock().sent.filter(m => m.type === 'page')).toEqual([{ type: 'page', page: 3 }])
  })

  it('tracks which page everyone else is on', () => {
    join([{ id: 'p1', name: 'Brave Otter', color: '#4FB3E8' }])
    sock().receive({ type: 'join', peer: { id: 'p2', name: 'Calm Owl', color: '#5DD0A8', page: 1 } })
    sock().receive({ type: 'page', from: 'p1', page: 4 })
    expect(session.getSnapshot().peers).toEqual([
      { id: 'p1', name: 'Brave Otter', color: '#4FB3E8', page: 4 },
      { id: 'p2', name: 'Calm Owl', color: '#5DD0A8', page: 1 },
    ])
  })

  it('keeps the order of changes: a waiting delete goes before a later add', () => {
    join()
    sock().receive({ type: 'add', page: 0, items: [stroke('aaaaaa')] })
    session.remove(0, ['aaaaaa'])
    session.add(0, [stroke('bbbbbb')])
    expect(sock().types()).toEqual(['hello', 'del', 'add'])
  })

  it('records an update with its earlier version so it can be undone', () => {
    join()
    session.add(0, [sticky('note01', { text: 'before' })])
    const before = sticky('note01', { text: 'before' })
    session.update(0, sticky('note01', { text: 'after', u: session.clock.next() }), { before })
    session.undo()
    const note = pageItems(session.getSnapshot().board, 0)[0] as Sticky
    expect(note.text).toBe('before')
  })

  it('clears a page and can bring it all back', () => {
    join()
    sock().receive({ type: 'add', page: 0, items: [stroke('aaaaaa'), stroke('bbbbbb')] })
    session.clear(0)
    expect(sock().sent.at(-1)).toEqual({ type: 'clear', page: 0 })
    expect(pageItems(session.getSnapshot().board, 0)).toEqual([])
    session.undo()
    expect(pageItems(session.getSnapshot().board, 0).map(i => i.id)).toEqual(['aaaaaa', 'bbbbbb'])
  })

  it('reconnects after a drop, reloads the board, and resends what was not sent', () => {
    join()
    sock().receive({ type: 'add', page: 0, items: [stroke('aaaaaa'), stroke('bbbbbb')] })
    const first = sock()
    first.drop()
    expect(session.getSnapshot().status).toBe('offline')
    session.add(0, [stroke('offln1')]) // drawn while offline
    vi.advanceTimersByTime(1000)
    expect(FakeSocket.all).toHaveLength(2)
    // While we were away someone erased aaaaaa: the fresh board no longer has it.
    join([], { type: 'state', items: [{ page: 0, item: stroke('bbbbbb') }], done: true })
    expect(pageItems(session.getSnapshot().board, 0).map(i => i.id)).toEqual(['bbbbbb', 'offln1'])
    expect(sock().sent).toContainEqual({ type: 'add', page: 0, items: [stroke('offln1')] })
  })

  it('takes back items the board had no room for, and says why', () => {
    join()
    session.add(0, [stroke('toomuch')])
    sock().receive({ type: 'error', code: 'board-full', message: 'full', page: 0, ids: ['toomuch'] })
    expect(pageItems(session.getSnapshot().board, 0)).toEqual([])
    expect(session.getSnapshot().notice).toEqual({ kind: 'board-full' })
  })

  it('closes a socket that is still connecting once it opens, without saying hello', () => {
    session.stop()
    const s = sock()
    expect(s.readyState).toBe(0)
    s.open()
    expect(s.readyState).toBe(3)
    expect(s.sent).toEqual([])
    vi.advanceTimersByTime(60_000)
    expect(FakeSocket.all).toHaveLength(1)
  })

  it('tries again after the board had too many people, when asked', () => {
    join()
    sock().receive({ type: 'error', code: 'room-full', message: 'full' })
    sock().drop()
    session.rejoin()
    expect(session.getSnapshot().status).toBe('connecting')
    expect(FakeSocket.all).toHaveLength(2)
  })

  it('stops trying when the board has too many people', () => {
    join()
    sock().receive({ type: 'error', code: 'room-full', message: 'full' })
    sock().drop()
    vi.advanceTimersByTime(60_000)
    expect(session.getSnapshot().status).toBe('room-full')
    expect(FakeSocket.all).toHaveLength(1)
  })

  it('sends the creator key in hello, for a board this browser started', () => {
    session.stop()
    const key = 'k'.repeat(43)
    session = new BoardSession({ url: 'ws://test', boardId: BOARD, identity: ME, creatorKey: key, socket: url => new FakeSocket(url) })
    session.start()
    sock().open()
    expect(sock().sent).toEqual([{ type: 'hello', ...ME, page: 0, key, seat: expect.any(String) }])
  })

  it('stops, and drops what wasn’t sent, when the board is deleted; tries again when asked (restored)', () => {
    join()
    sock().drop()
    session.add(0, [stroke('waiting')]) // offline: waits in the outbox
    vi.advanceTimersByTime(1000)
    sock().open()
    sock().receive({ type: 'error', code: 'board-deleted', message: 'This board was deleted.' })
    sock().drop()
    vi.advanceTimersByTime(60_000)
    expect(session.getSnapshot()).toMatchObject({ status: 'deleted', pending: 0 })
    expect(FakeSocket.all).toHaveLength(2)
    session.retryNow()
    expect(FakeSocket.all).toHaveLength(2)

    session.rejoin()
    expect(session.getSnapshot().status).toBe('connecting')
    sock().open()
    expect(sock().types()).toEqual(['hello'])
  })

  it('shares the cursor only when someone else is there to see it', () => {
    join()
    session.cursor(0, 10, 10)
    vi.advanceTimersByTime(500)
    expect(sock().types()).toEqual(['hello'])
    sock().receive({ type: 'join', peer: { id: 'p1', name: 'Brave Otter', color: '#4FB3E8' } })
    session.cursor(0, 10, 10)
    session.cursor(0, 11, 11)
    session.cursor(0, 12, 12)
    vi.advanceTimersByTime(500)
    const cursors = sock().sent.filter(m => m.type === 'cursor')
    expect(cursors.length).toBeGreaterThanOrEqual(1)
    expect(cursors.length).toBeLessThan(3)
    expect(cursors.at(-1)).toEqual({ type: 'cursor', page: 0, x: 12, y: 12 })
  })

  it('stops sharing the cursor in a big room (every copy costs)', () => {
    join(Array.from({ length: 15 }, (_, i) => ({ id: `p${i}`, name: 'Brave Otter', color: '#4FB3E8' })))
    session.cursor(0, 10, 10)
    vi.advanceTimersByTime(5000)
    expect(sock().types()).toEqual(['hello'])
  })

  it('shares ink being drawn in batches, and drops what the finished stroke replaces', () => {
    const ink = (pts: number[]) => ({ id: 'ink001', tool: 'pen' as const, color: '#000000', size: 4, pts })
    join()
    session.live(0, ink([1, 1]))
    vi.advanceTimersByTime(1000)
    expect(sock().types()).toEqual(['hello']) // nobody to see it
    sock().receive({ type: 'join', peer: { id: 'p1', name: 'Brave Otter', color: '#4FB3E8' } })
    for (let i = 0; i < 10; i++) session.live(0, ink([i, i]))
    vi.advanceTimersByTime(1000)
    const lives = sock().sent.filter(m => m.type === 'live')
    expect(lives.length).toBeGreaterThanOrEqual(1)
    expect(lives.length).toBeLessThanOrEqual(3)
    expect(lives.flatMap(m => (m.type === 'live' ? m.ink.pts : []))).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9])
    session.live(0, ink([20, 20])) // sent at once: the last batch went a while ago
    session.live(0, ink([21, 21])) // waits for the next batch…
    session.add(0, [stroke('ink001')]) // …which the finished stroke replaces
    vi.advanceTimersByTime(1000)
    const after = sock().sent.filter(m => m.type === 'live')
    expect(after).toHaveLength(lives.length + 1)
    expect(after.at(-1)).toMatchObject({ ink: { pts: [20, 20] } })
  })

  it('tracks who is here, where they point, and the ink they are drawing', () => {
    join([{ id: 'p1', name: 'Brave Otter', color: '#4FB3E8' }])
    sock().receive({ type: 'cursor', from: 'p1', page: 0, x: 5, y: 6 })
    sock().receive({ type: 'live', from: 'p1', page: 0, ink: { id: 'ink001', tool: 'pen', color: '#000000', size: 4, pts: [1, 1] } })
    sock().receive({ type: 'live', from: 'p1', page: 0, ink: { id: 'ink001', tool: 'pen', color: '#000000', size: 4, pts: [2, 2] } })
    let s = session.getSnapshot()
    expect(s.cursors.p1).toMatchObject({ page: 0, x: 5, y: 6 })
    expect(Object.values(s.live)).toEqual([expect.objectContaining({ from: 'p1', page: 0, pts: [1, 1, 2, 2] })])
    // The finished stroke replaces the live ink.
    sock().receive({ type: 'add', page: 0, items: [stroke('ink001')] })
    expect(session.getSnapshot().live).toEqual({})
    sock().receive({ type: 'leave', id: 'p1' })
    s = session.getSnapshot()
    expect(s.peers).toEqual([])
    expect(s.cursors.p1).toBeUndefined()
  })

  it('keeps someone’s laser trail until it has faded, and drops other stale ink sooner', () => {
    join([{ id: 'p1', name: 'Brave Otter', color: '#4FB3E8' }])
    sock().receive({ type: 'live', from: 'p1', page: 0, ink: { id: 'laser01', tool: 'laser', color: '#F25B3A', size: 6, pts: [1, 1] } })
    sock().receive({ type: 'live', from: 'p1', page: 0, ink: { id: 'ink0001', tool: 'pen', color: '#000000', size: 4, pts: [1, 1] } })
    vi.advanceTimersByTime(4000)
    expect(Object.values(session.getSnapshot().live).map(l => l.tool)).toEqual(['laser'])
    vi.advanceTimersByTime(2000)
    expect(session.getSnapshot().live).toEqual({})
  })

  it('pings now and then so API Gateway keeps the connection open', () => {
    join()
    vi.advanceTimersByTime(5 * 60_000 + 10)
    expect(sock().types()).toContain('ping')
  })
})

describe('this device’s copy of the board', () => {
  let session: BoardSession
  let copies: ReturnType<typeof memoryCopies>
  const sock = () => FakeSocket.all.at(-1)!

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_800_000_000_000)
    FakeSocket.all = []
    copies = memoryCopies()
  })
  afterEach(() => {
    session.stop()
    vi.useRealTimers()
  })

  const keep = (items: Item[], title = '') => {
    const board: BoardState = { ...emptyBoard(), meta: { ...emptyBoard().meta, title } }
    copies.kept.set(BOARD, applyOp(board, { type: 'load', items: items.map(item => ({ page: 0, item })) }))
  }
  const create = (opts: Partial<SessionOptions> = {}) => {
    session = new BoardSession({ url: 'ws://test', boardId: BOARD, identity: ME, socket: url => new FakeSocket(url), copies, ...opts })
    session.start()
  }
  /** Opens the board, and lets it read the copy. */
  const open = async (opts: Partial<SessionOptions> = {}) => {
    create(opts)
    await vi.advanceTimersByTimeAsync(0)
  }
  const join = (items: Item[] = []) => {
    sock().open()
    sock().receive(welcome())
    sock().receive({ type: 'state', items: items.map(item => ({ page: 0, item })), done: true })
  }
  const shown = () => pageItems(session.getSnapshot().board, 0).map(i => i.id)
  const kept = () => Object.keys(copies.kept.get(BOARD)?.pages[0] ?? {}).sort()

  it('shows the copy kept last time at once, then the service’s copy in its place', async () => {
    keep([stroke('a'), stroke('b'), stroke('later', 1_900_000_000_000)], 'Fractions')
    await open()
    expect(session.getSnapshot()).toMatchObject({ copy: 'saved', status: 'connecting', board: { meta: { title: 'Fractions' } } })
    expect(shown()).toEqual(['a', 'b', 'later'])
    expect(session.clock.next()).toBeGreaterThan(1_900_000_000_000) // drawn after what's on screen

    join([stroke('a'), stroke('c')]) // meanwhile, someone took away b and 'later', and drew c
    expect(session.getSnapshot()).toMatchObject({ copy: 'current', status: 'live', board: { meta: { title: '' } } })
    expect(shown()).toEqual(['a', 'c'])
  })

  it('puts what you draw on the copy on top of the service’s, and sends it on joining', async () => {
    keep([stroke('a')])
    await open()
    session.add(0, [stroke('mine', 200)])
    expect(shown()).toEqual(['a', 'mine'])
    join([stroke('a'), stroke('c')])
    expect(shown()).toEqual(['a', 'c', 'mine'])
    expect(sock().sent).toEqual([{ type: 'hello', ...ME, page: 0, seat: expect.any(String) }, { type: 'add', page: 0, items: [stroke('mine', 200)] }])
  })

  it('puts what you drew before the copy was read on top of it', async () => {
    keep([stroke('a')])
    create()
    session.add(0, [stroke('quick', 200)])
    await vi.advanceTimersByTimeAsync(0)
    expect(shown()).toEqual(['a', 'quick'])
    join([stroke('a')])
    expect(shown()).toEqual(['a', 'quick'])
    expect(sock().types()).toEqual(['hello', 'add'])
  })

  it('shows nothing until the board arrives when this device has no copy, and says so', async () => {
    await open()
    expect(session.getSnapshot().copy).toBe('none')
    join([stroke('a')])
    expect(session.getSnapshot().copy).toBe('current')
    expect(shown()).toEqual(['a'])
  })

  it('ignores the copy if the service’s arrived first', async () => {
    keep([stroke('a'), stroke('gone')])
    create()
    join([stroke('a')])
    await vi.advanceTimersByTimeAsync(0)
    expect(shown()).toEqual(['a'])
    expect(session.getSnapshot().copy).toBe('current')
  })

  it('starts a new board as it is: empty, nothing to wait for', async () => {
    await open({ fresh: true })
    expect(session.getSnapshot()).toMatchObject({ copy: 'current', status: 'connecting' })
    expect(shown()).toEqual([])
  })

  it('shows the copy of a new board opened again (after changing your name)', async () => {
    keep([stroke('a')])
    await open({ fresh: true })
    expect(session.getSnapshot().copy).toBe('saved')
    expect(shown()).toEqual(['a'])
  })

  it('keeps the copy up to date while connected: on joining, a few seconds after changes, and on leaving', async () => {
    await open()
    join([stroke('a')])
    expect(kept()).toEqual(['a'])

    session.add(0, [stroke('b')])
    sock().receive({ type: 'add', page: 0, items: [stroke('c')] }) // someone else's
    expect(kept()).toEqual(['a'])
    await vi.advanceTimersByTimeAsync(3000)
    expect(kept()).toEqual(['a', 'b', 'c'])

    session.add(0, [stroke('d')])
    session.stop()
    expect(kept()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('leaves out of the copy what you draw offline, which may never get to the service', async () => {
    await open()
    join([stroke('a')])
    session.add(0, [stroke('b')])
    sock().drop() // b was sent: the copy keeps it
    expect(kept()).toEqual(['a', 'b'])

    session.add(0, [stroke('offline')])
    await vi.advanceTimersByTimeAsync(3000) // trying to reconnect
    session.saveCopyNow()
    expect(kept()).toEqual(['a', 'b'])

    join([stroke('a'), stroke('b')]) // back: the change goes, and then into the copy
    expect(sock().types()).toEqual(['hello', 'add', 'add']) // b again (sent just before the drop), and the new one
    expect(kept()).toEqual(['a', 'b', 'offline'])
  })

  it('stops trying, and keeps no copy, when there is no such board', async () => {
    keep([stroke('a')])
    await open()
    sock().open()
    sock().receive({ type: 'error', code: 'no-board', message: 'There is no board with this link.' })
    sock().drop()
    expect(session.getSnapshot().status).toBe('missing')
    const sockets = FakeSocket.all.length
    await vi.advanceTimersByTimeAsync(60_000)
    session.retryNow()
    expect(FakeSocket.all).toHaveLength(sockets)
    expect(copies.kept.has(BOARD)).toBe(false)
  })

  it('deletes the copy of a board that was deleted', async () => {
    keep([stroke('a')])
    await open()
    sock().open()
    sock().receive({ type: 'error', code: 'board-deleted', message: 'This board was deleted.' })
    expect(copies.kept.has(BOARD)).toBe(false)
    session.stop()
    expect(copies.kept.has(BOARD)).toBe(false)
  })
})

describe('pace', () => {
  it('sends as often as allowed when only one other person is there', () => {
    expect(pace(1, 150, 2000)).toBe(150)
  })

  it('slows down as the room grows, so the copies stay within budget', () => {
    for (const others of [2, 4, 6, 8]) {
      const ms = pace(others, 50, 10_000)!
      const copiesPerSecond = ((others + 1) * others * 1000) / ms
      expect(copiesPerSecond).toBeLessThanOrEqual(ROOM_COPIES_PER_SECOND + 1e-9)
    }
  })

  it('stops when it would be too slow to be useful, or nobody would see it', () => {
    expect(pace(30, 150, 2000)).toBeNull()
    expect(pace(0, 150, 2000)).toBeNull()
  })
})
