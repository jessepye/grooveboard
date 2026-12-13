// Cognito and the accounts API in memory, behind a fake fetch, for tests of the account
// code and screens. Behaves like the dev server's stand-ins (backend/src/local/) in the
// ways the browser can tell: the same calls, answers and error names.

import { mergeBoards, newCreatorKey, type AccountData, type Claim, type SavedBoard, type TrashedBoard, type UserPrefs } from '@grooveboard/shared'
import { Account } from '../account/account'
import { createCognito, readClaims } from '../account/cognito'
import type { CreatorKeys } from '../lib/creatorKeys'
import type { BoardList, RecentBoard } from '../lib/prefs'

export const COGNITO_URL = 'https://cognito.test/'
export const API_URL = 'https://api.test'
/** Cognito's sign-in addresses, for "Continue with Google". */
export const AUTH_URL = 'https://auth.test'
export const SITE = 'https://grooveboard.test'

const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const jwt = (claims: object) => `${b64({ alg: 'none' })}.${b64(claims)}.sig`

interface User { sub: string; password: string; confirmed: boolean; code?: string; google?: string }
/** An account made with Google, by Google's id. */
interface GoogleUser { sub: string; email: string }
interface Grant { sub: string; email: string; username?: string; challenge: string }
/** A board as the service knows it: who started it (the key), who owns it, the trash. */
interface Board { key?: string; owner?: string; title: string; trashedAt?: number; gone?: boolean }

export function fakeServices({ now = () => Date.now() }: { now?: () => number } = {}) {
  const users = new Map<string, User>()
  const accounts = new Map<string, { prefs: UserPrefs | null; boards: SavedBoard[] }>()
  const codes = new Map<string, string>()
  const revoked = new Set<string>()
  const boards = new Map<string, Board>()
  const googleUsers = new Map<string, GoogleUser>()
  const grants = new Map<string, Grant>()
  const calls: string[] = []
  let online = true
  let n = 0

  const reply = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fail = (type: string, message = type) => reply(400, { __type: type, message })

  function tokens(email: string, sub: string, withRefresh = true, username = sub) {
    const exp = Math.floor(now() / 1000) + 3600
    return {
      AccessToken: jwt({ sub, token_use: 'access', exp, username }),
      IdToken: jwt({ sub, email, token_use: 'id', exp, 'cognito:username': username }),
      ...(withRefresh ? { RefreshToken: jwt({ sub, email, token_use: 'refresh', n: n++, username }) } : {}),
      ExpiresIn: 3600,
    }
  }

  const exists = (sub: unknown) => [...users.values(), ...googleUsers.values()].some(u => u.sub === sub)

  function cognito(op: string, b: Record<string, unknown>): Response {
    const email = String(b.Username ?? '').toLowerCase()
    const user = users.get(email)
    const sendCode = (u: User) => {
      u.code = String(100000 + users.size * 7 + n++)
      codes.set(email, u.code)
    }
    const delivery = { CodeDeliveryDetails: { Destination: `${email[0]}***@t***` } }
    switch (op) {
      case 'SignUp': {
        if (user) return fail('UsernameExistsException')
        if ([...googleUsers.values()].some(g => g.email === email)) {
          return fail('UserLambdaValidationException', 'PreSignUp failed with error GOOGLE_ACCOUNT.')
        }
        if (String(b.Password).length < 8) return fail('InvalidPasswordException')
        const u: User = { sub: crypto.randomUUID(), password: String(b.Password), confirmed: false }
        users.set(email, u)
        sendCode(u)
        return reply(200, { UserConfirmed: false, UserSub: u.sub, ...delivery })
      }
      case 'ResendConfirmationCode':
        if (user) sendCode(user)
        return reply(200, delivery)
      case 'ConfirmSignUp':
        if (!user || user.code !== b.ConfirmationCode) return fail('CodeMismatchException')
        user.confirmed = true
        user.code = undefined
        return reply(200, {})
      case 'InitiateAuth': {
        const p = b.AuthParameters as Record<string, string>
        if (b.AuthFlow === 'REFRESH_TOKEN_AUTH') {
          const c = readClaims(p.REFRESH_TOKEN)
          if (revoked.has(p.REFRESH_TOKEN) || !exists(c.sub)) return fail('NotAuthorizedException', 'Invalid Refresh Token')
          return reply(200, { AuthenticationResult: tokens(String(c.email), String(c.sub), false, String(c.username ?? c.sub)) })
        }
        const u = users.get(p.USERNAME.toLowerCase())
        if (!u || u.password !== p.PASSWORD) return fail('NotAuthorizedException', 'Incorrect username or password.')
        if (!u.confirmed) return fail('UserNotConfirmedException')
        return reply(200, { AuthenticationResult: tokens(p.USERNAME.toLowerCase(), u.sub) })
      }
      case 'ForgotPassword':
        if (user) sendCode(user)
        return reply(200, delivery)
      case 'ConfirmForgotPassword':
        if (!user || user.code !== b.ConfirmationCode) return fail('CodeMismatchException')
        user.password = String(b.Password)
        return reply(200, {})
      case 'RevokeToken':
        revoked.add(String(b.Token))
        return reply(200, {})
      default:
        return fail('InvalidAction')
    }
  }

  function api(method: string, path: string, auth: string | null, body: unknown): Response {
    const c = auth ? readClaims(auth.replace(/^Bearer /, '')) : {}
    if (c.token_use !== 'access' || typeof c.exp !== 'number' || c.exp * 1000 < now()) return reply(401, { message: 'Unauthorized' })
    const sub = String(c.sub)
    const a = accounts.get(sub) ?? { prefs: null, boards: [] }
    accounts.set(sub, a)
    const mine = [...boards.entries()].filter(([, b]) => b.owner === sub)
    if (method === 'GET' && path === '/me') {
      return reply(200, {
        prefs: a.prefs, boards: a.boards,
        owned: mine.filter(([, b]) => b.trashedAt === undefined).map(([id]) => id),
        trash: mine.filter(([, b]) => b.trashedAt !== undefined)
          .map(([id, b]): TrashedBoard => ({ id, title: b.title, trashedAt: b.trashedAt! }))
          .sort((x, y) => y.trashedAt - x.trashedAt),
      } satisfies AccountData)
    }
    if (method === 'POST' && path === '/me/claims') {
      const owned = (body as { claims: Claim[] }).claims.filter(({ board, key }) => {
        const b = boards.get(board)
        if (b && (b.gone || b.trashedAt !== undefined || b.key !== key || (b.owner && b.owner !== sub))) return false
        boards.set(board, { title: '', ...b, key, owner: sub })
        return true
      }).map(c => c.board)
      return reply(200, { owned })
    }
    const action = /^\/me\/boards\/([^/]+)\/(trash|restore)$/.exec(path)
    if (method === 'POST' && action) {
      const b = boards.get(action[1])
      if (!b || b.owner !== sub || (action[2] === 'trash') !== (b.trashedAt === undefined)) return reply(404)
      if (action[2] === 'trash') b.trashedAt = now()
      else delete b.trashedAt
      return reply(204)
    }
    if (method === 'DELETE' && path.startsWith('/me/trash/')) {
      const b = boards.get(path.slice('/me/trash/'.length))
      if (!b || b.owner !== sub) return reply(404)
      Object.assign(b, { gone: true, owner: undefined, trashedAt: b.trashedAt ?? now() })
      return reply(204)
    }
    if (method === 'PUT' && path === '/me/prefs') {
      a.prefs = (body as { prefs: UserPrefs }).prefs
      return reply(204)
    }
    if (method === 'POST' && path === '/me/boards') {
      a.boards = mergeBoards(a.boards, (body as { boards: SavedBoard[] }).boards)
      return reply(204)
    }
    if (method === 'DELETE' && path.startsWith('/me/boards/')) {
      a.boards = a.boards.filter(x => x.id !== path.slice('/me/boards/'.length))
      return reply(204)
    }
    if (method === 'DELETE' && path === '/me') {
      for (const [, b] of mine) Object.assign(b, { gone: true, owner: undefined, trashedAt: b.trashedAt ?? now() })
      accounts.delete(sub)
      for (const [email, u] of users) if (u.sub === sub) users.delete(email)
      for (const [id, u] of googleUsers) if (u.sub === sub) googleUsers.delete(id)
      return reply(204)
    }
    return reply(404)
  }

  /** Cognito's /oauth2/token: a code from `google` for tokens, checking the PKCE verifier. */
  async function oauthToken(form: URLSearchParams): Promise<Response> {
    const grant = grants.get(form.get('code') ?? '')
    grants.delete(form.get('code') ?? '')
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(form.get('code_verifier') ?? '')))
    const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    if (!grant || grant.challenge !== challenge || form.get('redirect_uri') !== `${SITE}/signed-in`) return reply(400, { error: 'invalid_grant' })
    const t = tokens(grant.email, grant.sub, true, grant.username)
    return reply(200, { access_token: t.AccessToken, id_token: t.IdToken, refresh_token: t.RefreshToken, expires_in: 3600, token_type: 'Bearer' })
  }

  /** Google and Cognito between them: the browser went to `authorizeUrl` and signed in to
   * Google as `email` (null: cancelled at Google). Returns the query it comes back to
   * /signed-in with. Like the pre sign-up check, a first Google sign-in with the email of
   * an email account links to it, and comes back with LINKED. */
  function google(authorizeUrl: string, email: string | null): string {
    const q = new URL(authorizeUrl).searchParams
    const back = (p: Record<string, string>) => `?${new URLSearchParams({ ...p, state: q.get('state') ?? '' })}`
    if (email === null) return back({ error: 'access_denied', error_description: 'User cancelled' })
    const id = `g${[...email].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)}`
    const native = users.get(email)
    let grant: Grant
    if (native?.google === id) grant = { sub: native.sub, email, challenge: '' }
    else if (googleUsers.has(id)) grant = { sub: googleUsers.get(id)!.sub, email, username: `google_${id}`, challenge: '' }
    else if (native?.confirmed) {
      native.google = id
      return back({ error: 'invalid_request', error_description: 'PreSignUp failed with error LINKED. ' })
    } else {
      googleUsers.set(id, { sub: crypto.randomUUID(), email })
      grant = { sub: googleUsers.get(id)!.sub, email, username: `google_${id}`, challenge: '' }
    }
    const code = `code-${n++}`
    grants.set(code, { ...grant, challenge: q.get('code_challenge') ?? '' })
    return back({ code })
  }

  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (!online) throw new TypeError('Failed to fetch')
    const url = String(input)
    if (url === `${AUTH_URL}/oauth2/token`) {
      calls.push('oauth2 token')
      return oauthToken(new URLSearchParams(String(init.body)))
    }
    const headers = new Headers(init.headers)
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    if (url === COGNITO_URL) {
      const op = String(headers.get('x-amz-target')).split('.').pop()!
      calls.push(`cognito ${op}`)
      return cognito(op, body)
    }
    const path = url.slice(API_URL.length)
    calls.push(`${init.method ?? 'GET'} ${path}`)
    return api(init.method ?? 'GET', path, headers.get('authorization'), body)
  }) as typeof globalThis.fetch

  /** An account that can sign in at once (confirmed), with what its account keeps. */
  function addUser(email: string, password: string, keeps: Partial<AccountData> = {}) {
    const sub = crypto.randomUUID()
    users.set(email, { sub, password, confirmed: true })
    accounts.set(sub, { prefs: keeps.prefs ?? null, boards: keeps.boards ?? [] })
    return sub
  }

  /** A board started by a browser with this creator key (its first hello). */
  function startBoard(id: string, key?: string, title = '') {
    if (!boards.has(id)) boards.set(id, { key, title })
  }

  return {
    fetch, users, accounts, codes, calls, addUser, boards, startBoard, google, googleUsers,
    get online() { return online },
    set online(v: boolean) { online = v },
    /** What the account with this email keeps. */
    kept: (email: string) => accounts.get(users.get(email)?.sub ?? ''),
  }
}

export type FakeServices = ReturnType<typeof fakeServices>

/** A boards list in memory, standing in for this device's. */
export function memoryBoards(boards: RecentBoard[] = []): BoardList & { boards: RecentBoard[]; clear(): void } {
  const listeners = new Set<() => void>()
  const changed = () => listeners.forEach(l => l())
  return {
    boards,
    list() { return this.boards },
    remember(b) { this.boards = mergeBoards(this.boards, [b]); changed() },
    forget(id) { this.boards = this.boards.filter(b => b.id !== id); changed() },
    clear() { this.boards = []; changed() },
    subscribe(cb) { listeners.add(cb); return () => { listeners.delete(cb) } },
    where: () => 'device',
    trash: () => NO_TRASH,
    deleteBoard: () => Promise.reject(new Error('signed out')),
    restoreBoard: () => Promise.reject(new Error('signed out')),
    deleteForever: () => Promise.reject(new Error('signed out')),
    refresh: () => {},
  }
}
const NO_TRASH: TrashedBoard[] = []

/** Creator keys in memory, standing in for this browser's. */
export function memoryKeys(): CreatorKeys & { made: Map<string, string> } {
  const made = new Map<string, string>()
  return {
    made,
    make(board) {
      const key = newCreatorKey()
      made.set(board, key)
      return key
    },
    get: board => made.get(board),
    waiting: () => [...made].map(([board, key]) => ({ board, key })),
    drop(ids) { for (const id of ids) made.delete(id) },
  }
}

/** An Account on the fake services, with its own storage and device list. */
export function testAccount(
  services: FakeServices,
  device = memoryBoards(),
  { now = () => Date.now(), storage = memoryStorage(), keys = memoryKeys(), session = memoryStorage(), google = true } = {},
) {
  /** Where the account sent the browser (Google, Cognito's sign-out). */
  const navigated: string[] = []
  const account = new Account({
    keys,
    session,
    origin: SITE,
    navigate: url => void navigated.push(url),
    cognito: createCognito({ url: COGNITO_URL, clientId: 'test', domain: google ? AUTH_URL : null, fetch: services.fetch, now }),
    apiUrl: API_URL,
    fetch: services.fetch,
    storage,
    device,
    clearDevice: () => device.clear(),
    now,
  })
  return { account, device, storage, keys, navigated }
}

export function memoryStorage(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size },
    clear: () => m.clear(),
    getItem: k => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: k => void m.delete(k),
    key: i => [...m.keys()][i] ?? null,
  }
}
