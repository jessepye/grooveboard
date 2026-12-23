// One set of tests for every Store: the in-memory one (local dev and unit tests) and
// the DynamoDB one (production, tested against DynamoDB Local). Passing the same tests
// is what lets the app be developed against memory and trusted on DynamoDB.

import { beforeEach, describe, expect, it } from 'vitest'
import { LIMITS, type Item, type Sticky, type Stroke } from '@grooveboard/shared'
import { hashCreatorKey, type Store } from './types'

const NOW = 1_800_000_000_000
const HOUR = 3600_000

const stroke = (id: string, over: Partial<Stroke> = {}): Stroke => ({
  kind: 'stroke', id, t: NOW, u: NOW, tool: 'pen', color: '#000000', size: 4, pts: [1, 2, 3, 4], ...over,
})
const sticky = (id: string, over: Partial<Sticky> = {}): Sticky => ({
  kind: 'sticky', id, t: NOW, u: NOW, x: 10, y: 10, color: '#FFE066', rot: 0, text: 'hi', ...over,
})
const ids = (items: { item: Item }[]) => items.map(i => i.item.id).sort()

export function storeContract(name: string, makeStore: () => Promise<Store> | Store) {
  describe(`${name}: the Store contract`, () => {
    let store: Store
    let board: string
    beforeEach(async () => {
      store = await makeStore()
      board = crypto.randomUUID() // a fresh board per test, so a shared table works
    })

    describe('connections', () => {
      it('remembers which board a connection is on, and forgets it on disconnect', async () => {
        const id = `c-${crypto.randomUUID()}`
        await store.addConnection({ id, board, ipHash: 'ip1', now: NOW })
        expect(await store.listConnections(board, NOW)).toEqual([{ id }])
        const use = await store.useConnection(id, NOW)
        expect(use).toMatchObject({ allowed: true, conn: { id, board, ipHash: 'ip1' } })

        expect(await store.removeConnection(id)).toMatchObject({ id, board })
        expect(await store.listConnections(board, NOW)).toEqual([])
        expect(await store.useConnection(id, NOW)).toBeNull()
        expect(await store.removeConnection(id)).toBeNull()
      })

      it('lists names once a connection has said hello', async () => {
        const id = `c-${crypto.randomUUID()}`
        await store.addConnection({ id, board, ipHash: 'ip', now: NOW })
        await store.setPresence(id, board, { name: 'Happy Panda', color: '#F25B3A' }, NOW)
        expect(await store.listConnections(board, NOW)).toEqual([{ id, name: 'Happy Panda', color: '#F25B3A' }])
      })

      it('keeps the page someone is looking at, from hello and when it changes', async () => {
        const id = `c-${crypto.randomUUID()}`
        await store.addConnection({ id, board, ipHash: 'ip', now: NOW })
        await store.setPresence(id, board, { name: 'Happy Panda', color: '#F25B3A', page: 2 }, NOW)
        expect(await store.listConnections(board, NOW)).toEqual([{ id, name: 'Happy Panda', color: '#F25B3A', page: 2 }])
        await store.setPage(id, board, 0)
        expect(await store.listConnections(board, NOW)).toEqual([{ id, name: 'Happy Panda', color: '#F25B3A', page: 0 }])
        // A connection that is gone stays gone.
        await store.removeConnection(id)
        await store.setPage(id, board, 1)
        expect(await store.listConnections(board, NOW)).toEqual([])
      })

      it('keeps the seat of the page a connection belongs to', async () => {
        const id = `c-${crypto.randomUUID()}`
        await store.addConnection({ id, board, ipHash: 'ip', now: NOW })
        await store.setPresence(id, board, { name: 'Happy Panda', color: '#F25B3A', page: 1, seat: 'AbCdEfGhIjKlMnOpQrSt-_' }, NOW)
        expect(await store.listConnections(board, NOW)).toEqual([{ id, name: 'Happy Panda', color: '#F25B3A', page: 1, seat: 'AbCdEfGhIjKlMnOpQrSt-_' }])
      })

      it('ignores connections past their expiry (a missed disconnect)', async () => {
        const id = `c-${crypto.randomUUID()}`
        await store.addConnection({ id, board, ipHash: 'ip', now: NOW })
        expect(await store.listConnections(board, NOW + 3 * HOUR)).toEqual([])
      })

      it('counts open connections per IP', async () => {
        const ip = `ip-${crypto.randomUUID()}`
        const a = `c-${crypto.randomUUID()}`
        await store.addConnection({ id: a, board, ipHash: ip, now: NOW })
        await store.addConnection({ id: `c-${crypto.randomUUID()}`, board, ipHash: ip, now: NOW })
        expect(await store.countConnectionsFromIp(ip, NOW)).toBe(2)
        await store.removeConnection(a)
        expect(await store.countConnectionsFromIp(ip, NOW)).toBe(1)
        expect(await store.countConnectionsFromIp(ip, NOW + 3 * HOUR)).toBe(0)
      })

      it('allows a burst of messages per window, then refuses until the next window', async () => {
        const id = `c-${crypto.randomUUID()}`
        await store.addConnection({ id, board, ipHash: 'ip', now: NOW })
        let allowed = 0
        for (let i = 0; i < LIMITS.maxMessagesPerWindow + 5; i++) {
          if ((await store.useConnection(id, NOW))?.allowed) allowed++
        }
        expect(allowed).toBe(LIMITS.maxMessagesPerWindow)
        // Over the limit is not the same as unknown: the connection still comes back.
        expect(await store.useConnection(id, NOW)).toEqual({ allowed: false, conn: { id, board, ipHash: 'ip', connectedAt: NOW } })
        const later = NOW + LIMITS.rateWindowSeconds * 1000
        expect((await store.useConnection(id, later))?.allowed).toBe(true)
      }, 30_000)
    })

    describe('boards', () => {
      it('starts empty with default settings', async () => {
        expect(await store.loadItems(board)).toEqual([])
        expect(await store.getMeta(board)).toEqual({ title: '', pages: 1, background: 'blank' })
      })

      it('stores items per page and loads them all back', async () => {
        expect(await store.addItems(board, 0, [stroke('aaaaaa'), sticky('bbbbbb')], NOW)).toEqual({ ok: true })
        expect(await store.addItems(board, 3, [stroke('cccccc')], NOW)).toEqual({ ok: true })
        const loaded = await store.loadItems(board)
        expect(ids(loaded)).toEqual(['aaaaaa', 'bbbbbb', 'cccccc'])
        expect(loaded.find(i => i.item.id === 'cccccc')?.page).toBe(3)
        expect(loaded.find(i => i.item.id === 'bbbbbb')?.item).toEqual(sticky('bbbbbb'))
      })

      it('updates an item only while it exists and only with a newer version', async () => {
        await store.addItems(board, 0, [sticky('ssssss', { u: NOW + 5, text: 'five' })], NOW)
        expect(await store.updateItem(board, 0, sticky('ssssss', { u: NOW + 4, text: 'four' }), NOW)).toBe(false)
        expect(await store.updateItem(board, 0, sticky('ssssss', { u: NOW + 6, text: 'six' }), NOW)).toBe(true)
        expect(await store.updateItem(board, 0, sticky('gone00', { u: NOW + 9 }), NOW)).toBe(false)
        const [only] = await store.loadItems(board)
        expect((only.item as Sticky).text).toBe('six')
      })

      it('deletes by id and says which ids it actually deleted', async () => {
        await store.addItems(board, 0, [stroke('aaaaaa'), stroke('bbbbbb')], NOW)
        expect((await store.deleteItems(board, 0, ['aaaaaa', 'nonexist'])).sort()).toEqual(['aaaaaa'])
        expect(ids(await store.loadItems(board))).toEqual(['bbbbbb'])
      })

      it('clears one page and says what it removed', async () => {
        await store.addItems(board, 1, [stroke('aaaaaa'), sticky('bbbbbb')], NOW)
        await store.addItems(board, 2, [stroke('cccccc')], NOW)
        expect((await store.clearPage(board, 1)).sort()).toEqual(['aaaaaa', 'bbbbbb'])
        expect(ids(await store.loadItems(board))).toEqual(['cccccc'])
      })

      it('refuses items once the board is full, and has room again after deleting', async () => {
        const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => stroke(`${prefix}${String(i).padStart(5, '0')}`))
        const limited = await makeStore()
        const full = crypto.randomUUID()
        // Fill most of the board in big batches, then hit the limit exactly.
        for (let i = 0; i < LIMITS.maxBoardItems / 200 - 1; i++) {
          expect(await limited.addItems(full, 0, many(`b${String(i).padStart(3, '0')}x`, 200), NOW)).toEqual({ ok: true })
        }
        expect(await limited.addItems(full, 0, many('last0', 200), NOW)).toEqual({ ok: true })
        expect(await limited.addItems(full, 0, [stroke('onemore')], NOW)).toEqual({ ok: false, reason: 'board-full' })
        await limited.deleteItems(full, 0, ['last000000'])
        expect(await limited.addItems(full, 0, [stroke('onemore')], NOW)).toEqual({ ok: true })
      }, 120_000)

      it('refuses items once the board passes its size limit', async () => {
        const big = (id: string) => stroke(id, { pts: Array.from({ length: LIMITS.maxStrokePoints * 2 }, () => 1234.5) })
        const perStroke = JSON.stringify(big('xxxxxxxxxx')).length
        const fits = Math.floor(LIMITS.maxBoardBytes / perStroke)
        const batch = (from: number, n: number) => Array.from({ length: n }, (_, i) => big(`s${String(from + i).padStart(9, '0')}`))
        let added = 0
        while (added + 20 <= fits) {
          expect(await store.addItems(board, 0, batch(added, 20), NOW)).toEqual({ ok: true })
          added += 20
        }
        const result = await store.addItems(board, 0, batch(added, fits - added + 1), NOW)
        expect(result).toEqual({ ok: false, reason: 'board-full' })
      }, 120_000)

      it('saves settings and keeps the rest when changing one', async () => {
        await store.setMeta(board, { title: 'Math class' }, NOW)
        await store.setMeta(board, { pages: 3, background: 'lines' }, NOW)
        expect(await store.getMeta(board)).toEqual({ title: 'Math class', pages: 3, background: 'lines' })
      })

      it('deletes a whole board', async () => {
        await store.addItems(board, 0, [stroke('aaaaaa')], NOW)
        await store.addItems(board, 5, [stroke('bbbbbb')], NOW)
        await store.setMeta(board, { title: 'gone soon' }, NOW)
        await store.deleteBoard(board)
        expect(await store.loadItems(board)).toEqual([])
        expect(await store.getMeta(board)).toEqual({ title: '', pages: 1, background: 'blank' })
      })
    })

    describe('owners and the trash', () => {
      const key = hashCreatorKey('k'.repeat(43))
      const other = hashCreatorKey('o'.repeat(43))
      let owner: string
      beforeEach(() => {
        owner = `user-${crypto.randomUUID()}`
      })

      it('opens a board, and starts one only when its creator’s key comes along', async () => {
        expect(await store.openBoard(board, NOW)).toBe('missing')
        expect(await store.openBoard(board, NOW)).toBe('missing') // asking didn't start it
        expect(await store.claimBoard(board, key, owner, NOW)).toBe(true) // nothing there yet: it starts it
        const started = crypto.randomUUID()
        expect(await store.openBoard(started, NOW, key)).toBe('open')
        expect(await store.openBoard(started, NOW)).toBe('open') // now anyone can
        expect(await store.claimBoard(started, other, owner, NOW)).toBe(false) // wrong key
        expect(await store.claimBoard(started, key, owner, NOW)).toBe(true)
        expect(await store.claimBoard(started, key, owner, NOW)).toBe(true) // again: still theirs
        expect(await store.claimBoard(started, key, `user-${crypto.randomUUID()}`, NOW)).toBe(false) // someone else
      })

      it('never lets a key claim a board someone started without one', async () => {
        await store.addItems(board, 0, [stroke('aaaaaa')], NOW)
        expect(await store.openBoard(board, NOW, key)).toBe('open')
        expect(await store.claimBoard(board, key, owner, NOW)).toBe(false)
        expect(await store.ownedBoards(owner)).toEqual([])
      })

      it('lists the boards an account owns, with their titles', async () => {
        await store.openBoard(board, NOW, key)
        await store.setMeta(board, { title: 'Volcano' }, NOW)
        await store.claimBoard(board, key, owner, NOW)
        const second = crypto.randomUUID()
        await store.claimBoard(second, other, owner, NOW)
        const owned = await eventually(() => store.ownedBoards(owner), r => r.length === 2)
        expect(owned.sort((a, b) => a.title.localeCompare(b.title))).toEqual([{ id: second, title: '' }, { id: board, title: 'Volcano' }])
      })

      it('moves a board to the trash, where nobody can open or change it, and back', async () => {
        await store.openBoard(board, NOW, key)
        await store.claimBoard(board, key, owner, NOW)
        await store.addItems(board, 0, [stroke('aaaaaa')], NOW)
        expect(await store.trashBoard(board, `user-${crypto.randomUUID()}`, NOW)).toBe(false) // not theirs
        expect(await store.trashBoard(board, owner, NOW + HOUR)).toBe(true)
        expect(await store.trashBoard(board, owner, NOW + HOUR)).toBe(false) // already there
        expect(await store.openBoard(board, NOW + HOUR)).toBe('trashed')
        expect(await store.addItems(board, 0, [stroke('bbbbbb')], NOW + HOUR)).toEqual({ ok: false, reason: 'board-deleted' })
        expect(await store.setMeta(board, { title: 'sneaky' }, NOW + HOUR)).toBe(false)
        expect(await store.claimBoard(board, key, owner, NOW + HOUR)).toBe(false)
        expect(await eventually(() => store.ownedBoards(owner), r => r[0]?.trashedAt !== undefined)).toEqual([{ id: board, title: '', trashedAt: NOW + HOUR }])

        expect(await store.restoreBoard(board, owner, NOW + 2 * HOUR)).toBe(true)
        expect(await store.restoreBoard(board, owner, NOW + 2 * HOUR)).toBe(false) // not in the trash
        expect(await store.openBoard(board, NOW + 2 * HOUR)).toBe('open')
        expect(ids(await store.loadItems(board))).toEqual(['aaaaaa'])
        expect(await store.addItems(board, 0, [stroke('bbbbbb')], NOW + 2 * HOUR)).toEqual({ ok: true })
      })

      it('deletes a board for good: nobody owns it, and it can’t be opened or restored', async () => {
        await store.claimBoard(board, key, owner, NOW)
        expect(await store.destroyBoard(board, `user-${crypto.randomUUID()}`, NOW)).toBeNull()
        expect(await store.destroyBoard(board, owner, NOW)).toBe('open')
        expect(await store.openBoard(board, NOW)).toBe('trashed')
        expect(await store.restoreBoard(board, owner, NOW)).toBe(false)
        expect(await store.claimBoard(board, key, owner, NOW)).toBe(false)
        expect(await store.destroyBoard(board, owner, NOW)).toBeNull()
        expect(await eventually(() => store.ownedBoards(owner), r => r.length === 0)).toEqual([])

        const trashed = crypto.randomUUID()
        await store.claimBoard(trashed, key, owner, NOW)
        await store.trashBoard(trashed, owner, NOW)
        expect(await store.destroyBoard(trashed, owner, NOW)).toBe('trashed')
      })
    })
  })
}

/** DynamoDB's indexes catch up a moment after a write (DynamoDB Local's at once). */
async function eventually<T>(read: () => Promise<T>, done: (v: T) => boolean): Promise<T> {
  for (let i = 0; ; i++) {
    const v = await read()
    if (done(v) || i >= 20) return v
    await new Promise(r => setTimeout(r, 100))
  }
}
