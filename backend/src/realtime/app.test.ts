import { beforeEach, describe, expect, it } from 'vitest'
import { LIMITS, type ServerMessage, type Stroke, type Sticky } from '@grooveboard/shared'
import { MemoryStore } from '../store/memory'
import { hashCreatorKey } from '../store/types'
import { createRealtime, chunkItems, endBoard, type Realtime } from './app'
import type { Sender } from './sender'

const NOW = 1_800_000_000_000
const BOARD = '6f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d'
const OTHER_BOARD = '7f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d'
const ORIGIN = 'https://grooveboard.online'

class FakeSender implements Sender {
  sent = new Map<string, ServerMessage[]>()
  closed: string[] = []
  gone = new Set<string>()
  async send(id: string, msg: ServerMessage) {
    if (this.gone.has(id)) return 'gone' as const
    this.sent.set(id, [...(this.sent.get(id) ?? []), msg])
    return 'ok' as const
  }
  async close(id: string) {
    this.closed.push(id)
  }
  to(id: string) {
    return this.sent.get(id) ?? []
  }
  types(id: string) {
    return this.to(id).map(m => m.type)
  }
  clear() {
    this.sent.clear()
  }
}

const stroke = (id: string, over: Partial<Stroke> = {}): Stroke => ({
  kind: 'stroke', id, t: NOW, u: NOW, tool: 'pen', color: '#2A2118', size: 4, pts: [1, 2, 3, 4], ...over,
})
const sticky = (id: string, over: Partial<Sticky> = {}): Sticky => ({
  kind: 'sticky', id, t: NOW, u: NOW, x: 10, y: 10, color: '#FFE066', rot: 0, text: '', ...over,
})

describe('realtime app', () => {
  let store: MemoryStore
  let sender: FakeSender
  let app: Realtime
  let now: number

  const connect = (id: string, over: { board?: string; origin?: string; ip?: string } = {}) =>
    app.onConnect({ connectionId: id, board: BOARD, origin: ORIGIN, ip: '203.0.113.7', ...over })
  const say = (id: string, msg: unknown) => app.onMessage({ connectionId: id, body: JSON.stringify(msg) })
  const join = async (id: string, name = 'Happy Panda', board = BOARD) => {
    expect(await connect(id, { board })).toEqual({ status: 200 })
    await say(id, { type: 'hello', name, color: '#F25B3A' })
  }

  beforeEach(() => {
    store = new MemoryStore()
    sender = new FakeSender()
    now = NOW
    app = createRealtime({
      store, sender, now: () => now, log: () => {},
      config: { disabled: false, allowedOrigins: [ORIGIN], ipSalt: 'salt' },
    })
  })

  describe('connecting', () => {
    it('accepts a connection to a board id', async () => {
      expect(await connect('a')).toEqual({ status: 200 })
    })

    it('refuses what is not a board id', async () => {
      expect(await connect('a', { board: '42' })).toEqual({ status: 400 })
    })

    it('refuses pages served from other sites', async () => {
      expect(await connect('a', { origin: 'https://evil.example' })).toEqual({ status: 403 })
      expect(await connect('b', { origin: undefined })).toEqual({ status: 403 })
    })

    it('refuses everything while switched off', async () => {
      app = createRealtime({ store, sender, now: () => now, log: () => {}, config: { disabled: true, allowedOrigins: [], ipSalt: 's' } })
      expect(await connect('a')).toEqual({ status: 503 })
    })

    it('caps connections from one IP address', async () => {
      for (let i = 0; i < LIMITS.maxConnectionsPerIp; i++) {
        expect(await connect(`c${i}`)).toEqual({ status: 200 })
      }
      expect(await connect('one-too-many')).toEqual({ status: 429 })
      expect(await connect('elsewhere', { ip: '198.51.100.1' })).toEqual({ status: 200 })
    })

    it('never stores the IP address itself', async () => {
      await connect('a')
      expect(JSON.stringify(store.dump())).not.toContain('203.0.113.7')
    })
  })

  describe('joining', () => {
    it('says when nobody has started a board with a short id, and starts nothing', async () => {
      const board = 'k7mx4tnp2q'
      await join('a', 'Happy Panda', board)
      expect(sender.to('a')).toEqual([{ type: 'error', code: 'no-board', message: 'There is no board with this link.' }])
      expect(sender.closed).toEqual(['a'])
      expect(await store.listConnections(board, now)).toEqual([])

      // Its creator's key starts it, and then anyone with the link can open it.
      await connect('maker', { board })
      await say('maker', { type: 'hello', name: 'Happy Panda', color: '#F25B3A', key: 'k'.repeat(43) })
      expect(sender.types('maker')).toEqual(['welcome', 'state'])
      await join('b', 'Brave Otter', board)
      expect(sender.types('b')).toEqual(['welcome', 'state'])
    })

    it('still opens an older (UUID) board that isn’t there as an empty one', async () => {
      await join('a')
      expect(sender.types('a')).toEqual(['welcome', 'state'])
    })

    it('welcomes with who is here and the board settings, then sends the board', async () => {
      await join('a')
      await say('a', { type: 'add', page: 0, items: [stroke('s00001')] })
      await say('a', { type: 'meta', meta: { title: 'Math' } })

      await join('b', 'Brave Otter')
      const [welcome, state] = sender.to('b')
      expect(welcome).toEqual({
        type: 'welcome', you: 'b',
        peers: [{ id: 'a', name: 'Happy Panda', color: '#F25B3A' }],
        meta: { title: 'Math', pages: 1, background: 'blank' },
      })
      expect(state).toEqual({ type: 'state', items: [{ page: 0, item: stroke('s00001') }], done: true })
    })

    it('passes on the page a newcomer is on, from their hello', async () => {
      await join('a')
      sender.clear()
      await connect('b')
      await say('b', { type: 'hello', name: 'Brave Otter', color: '#F25B3A', page: 2 })
      expect(sender.to('a')).toEqual([{ type: 'join', peer: { id: 'b', name: 'Brave Otter', color: '#F25B3A', page: 2 } }])
    })

    it('tells the others who joined, and who left', async () => {
      await join('a')
      await join('b', 'Brave Otter')
      expect(sender.to('a')).toContainEqual({ type: 'join', peer: { id: 'b', name: 'Brave Otter', color: '#F25B3A' } })
      await app.onDisconnect({ connectionId: 'b' })
      expect(sender.to('a')).toContainEqual({ type: 'leave', id: 'b' })
    })

    it('replaces the connection a page lost when it comes back, and never passes on its seat', async () => {
      const SEAT = 'AbCdEfGhIjKlMnOpQrSt-_'
      const hello = { type: 'hello', name: 'Happy Panda', color: '#F25B3A', seat: SEAT }
      await connect('a1')
      await say('a1', { ...hello, page: 1 })
      await join('b', 'Brave Otter')
      sender.clear()
      // The same page, on a new connection: the old one never said goodbye.
      await connect('a2')
      await say('a2', hello)
      expect(sender.closed).toEqual(['a1'])
      expect(sender.to('b')).toEqual([
        { type: 'leave', id: 'a1' },
        { type: 'join', peer: { id: 'a2', name: 'Happy Panda', color: '#F25B3A' } },
      ])
      expect(sender.to('a2')[0]).toEqual({ type: 'welcome', you: 'a2', peers: [{ id: 'b', name: 'Brave Otter', color: '#F25B3A' }], meta: expect.anything() })
      expect((await store.listConnections(BOARD, now)).map(c => c.id).sort()).toEqual(['a2', 'b'])
      // The old connection's disconnect, when it comes, announces nothing more.
      await app.onDisconnect({ connectionId: 'a1' })
      expect(sender.types('b').filter(t => t === 'leave')).toHaveLength(1)
      // Someone else joining is told about a2, without its seat.
      await join('c', 'Calm Koala')
      const { peers } = sender.to('c')[0] as Extract<ServerMessage, { type: 'welcome' }>
      expect(peers).toHaveLength(2)
      expect(peers).toContainEqual({ id: 'a2', name: 'Happy Panda', color: '#F25B3A' })
      for (const id of ['a2', 'b', 'c']) expect(JSON.stringify(sender.to(id))).not.toContain(SEAT)
    })

    it('leaves other pages with the same name alone', async () => {
      await connect('a1')
      await say('a1', { type: 'hello', name: 'Happy Panda', color: '#F25B3A', seat: 'AbCdEfGhIjKlMnOpQrSt-_' })
      await connect('a2')
      await say('a2', { type: 'hello', name: 'Happy Panda', color: '#F25B3A', seat: 'ZyXwVuTsRqPoNmLkJiHg-_' })
      await join('a3')
      expect(sender.closed).toEqual([])
      expect((await store.listConnections(BOARD, now)).map(c => c.id).sort()).toEqual(['a1', 'a2', 'a3'])
    })

    it('sends an empty board as one empty, finished state message', async () => {
      await join('a')
      expect(sender.to('a')[1]).toEqual({ type: 'state', items: [], done: true })
    })

    it('turns people away when the board is crowded', async () => {
      for (let i = 0; i < LIMITS.maxPeersPerBoard; i++) await join(`p${i}`)
      sender.clear()
      await join('late')
      expect(sender.to('late')).toEqual([expect.objectContaining({ type: 'error', code: 'room-full' })])
      expect(sender.closed).toContain('late')
    })
  })

  describe('changes', () => {
    beforeEach(async () => {
      await join('a')
      await join('b', 'Brave Otter')
      await join('elsewhere', 'Calm Owl', OTHER_BOARD)
      sender.clear()
    })

    it('stores an add and passes it to everyone else on the board', async () => {
      await say('a', { type: 'add', page: 0, items: [stroke('s00001')] })
      expect(sender.to('b')).toEqual([{ type: 'add', page: 0, items: [stroke('s00001')] }])
      expect(sender.to('a')).toEqual([])
      expect(sender.to('elsewhere')).toEqual([])
      expect(await store.loadItems(BOARD)).toEqual([{ page: 0, item: stroke('s00001') }])
    })

    it('passes on updates only when they won', async () => {
      await say('a', { type: 'add', page: 0, items: [sticky('n00001')] })
      sender.clear()
      await say('a', { type: 'update', page: 0, items: [sticky('n00001', { u: NOW + 2, text: 'new' })] })
      await say('b', { type: 'update', page: 0, items: [sticky('n00001', { u: NOW + 1, text: 'stale' })] })
      expect(sender.to('b')).toEqual([{ type: 'update', page: 0, items: [sticky('n00001', { u: NOW + 2, text: 'new' })] }])
      expect(sender.to('a')).toEqual([])
    })

    it('stores an update of several items and passes on, in one message, the ones that won', async () => {
      await say('a', { type: 'add', page: 0, items: [sticky('n00001'), sticky('n00002')] })
      sender.clear()
      await say('a', { type: 'update', page: 0, items: [sticky('n00001', { u: NOW + 2, x: 50 }), sticky('n00002', { u: NOW + 2, x: 60 }), sticky('gone01', { u: NOW + 2 })] })
      expect(sender.to('b')).toEqual([{ type: 'update', page: 0, items: [sticky('n00001', { u: NOW + 2, x: 50 }), sticky('n00002', { u: NOW + 2, x: 60 })] }])
      expect((await store.loadItems(BOARD)).map(i => (i.item as { x: number }).x)).toEqual([50, 60])
    })

    it('passes on the page someone moved to, and tells newcomers where everyone is', async () => {
      await say('a', { type: 'page', page: 3 })
      expect(sender.to('b')).toEqual([{ type: 'page', from: 'a', page: 3 }])
      expect(sender.to('a')).toEqual([])
      await join('c', 'Calm Owl')
      const [welcome] = sender.to('c')
      expect(welcome).toMatchObject({ peers: expect.arrayContaining([{ id: 'a', name: 'Happy Panda', color: '#F25B3A', page: 3 }]) })
    })

    it('passes on deletes, naming only what was really deleted', async () => {
      await say('a', { type: 'add', page: 0, items: [stroke('s00001'), stroke('s00002')] })
      sender.clear()
      await say('a', { type: 'del', page: 0, ids: ['s00001', 'nothere'] })
      expect(sender.to('b')).toEqual([{ type: 'del', page: 0, ids: ['s00001'] }])
    })

    it('answers a clear with the deleted ids, to everyone including the one who cleared', async () => {
      await say('a', { type: 'add', page: 1, items: [stroke('s00001'), sticky('n00001')] })
      await say('a', { type: 'add', page: 2, items: [stroke('s00002')] })
      sender.clear()
      await say('b', { type: 'clear', page: 1 })
      for (const who of ['a', 'b']) {
        const dels = sender.to(who)
        expect(dels).toHaveLength(1)
        expect(dels[0]).toMatchObject({ type: 'del', page: 1 })
        expect((dels[0] as { ids: string[] }).ids.sort()).toEqual(['n00001', 's00001'])
      }
      expect((await store.loadItems(BOARD)).map(i => i.item.id)).toEqual(['s00002'])
    })

    it('passes on settings, cursors and live ink without storing the last two', async () => {
      await say('a', { type: 'meta', meta: { pages: 2 } })
      await say('a', { type: 'cursor', page: 0, x: 5, y: 6 })
      await say('a', { type: 'cursor', page: null })
      const ink = { id: 'live01', tool: 'laser', color: '#F25B3A', size: 6, pts: [1, 2] }
      await say('a', { type: 'live', page: 0, ink })
      expect(sender.to('b')).toEqual([
        { type: 'meta', meta: { pages: 2 } },
        { type: 'cursor', from: 'a', page: 0, x: 5, y: 6 },
        { type: 'cursor', from: 'a', page: null },
        { type: 'live', from: 'a', page: 0, ink },
      ])
      expect(await store.getMeta(BOARD)).toMatchObject({ pages: 2 })
    })

    it('refuses adds that would overflow the board, naming the refused items', async () => {
      store.limits = { maxBoardItems: 1, maxBoardBytes: LIMITS.maxBoardBytes }
      await say('a', { type: 'add', page: 0, items: [stroke('s00001')] })
      await say('a', { type: 'add', page: 0, items: [stroke('s00002')] })
      expect(sender.to('a')).toEqual([expect.objectContaining({ type: 'error', code: 'board-full', page: 0, ids: ['s00002'] })])
      expect(sender.to('b')).toEqual([{ type: 'add', page: 0, items: [stroke('s00001')] }])
    })

    it('answers an invalid message with an error and changes nothing', async () => {
      await say('a', { type: 'add', page: 0, items: [{ kind: 'stroke', id: 'x' }] })
      expect(sender.to('a')).toEqual([expect.objectContaining({ type: 'error', code: 'invalid' })])
      expect(sender.to('b')).toEqual([])
    })

    it('drops messages over the rate limit, and lets them through again in the next window', async () => {
      now += LIMITS.rateWindowSeconds * 1000 // a fresh window: hello used one message of this one
      for (let i = 0; i < LIMITS.maxMessagesPerWindow + 10; i++) await say('a', { type: 'cursor', page: 0, x: i, y: 0 })
      expect(sender.to('b')).toHaveLength(LIMITS.maxMessagesPerWindow)
      now += LIMITS.rateWindowSeconds * 1000
      await say('a', { type: 'cursor', page: 0, x: 0, y: 0 })
      expect(sender.to('b')).toHaveLength(LIMITS.maxMessagesPerWindow + 1)
    })

    it('forgets connections that have gone away while broadcasting', async () => {
      sender.gone.add('b')
      await say('a', { type: 'cursor', page: 0, x: 1, y: 1 })
      expect((await store.listConnections(BOARD, now)).map(c => c.id)).toEqual(['a'])
    })

    it('tells an unknown connection it has not joined', async () => {
      await say('stranger', { type: 'ping' })
      expect(sender.to('stranger')).toEqual([expect.objectContaining({ type: 'error', code: 'not-joined' })])
    })
  })

  describe('boards with an owner, and the trash', () => {
    const KEY = 'k'.repeat(43)
    const deleted = (id: string) => sender.to(id).filter(m => m.type === 'error' && m.code === 'board-deleted')

    it('starts a board with the hash of its creator’s key, never the key', async () => {
      await connect('a')
      await say('a', { type: 'hello', name: 'Happy Panda', color: '#F25B3A', key: KEY })
      expect(await store.claimBoard(BOARD, hashCreatorKey(KEY), 'user-1', now)).toBe(true)
      expect(JSON.stringify(await store.ownedBoards('user-1'))).not.toContain(KEY)
    })

    it('turns people away from a board in the trash, and lets them back once it’s restored', async () => {
      await store.claimBoard(BOARD, hashCreatorKey(KEY), 'user-1', now)
      await store.trashBoard(BOARD, 'user-1', now)
      await join('a')
      expect(sender.types('a')).toEqual(['error'])
      expect(deleted('a')).toHaveLength(1)
      expect(sender.closed).toEqual(['a'])
      await say('a', { type: 'add', page: 0, items: [stroke('aaaaaa')] })
      expect(await store.loadItems(BOARD)).toEqual([])

      await store.restoreBoard(BOARD, 'user-1', now)
      await join('b')
      expect(sender.types('b')).toEqual(['welcome', 'state'])
    })

    it('ends everyone’s connection when the board goes in the trash, saying why', async () => {
      await store.claimBoard(BOARD, hashCreatorKey(KEY), 'user-1', now)
      await join('a')
      await join('b', 'Brave Otter')
      await join('c', 'Calm Fox', OTHER_BOARD)
      await store.trashBoard(BOARD, 'user-1', now)
      await endBoard({ store, sender, now: () => now }, BOARD)
      expect(deleted('a')).toHaveLength(1)
      expect(deleted('b')).toHaveLength(1)
      expect(deleted('c')).toHaveLength(0)
      expect(sender.closed.sort()).toEqual(['a', 'b'])
      expect(await store.listConnections(BOARD, now)).toEqual([])
    })

    it('refuses changes that slip in after the board went in the trash', async () => {
      await store.claimBoard(BOARD, hashCreatorKey(KEY), 'user-1', now)
      await join('a')
      await store.trashBoard(BOARD, 'user-1', now)
      await say('a', { type: 'meta', meta: { title: 'still here?' } })
      expect(deleted('a')).toHaveLength(1)
      expect(await store.getMeta(BOARD)).toMatchObject({ title: '' })
    })
  })
})

describe('chunkItems', () => {
  it('splits a board into messages that fit under API Gateway’s limit', () => {
    const big = (id: string) => ({ page: 0, item: stroke(id, { pts: Array(4000).fill(123.4) }) })
    const items = Array.from({ length: 30 }, (_, i) => big(`s${String(i).padStart(5, '0')}`))
    const chunks = chunkItems(items, 100_000)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.flat()).toEqual(items)
    for (const c of chunks) expect(JSON.stringify(c).length).toBeLessThanOrEqual(100_000)
  })

  it('returns one empty chunk for an empty board', () => {
    expect(chunkItems([], 100_000)).toEqual([[]])
  })
})
