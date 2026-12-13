import { describe, expect, it, vi } from 'vitest'
import type { UserPrefs } from '@grooveboard/shared'
import { MemoryAccounts } from '../store/accounts'
import { MemoryStore } from '../store/memory'
import { hashCreatorKey } from '../store/types'
import { createAccounts } from './app'

const NOW = Date.UTC(2026, 11, 13)
const USER = '11111111-2222-4333-8444-555555555555'
const BOARD = '00000000-0000-4000-8000-000000000001'
const BOARD2 = '00000000-0000-4000-8000-000000000002'
const OTHER_USER = '99999999-2222-4333-8444-555555555555'
const KEY = 'k'.repeat(43)
const DAY = 24 * 3600_000
const prefs: UserPrefs = { name: 'Happy Panda', color: '#F25B3A', theme: 'ocean', toolbarSide: 'auto', showCursors: true, snapShapes: false }

function setup() {
  const store = new MemoryAccounts()
  const boards = new MemoryStore()
  const identity = { deleteUser: vi.fn(async () => {}) }
  const endBoard = vi.fn(async (_board: string) => {})
  const log = vi.fn()
  const clock = { now: NOW }
  const api = createAccounts({ store, boards, endBoard, identity, now: () => clock.now, log })
  const call = (method: string, path: string, body?: unknown, user: string | null = USER) =>
    api.handle({ method, path, user, body: body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body) })
  return { store, boards, endBoard, identity, log, clock, call }
}
const empty = { prefs: null, boards: [], owned: [], trash: [] }

describe('the accounts API', () => {
  it('gives a new account no settings and no boards', async () => {
    const { call } = setup()
    expect(await call('GET', '/me')).toEqual({ status: 200, body: empty })
  })

  it('refuses requests without an account', async () => {
    const { call } = setup()
    expect((await call('GET', '/me', undefined, null)).status).toBe(401)
  })

  it('saves settings and gives them back', async () => {
    const { call } = setup()
    expect(await call('PUT', '/me/prefs', { prefs })).toEqual({ status: 204 })
    expect((await call('GET', '/me')).body).toEqual({ ...empty, prefs })
  })

  it('refuses settings that don’t pass the shared checks', async () => {
    const { call } = setup()
    const res = await call('PUT', '/me/prefs', { prefs: { ...prefs, name: 'Anything I Like' } })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ error: 'invalid' })
    expect((await call('PUT', '/me/prefs', 'not json')).status).toBe(400)
    expect((await call('PUT', '/me/prefs', 'x'.repeat(70_000))).status).toBe(400)
  })

  it('adds boards to the list and takes them off', async () => {
    const { call } = setup()
    expect(await call('POST', '/me/boards', { boards: [{ id: BOARD, title: 'Maths', openedAt: NOW }] })).toEqual({ status: 204 })
    expect((await call('GET', '/me')).body).toEqual({ ...empty, boards: [{ id: BOARD, title: 'Maths', openedAt: NOW }] })
    expect(await call('DELETE', `/me/boards/${BOARD}`)).toEqual({ status: 204 })
    expect((await call('GET', '/me')).body).toEqual(empty)
  })

  it('refuses boards that don’t pass, and paths that aren’t board ids', async () => {
    const { call } = setup()
    expect((await call('POST', '/me/boards', { boards: [{ id: 'nope', title: '', openedAt: NOW }] })).status).toBe(400)
    expect((await call('DELETE', '/me/boards/nope')).status).toBe(400)
  })

  it('deletes the account: what it kept, then the sign-in itself', async () => {
    const { call, store, identity } = setup()
    await call('PUT', '/me/prefs', { prefs })
    await call('POST', '/me/boards', { boards: [{ id: BOARD, title: 'Maths', openedAt: NOW }] })
    expect(await call('DELETE', '/me')).toEqual({ status: 204 })
    expect(await store.get(USER)).toEqual({ prefs: null, boards: [] })
    expect(identity.deleteUser).toHaveBeenCalledWith(USER)
  })

  it('claims boards started on this browser, with their creator keys, and no others', async () => {
    const { call, boards } = setup()
    await boards.openBoard(BOARD, NOW, hashCreatorKey(KEY))
    await boards.addItems(BOARD2, 0, [], NOW) // someone else's board, started without a key
    const res = await call('POST', '/me/claims', { claims: [{ board: BOARD, key: KEY }, { board: BOARD2, key: KEY }] })
    expect(res).toEqual({ status: 200, body: { owned: [BOARD] } })
    expect((await call('GET', '/me')).body).toMatchObject({ owned: [BOARD] })
    // The same key can't hand the board to another account.
    expect((await call('POST', '/me/claims', { claims: [{ board: BOARD, key: KEY }] }, OTHER_USER)).body).toEqual({ owned: [] })
    expect((await call('POST', '/me/claims', { claims: [{ board: BOARD, key: 'guess' }] })).status).toBe(400)
  })

  it('moves a board you made to the trash, ends everyone’s connection to it, and restores it', async () => {
    const { call, boards, endBoard, clock } = setup()
    await call('POST', '/me/claims', { claims: [{ board: BOARD, key: KEY }] })
    await boards.setMeta(BOARD, { title: 'Volcano' }, NOW)
    clock.now = NOW + 1000
    expect(await call('POST', `/me/boards/${BOARD}/trash`)).toEqual({ status: 204 })
    expect(endBoard).toHaveBeenCalledWith(BOARD)
    expect(await boards.openBoard(BOARD, clock.now)).toBe('trashed')
    expect((await call('GET', '/me')).body).toMatchObject({ owned: [], trash: [{ id: BOARD, title: 'Volcano', trashedAt: NOW + 1000 }] })
    expect((await call('POST', `/me/boards/${BOARD}/trash`)).status).toBe(404) // already there

    expect(await call('POST', `/me/boards/${BOARD}/restore`)).toEqual({ status: 204 })
    expect((await call('GET', '/me')).body).toMatchObject({ owned: [BOARD], trash: [] })
    expect(await boards.openBoard(BOARD, clock.now)).toBe('open')
  })

  it('won’t delete or restore a board that isn’t yours', async () => {
    const { call, endBoard } = setup()
    await call('POST', '/me/claims', { claims: [{ board: BOARD, key: KEY }] })
    expect((await call('POST', `/me/boards/${BOARD}/trash`, undefined, OTHER_USER)).status).toBe(404)
    expect((await call('POST', `/me/boards/${BOARD2}/trash`)).status).toBe(404)
    expect((await call('POST', `/me/boards/${BOARD}/restore`, undefined, OTHER_USER)).status).toBe(404)
    expect((await call('DELETE', `/me/trash/${BOARD}`, undefined, OTHER_USER)).status).toBe(404)
    expect(endBoard).not.toHaveBeenCalled()
  })

  it('deletes a board in the trash for good, and stops listing it', async () => {
    const { call, boards, endBoard } = setup()
    await call('POST', '/me/claims', { claims: [{ board: BOARD, key: KEY }] })
    await call('POST', `/me/boards/${BOARD}/trash`)
    endBoard.mockClear()
    expect(await call('DELETE', `/me/trash/${BOARD}`)).toEqual({ status: 204 })
    expect(endBoard).not.toHaveBeenCalled() // nobody could be on it
    expect((await call('GET', '/me')).body).toMatchObject({ owned: [], trash: [] })
    expect((await call('POST', `/me/boards/${BOARD}/restore`)).status).toBe(404)
    expect(await boards.openBoard(BOARD, NOW)).toBe('trashed')
  })

  it('stops listing boards that have been in the trash their full time', async () => {
    const { call, clock } = setup()
    await call('POST', '/me/claims', { claims: [{ board: BOARD, key: KEY }] })
    await call('POST', `/me/boards/${BOARD}/trash`)
    clock.now = NOW + 30 * DAY + 1
    expect((await call('GET', '/me')).body).toMatchObject({ trash: [] })
  })

  it('deletes every board the account made when the account is deleted, and nobody else’s', async () => {
    const { call, boards, endBoard } = setup()
    await call('POST', '/me/claims', { claims: [{ board: BOARD, key: KEY }, { board: BOARD2, key: KEY }] })
    await call('POST', `/me/boards/${BOARD2}/trash`)
    const theirs = '00000000-0000-4000-8000-000000000003'
    await call('POST', '/me/claims', { claims: [{ board: theirs, key: KEY }] }, OTHER_USER)
    endBoard.mockClear()
    expect(await call('DELETE', '/me')).toEqual({ status: 204 })
    expect(await boards.openBoard(BOARD, NOW)).toBe('trashed')
    expect(await boards.openBoard(BOARD2, NOW)).toBe('trashed')
    expect(await boards.openBoard(theirs, NOW)).toBe('open')
    expect(endBoard.mock.calls).toEqual([[BOARD]]) // only the open one had people to send away
    expect(await boards.ownedBoards(USER)).toEqual([])
  })

  it('keeps the board deleted even if ending the connections fails', async () => {
    const { call, boards, endBoard } = setup()
    endBoard.mockRejectedValueOnce(new Error('API Gateway said no'))
    await call('POST', '/me/claims', { claims: [{ board: BOARD, key: KEY }] })
    expect(await call('POST', `/me/boards/${BOARD}/trash`)).toEqual({ status: 204 })
    expect(await boards.openBoard(BOARD, NOW)).toBe('trashed')
  })

  it('answers 404 and 405 for unknown paths and methods, and logs refusals without ids', async () => {
    const { call, log } = setup()
    expect((await call('GET', '/boards')).status).toBe(404)
    expect((await call('POST', '/me')).status).toBe(405)
    expect((await call('GET', `/me/boards/${BOARD}`)).status).toBe(405)
    expect(JSON.stringify(log.mock.calls)).not.toContain(BOARD)
  })

  it('accepts a trailing slash', async () => {
    const { call } = setup()
    expect((await call('GET', '/me/')).status).toBe(200)
  })
})
