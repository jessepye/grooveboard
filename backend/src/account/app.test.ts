import { describe, expect, it, vi } from 'vitest'
import type { UserPrefs } from '@grooveboard/shared'
import { MemoryAccounts } from '../store/accounts'
import { createAccounts } from './app'

const NOW = Date.UTC(2026, 11, 13)
const USER = '11111111-2222-4333-8444-555555555555'
const BOARD = '00000000-0000-4000-8000-000000000001'
const prefs: UserPrefs = { name: 'Happy Panda', color: '#F25B3A', theme: 'ocean', toolbarSide: 'auto', showCursors: true, snapShapes: false }

function setup() {
  const store = new MemoryAccounts()
  const identity = { deleteUser: vi.fn(async () => {}) }
  const log = vi.fn()
  const api = createAccounts({ store, identity, now: () => NOW, log })
  const call = (method: string, path: string, body?: unknown, user: string | null = USER) =>
    api.handle({ method, path, user, body: body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body) })
  return { store, identity, log, call }
}

describe('the accounts API', () => {
  it('gives a new account no settings and no boards', async () => {
    const { call } = setup()
    expect(await call('GET', '/me')).toEqual({ status: 200, body: { prefs: null, boards: [] } })
  })

  it('refuses requests without an account', async () => {
    const { call } = setup()
    expect((await call('GET', '/me', undefined, null)).status).toBe(401)
  })

  it('saves settings and gives them back', async () => {
    const { call } = setup()
    expect(await call('PUT', '/me/prefs', { prefs })).toEqual({ status: 204 })
    expect((await call('GET', '/me')).body).toEqual({ prefs, boards: [] })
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
    expect((await call('GET', '/me')).body).toEqual({ prefs: null, boards: [{ id: BOARD, title: 'Maths', openedAt: NOW }] })
    expect(await call('DELETE', `/me/boards/${BOARD}`)).toEqual({ status: 204 })
    expect((await call('GET', '/me')).body).toEqual({ prefs: null, boards: [] })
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
