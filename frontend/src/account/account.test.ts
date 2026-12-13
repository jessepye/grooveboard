import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyBoard, type UserPrefs } from '@grooveboard/shared'
import { fakeServices, memoryBoards, memoryStorage, testAccount, type FakeServices } from '../test/fakeServices'
import { CognitoError, createCognito, friendlyMessage, readClaims } from './cognito'

const id = (n: number) => `6f1c2a4e-8b3d-4c5e-9f70-${String(n).padStart(12, '0')}`
const T = Date.UTC(2026, 11, 13)
const prefs: UserPrefs = { name: 'Happy Panda', color: '#F25B3A', theme: 'sunny', toolbarSide: 'auto', showCursors: true, snapShapes: false }
const EMAIL = 'kid@example.com'
const PASSWORD = 'long enough'

let services: FakeServices
beforeEach(() => {
  services = fakeServices()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('signed out', () => {
  it('lists, remembers and forgets boards on this device', () => {
    const { account, device, copies } = testAccount(services, memoryBoards([{ id: id(1), title: 'A', openedAt: T }]))
    copies.kept.set(id(1), emptyBoard())
    expect(account.getState().user).toBeNull()
    expect(account.boards.where()).toBe('device')
    account.boards.remember({ id: id(2), title: 'B', openedAt: T + 1 })
    expect(account.boards.list().map(b => b.id)).toEqual([id(2), id(1)])
    account.boards.forget(id(1))
    expect(device.boards.map(b => b.id)).toEqual([id(2)])
    expect(copies.kept.has(id(1))).toBe(false) // nor its copy
    expect(services.calls).toEqual([])
  })
})

describe('signing in', () => {
  it('moves this device’s boards into the account, and takes the account’s list', async () => {
    services.addUser(EMAIL, PASSWORD, { boards: [{ id: id(9), title: 'From my laptop', openedAt: T - 5 }] })
    const { account, device } = testAccount(services, memoryBoards([{ id: id(1), title: 'From this tablet', openedAt: T }]))
    await account.signIn(EMAIL, PASSWORD)

    expect(account.getState()).toEqual({ user: { email: EMAIL }, loaded: true, unsaved: false })
    expect(account.boards.where()).toBe('account')
    expect(account.boards.list().map(b => b.title)).toEqual(['From this tablet', 'From my laptop'])
    expect(device.boards).toEqual([]) // nothing left only on the device
    expect(services.kept(EMAIL)!.boards.map(b => b.title)).toEqual(['From this tablet', 'From my laptop'])
  })

  it('gives a new account this device’s settings', async () => {
    services.addUser(EMAIL, PASSWORD)
    const { account } = testAccount(services)
    account.prefsChanged(prefs)
    await account.signIn(EMAIL, PASSWORD)
    await account.flush()
    expect(services.kept(EMAIL)!.prefs).toEqual(prefs)
  })

  it('brings an account’s settings to this device', async () => {
    const theirs = { ...prefs, name: 'Brave Otter', theme: 'mint' as const }
    services.addUser(EMAIL, PASSWORD, { prefs: theirs })
    const { account } = testAccount(services)
    const adopted = vi.fn()
    account.onPrefs(adopted)
    account.prefsChanged(prefs)
    await account.signIn(EMAIL, PASSWORD)
    expect(adopted).toHaveBeenCalledWith(theirs)
    // Settling on them sends nothing back.
    account.prefsChanged(theirs)
    await account.flush()
    expect(services.calls.filter(c => c.startsWith('PUT'))).toEqual([])
  })

  it('stays signed in across a reload, from what it kept', async () => {
    services.addUser(EMAIL, PASSWORD)
    const storage = memoryStorage()
    const first = testAccount(services, memoryBoards(), { storage }).account
    await first.signIn(EMAIL, PASSWORD)
    const again = testAccount(services, memoryBoards(), { storage }).account
    expect(again.getState().user).toEqual({ email: EMAIL })
  })

  it('refuses a wrong password, in words for people', async () => {
    services.addUser(EMAIL, PASSWORD)
    const { account } = testAccount(services)
    await expect(account.signIn(EMAIL, 'not it at all')).rejects.toThrow('That email and password don’t match')
    expect(account.getState().user).toBeNull()
  })
})

describe('signed in', () => {
  async function signedIn(device = memoryBoards(), now?: () => number) {
    services.addUser(EMAIL, PASSWORD)
    const t = testAccount(services, device, now ? { now } : {})
    await t.account.signIn(EMAIL, PASSWORD)
    return t
  }

  it('saves boards opened and taken off the list to the account, a moment later, together', async () => {
    const { account } = await signedIn()
    vi.useFakeTimers()
    services.calls.length = 0
    account.boards.remember({ id: id(1), title: 'Maths', openedAt: T })
    account.boards.remember({ id: id(2), title: 'Art', openedAt: T + 1 })
    expect(account.boards.list().map(b => b.title)).toEqual(['Art', 'Maths']) // shown at once
    await vi.advanceTimersByTimeAsync(2000)
    expect(services.calls).toEqual(['POST /me/boards'])
    account.boards.forget(id(1))
    await vi.advanceTimersByTimeAsync(2000)
    expect(services.kept(EMAIL)!.boards.map(b => b.title)).toEqual(['Art'])
  })

  it('shows another device’s boards when it asks the account again', async () => {
    const { account } = await signedIn()
    const other = testAccount(services).account
    await other.signIn(EMAIL, PASSWORD)
    other.boards.remember({ id: id(5), title: 'Opened on the phone', openedAt: T })
    await other.flush()
    await account.sync({ force: true })
    expect(account.boards.list().map(b => b.title)).toEqual(['Opened on the phone'])
  })

  it('keeps changes made offline, says so, and saves them when back online', async () => {
    const { account } = await signedIn()
    services.online = false
    account.boards.remember({ id: id(1), title: 'Offline', openedAt: T })
    await account.flush()
    expect(account.getState().unsaved).toBe(true)
    expect(account.boards.list().map(b => b.title)).toEqual(['Offline'])

    services.online = true
    await account.sync({ force: true })
    expect(account.getState().unsaved).toBe(false)
    expect(services.kept(EMAIL)!.boards.map(b => b.title)).toEqual(['Offline'])
  })

  it('gets new tokens when they run out, and signs out if Cognito refuses', async () => {
    let now = T
    const { account } = await signedIn(memoryBoards(), () => now)
    now += 2 * 3600_000 // the access token has expired
    services.calls.length = 0
    await account.sync({ force: true })
    expect(services.calls).toEqual(['cognito InitiateAuth', 'GET /me'])
    expect(account.getState().user).not.toBeNull()

    services.users.clear() // the account was deleted on another device
    now += 2 * 3600_000
    await account.sync({ force: true })
    expect(account.getState().user).toBeNull()
  })

  it('signs out: saves what waits, ends the refresh token and leaves nothing on the device', async () => {
    const device = memoryBoards()
    const { account, storage, copies } = await signedIn(device)
    account.boards.remember({ id: id(1), title: 'Last one', openedAt: T })
    copies.kept.set(id(1), emptyBoard())
    await account.signOut()
    expect(services.kept(EMAIL)!.boards.map(b => b.title)).toEqual(['Last one'])
    expect(services.calls).toContain('cognito RevokeToken')
    expect(account.getState().user).toBeNull()
    expect(account.boards.list()).toEqual([])
    expect(storage.length).toBe(0)
    expect(copies.kept.size).toBe(0) // no copies of boards either
  })

  it('deletes the account and what it keeps', async () => {
    const { account } = await signedIn()
    account.boards.remember({ id: id(1), title: 'Mine', openedAt: T })
    await account.flush()
    await account.deleteAccount()
    expect(services.accounts.size).toBe(0)
    expect(services.users.size).toBe(0)
    expect(account.getState().user).toBeNull()
  })

  it('can’t delete the account offline, and stays signed in', async () => {
    const { account } = await signedIn()
    services.online = false
    await expect(account.deleteAccount()).rejects.toThrow()
    expect(account.getState().user).not.toBeNull()
  })
})

describe('boards you made, and the trash', () => {
  it('claims the boards started on this browser when someone signs in, and drops the keys', async () => {
    const sub = services.addUser(EMAIL, PASSWORD)
    const { account, keys } = testAccount(services)
    const mine = keys.make(id(1))
    services.startBoard(id(1), mine, 'Started signed out')
    keys.make(id(2)) // started, but nobody drew on it yet
    keys.make(id(3))
    services.startBoard(id(3), 'someone-elses-key-0000000000000000000000000', 'Not mine')
    await account.signIn(EMAIL, PASSWORD)
    expect(services.boards.get(id(1))!.owner).toBe(sub)
    expect(services.boards.get(id(2))!.owner).toBe(sub) // claimed before its first hello
    expect(services.boards.get(id(3))!.owner).toBeUndefined()
    expect(keys.waiting()).toEqual([])
    account.boards.remember({ id: id(1), title: 'Started signed out', openedAt: T })
    account.boards.remember({ id: id(3), title: 'Not mine', openedAt: T })
    expect(account.boards.list().map(b => [b.id, b.owned ?? false])).toEqual([[id(1), true], [id(3), false]])
  })

  it('claims a board started while signed in a moment later, and keeps trying when offline', async () => {
    services.addUser(EMAIL, PASSWORD)
    const { account, keys } = testAccount(services)
    await account.signIn(EMAIL, PASSWORD)
    vi.useFakeTimers()
    services.online = false
    const key = account.startBoard(id(1))
    expect(account.creatorKey(id(1))).toBe(key)
    await vi.advanceTimersByTimeAsync(2000)
    expect(keys.waiting()).toHaveLength(1) // not sent yet
    services.online = true
    await account.sync({ force: true })
    expect(keys.waiting()).toEqual([])
    expect(account.creatorKey(id(1))).toBeUndefined()
    expect(services.boards.get(id(1))!.owner).toBeDefined()
  })

  it('moves a board to the trash and back, and deletes it for good', async () => {
    services.addUser(EMAIL, PASSWORD)
    const { account, copies } = testAccount(services)
    await account.signIn(EMAIL, PASSWORD)
    account.startBoard(id(1))
    account.boards.remember({ id: id(1), title: 'Volcanoes', openedAt: T })
    await account.flush()
    copies.kept.set(id(1), emptyBoard())

    await account.boards.deleteBoard(id(1))
    expect(account.boards.list()).toEqual([])
    expect(account.boards.trash()).toMatchObject([{ id: id(1), title: 'Volcanoes' }])
    expect(services.boards.get(id(1))!.trashedAt).toBeDefined()
    expect(copies.kept.has(id(1))).toBe(false) // nobody can open it now

    await account.boards.restoreBoard(id(1))
    expect(account.boards.list()).toMatchObject([{ id: id(1), title: 'Volcanoes', owned: true }])
    expect(account.boards.trash()).toEqual([])

    await account.boards.deleteBoard(id(1))
    copies.kept.set(id(1), emptyBoard()) // say another tab had it open
    await account.boards.deleteForever(id(1))
    expect(copies.kept.has(id(1))).toBe(false)
    expect(account.boards.trash()).toEqual([])
    expect(account.boards.list()).toEqual([])
    await account.flush()
    expect(services.boards.get(id(1))!.gone).toBe(true)
    expect(services.kept(EMAIL)!.boards).toEqual([])
  })

  it('reads the trash another device filled', async () => {
    services.addUser(EMAIL, PASSWORD)
    const { account } = testAccount(services)
    await account.signIn(EMAIL, PASSWORD)
    account.startBoard(id(1))
    account.boards.remember({ id: id(1), title: 'Shared', openedAt: T })
    await account.flush()
    const other = testAccount(services).account
    await other.signIn(EMAIL, PASSWORD)
    await other.boards.deleteBoard(id(1))
    account.boards.refresh()
    await vi.waitFor(() => expect(account.boards.trash().map(b => b.id)).toEqual([id(1)]))
    expect(account.boards.list()).toEqual([])
  })

  it('can’t delete a board it didn’t make, or any board when signed out', async () => {
    const signedOut = testAccount(services).account
    await expect(signedOut.boards.deleteBoard(id(1))).rejects.toThrow()
    services.addUser(EMAIL, PASSWORD)
    const { account } = testAccount(services)
    await account.signIn(EMAIL, PASSWORD)
    services.startBoard(id(2), undefined, 'Someone else’s')
    account.boards.remember({ id: id(2), title: 'Someone else’s', openedAt: T })
    await expect(account.boards.deleteBoard(id(2))).rejects.toMatchObject({ status: 404 })
    expect(account.boards.list().map(b => b.id)).toEqual([id(2)])
  })
})

describe('the Cognito client', () => {
  it('calls Cognito’s JSON API with the client id, and gives errors in plain words', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ __type: 'com.amazonaws#CodeMismatchException', message: 'Invalid code' }), { status: 400 }))
    const cognito = createCognito({ url: 'https://c/', clientId: 'abc', fetch })
    const err = await cognito.confirmSignUp(' Kid@Example.com ', ' 123456 ').catch(e => e)
    expect(err).toBeInstanceOf(CognitoError)
    expect(err).toMatchObject({ code: 'CodeMismatchException', message: 'That code isn’t right. Check the email and try again.' })
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://c/')
    expect(new Headers(init.headers).get('x-amz-target')).toBe('AWSCognitoIdentityProviderService.ConfirmSignUp')
    expect(JSON.parse(String(init.body))).toEqual({ ClientId: 'abc', Username: 'kid@example.com', ConfirmationCode: '123456' })
  })

  it('says when GrooveBoard can’t be reached', async () => {
    const cognito = createCognito({ url: 'https://c/', clientId: 'abc', fetch: async () => { throw new TypeError('Failed to fetch') } })
    await expect(cognito.signIn('a@b.co', 'password1')).rejects.toMatchObject({ code: 'network' })
  })

  it('words the errors people will meet', () => {
    expect(friendlyMessage('UsernameExistsException')).toMatch(/already an account/)
    expect(friendlyMessage('NotAuthorizedException', 'Password attempts exceeded')).toMatch(/Too many tries/)
    expect(friendlyMessage('LimitExceededException')).toMatch(/Too many tries/)
    expect(friendlyMessage('LimitExceededException', 'Exceeded daily email limit for the operation or the account.')).toMatch(/emails today/)
    expect(friendlyMessage('Mystery')).toMatch(/Something went wrong/)
  })

  it('reads a token’s claims (for showing who is signed in)', () => {
    const utf8 = String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ email: 'zoë@example.com', sub: 's' })))
    const token = `x.${btoa(utf8).replace(/=+$/, '')}.y`
    expect(readClaims(token)).toEqual({ email: 'zoë@example.com', sub: 's' })
    expect(readClaims('nonsense')).toEqual({})
  })
})
