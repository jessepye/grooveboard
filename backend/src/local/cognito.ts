// A stand-in for Amazon Cognito, for `npm run dev` and tests: the browser signs up, signs
// in and resets passwords against it exactly as against Cognito (the same JSON API,
// the same error names), so the app's sign-in code is the same code locally and live.
//
// Accounts are kept in memory (a restart forgets them, like boards in memory). Instead
// of emailing codes, it prints them in the dev server's output:
//   [accounts] Code for someone@example.com: 123456
// Its tokens are signed with a fixed local key, so you stay signed in across restarts of
// the dev server. Nothing in AWS ever accepts them.
//
// "Continue with Google" works too, with a pretend Google: Cognito's sign-in addresses
// (/oauth2/authorize, /oauth2/token, /logout) are under /cognito/, and instead of Google
// a page asks which email to sign in as. New sign-ins go through the same pre sign-up
// check as in AWS (signup/app.ts), so a Google sign-in with an email that has an account
// is linked to it, and the first try comes back with LINKED, as it does live.

import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { checkSignUp, SignUpRefused, type Directory } from '../signup/app'

const KEY = 'grooveboard-local-only'
const HOUR_S = 3600
const MIN_PASSWORD = 8 // as the user pool's policy (infra/template.yaml)

interface User {
  sub: string
  email: string
  password: string
  confirmed: boolean
  code?: string
  /** Google's id for the Google account linked to this one. */
  google?: string
}

/** An account made by signing in with Google: no password. */
interface GoogleUser {
  sub: string
  email: string
  id: string
  createdAt: number
}

/** Who a token is for. */
interface Who {
  sub: string
  email: string
  /** Cognito's username, when it isn't the sub: "google_<id>". */
  username?: string
  /** Signed in with Google: Google's id, and when the Google sign-in was first used. */
  google?: { id: string; since: number }
}

export interface CognitoReply {
  status: number
  body: Record<string, unknown>
}

/** An answer to one of the sign-in addresses (a page, a redirect, or JSON). */
export interface WebReply {
  status: number
  headers: Record<string, string>
  body?: string
}

/** A code from /oauth2/authorize, waiting to be traded at /oauth2/token. */
interface Grant {
  who: Who
  clientId: string
  redirectUri: string
  challenge: string
  expiresAt: number
}

class CognitoError extends Error {
  constructor(public type: string, message: string) {
    super(message)
  }
}

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url')
const sign = (data: string) => createHmac('sha256', KEY).update(data).digest('base64url')

function token(claims: Record<string, unknown>): string {
  const head = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify(claims))}`
  return `${head}.${sign(head)}`
}

function readToken(t: string): Record<string, unknown> | null {
  const [h, p, s] = t.split('.')
  if (!h || !p || !s) return null
  const want = Buffer.from(sign(`${h}.${p}`))
  const got = Buffer.from(s)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null
  try {
    return JSON.parse(Buffer.from(p, 'base64url').toString('utf8'))
  } catch {
    return null
  }
}

/** "someone@example.com" → "s***@e***", as Cognito shows where a code went. */
const masked = (email: string) => {
  const [name, domain = ''] = email.split('@')
  return `${name[0] ?? ''}***@${domain[0] ?? ''}***`
}

export class LocalCognito {
  private users = new Map<string, User>()
  /** Accounts made with Google, by Google's id. */
  private googleUsers = new Map<string, GoogleUser>()
  private grants = new Map<string, Grant>()
  private deleted = new Set<string>()
  /** The codes sent, by email: for tests (a person reads them in the server's output). */
  readonly sent = new Map<string, string>()

  constructor(
    private onCode: (email: string, code: string) => void = () => {},
    private now: () => number = Date.now,
  ) {}

  /** One call of Cognito's API: `target` is the X-Amz-Target header's last part, e.g. "SignUp". */
  async handle(target: string, body: unknown): Promise<CognitoReply> {
    try {
      const b = (typeof body === 'object' && body ? body : {}) as Record<string, unknown>
      if (target === 'SignUp') await this.checkSignUp('PreSignUp_SignUp', '', String(b.Username ?? '').trim().toLowerCase())
      return { status: 200, body: this.call(target, b) }
    } catch (err) {
      if (err instanceof CognitoError) return { status: 400, body: { __type: err.type, message: err.message } }
      throw err
    }
  }

  /** The account a valid access token names, or null. */
  verifyAccessToken(t: string): string | null {
    const c = readToken(t)
    if (!c || c.token_use !== 'access' || typeof c.sub !== 'string') return null
    if (typeof c.exp !== 'number' || c.exp * 1000 < this.now()) return null
    return c.sub
  }

  async deleteUser(sub: string) {
    for (const [email, u] of this.users) if (u.sub === sub) this.users.delete(email)
    for (const [id, u] of this.googleUsers) if (u.sub === sub) this.googleUsers.delete(id)
    this.deleted.add(sub)
  }

  // ─── Cognito's sign-in addresses, with a pretend Google ──────────────────────

  /** GET /oauth2/authorize, /pretend-google and /logout; POST /oauth2/token. `path` is
   * what follows /cognito. */
  async web(method: string, path: string, query: URLSearchParams, body: string, cookie = ''): Promise<WebReply> {
    if (method === 'GET' && path === '/oauth2/authorize') return this.authorize(query, cookie)
    if (method === 'GET' && path === '/pretend-google') return this.pretendGoogle(query)
    if (method === 'POST' && path === '/oauth2/token') return this.token(new URLSearchParams(body))
    if (method === 'GET' && path === '/logout') {
      const to = query.get('logout_uri')
      if (!to || query.get('client_id') !== 'local') return page(400, 'Unknown client or no logout_uri.')
      return { status: 302, headers: { location: to }, body: '' }
    }
    return page(404, 'The local stand-in for Cognito has no such address.')
  }

  /** Real Cognito, with identity_provider=Google, goes straight to Google. Here, a page
   * stands in for Google's. Right after a LINKED refusal the browser comes back for a
   * second try, which Google would answer at once: so does this, for a minute. */
  private async authorize(q: URLSearchParams, cookie: string): Promise<WebReply> {
    const problem = this.badRequest(q)
    if (problem) return page(400, problem)
    const again = /(?:^|;\s*)pretend_google=([^;]+)/.exec(cookie)?.[1]
    if (again) {
      const params = new URLSearchParams(q)
      params.set('email', decodeURIComponent(again))
      return this.pretendGoogle(params)
    }
    const hidden = [...q].map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')
    return page(200, `
      <h1>Pretend Google</h1>
      <p>This page stands in for Google’s sign-in, on your computer only (<code>npm run dev</code>).
      Choose the Google account to sign in with:</p>
      <form method="get" action="/cognito/pretend-google">${hidden}
        <label>Email <input type="email" name="email" value="student@gmail.com" required autofocus></label>
        <button type="submit">Continue</button>
      </form>`)
  }

  private async pretendGoogle(q: URLSearchParams): Promise<WebReply> {
    const problem = this.badRequest(q)
    if (problem) return page(400, problem)
    const email = String(q.get('email') ?? '').trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return page(400, 'Type an email address.')
    const redirect = new URL(q.get('redirect_uri')!)
    if (q.has('state')) redirect.searchParams.set('state', q.get('state')!)
    // Google's id for this pretend Google account: the same for the same email.
    const id = BigInt(`0x${createHash('sha256').update(email).digest('hex').slice(0, 15)}`).toString()
    const who = this.googleSignIn(id)
    let cookie = 'pretend_google=; Path=/cognito; Max-Age=0'
    if (!who) {
      try {
        await this.checkSignUp('PreSignUp_ExternalProvider', `google_${id}`, email)
        this.googleUsers.set(id, { sub: randomUUID(), email, id, createdAt: this.now() })
      } catch (err) {
        if (!(err instanceof CognitoError)) throw err
        redirect.searchParams.set('error_description', `${err.message} `)
        redirect.searchParams.set('error', 'invalid_request')
        // As Google would, sign straight in on the second try.
        cookie = `pretend_google=${encodeURIComponent(email)}; Path=/cognito; Max-Age=60; HttpOnly; SameSite=Lax`
        return { status: 302, headers: { location: redirect.href, 'set-cookie': cookie }, body: '' }
      }
    }
    const code = randomBytes(16).toString('base64url')
    this.grants.set(code, {
      who: who ?? this.googleSignIn(id)!,
      clientId: q.get('client_id')!,
      redirectUri: q.get('redirect_uri')!,
      challenge: q.get('code_challenge')!,
      expiresAt: this.now() + 5 * 60_000,
    })
    redirect.searchParams.set('code', code)
    return { status: 302, headers: { location: redirect.href, 'set-cookie': cookie }, body: '' }
  }

  /** The account a Google sign-in opens, if there is one: its own, or the one it is linked to. */
  private googleSignIn(id: string): Who | null {
    const own = this.googleUsers.get(id)
    if (own) return { sub: own.sub, email: own.email, username: `google_${id}`, google: { id, since: own.createdAt } }
    for (const u of this.users.values()) {
      if (u.google === id) return { sub: u.sub, email: u.email, google: { id, since: this.now() } }
    }
    return null
  }

  private badRequest(q: URLSearchParams): string | null {
    if (q.get('response_type') !== 'code') return 'response_type must be code.'
    if (q.get('client_id') !== 'local') return 'Unknown client_id (here it is "local").'
    if (q.get('identity_provider') !== 'Google') return 'identity_provider must be Google.'
    try {
      new URL(q.get('redirect_uri') ?? '')
    } catch {
      return 'redirect_uri must be an address.'
    }
    if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) return 'A PKCE code_challenge (S256) is needed.'
    return null
  }

  private token(f: URLSearchParams): WebReply {
    const json = (status: number, body: unknown): WebReply => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (f.get('grant_type') !== 'authorization_code') return json(400, { error: 'unsupported_grant_type' })
    const grant = this.grants.get(f.get('code') ?? '')
    this.grants.delete(f.get('code') ?? '')
    const verifier = f.get('code_verifier') ?? ''
    if (
      !grant || grant.expiresAt < this.now() || grant.clientId !== f.get('client_id') || grant.redirectUri !== f.get('redirect_uri') ||
      createHash('sha256').update(verifier).digest('base64url') !== grant.challenge || this.deleted.has(grant.who.sub)
    ) {
      return json(400, { error: 'invalid_grant' })
    }
    const t = this.tokens(grant.who, true)
    return json(200, { access_token: t.AccessToken, id_token: t.IdToken, refresh_token: t.RefreshToken, expires_in: t.ExpiresIn, token_type: 'Bearer' })
  }

  /** Cognito's pre sign-up trigger, against these accounts. */
  private async checkSignUp(source: string, username: string, email: string) {
    const directory: Directory = {
      usersWithEmail: async e => [
        ...[...this.users.values()].filter(u => u.email === e)
          .map(u => ({ username: u.sub, status: u.confirmed ? 'CONFIRMED' : 'UNCONFIRMED', emailVerified: u.confirmed })),
        ...[...this.googleUsers.values()].filter(u => u.email === e)
          .map(u => ({ username: `google_${u.id}`, status: 'EXTERNAL_PROVIDER', emailVerified: true })),
      ],
      link: async (sub, _provider, id) => {
        for (const u of this.users.values()) if (u.sub === sub) u.google = id
      },
    }
    try {
      await checkSignUp({ source, username, attributes: { email, email_verified: 'true' } }, directory)
    } catch (err) {
      if (err instanceof SignUpRefused) throw new CognitoError('UserLambdaValidationException', `PreSignUp failed with error ${err.code}.`)
      throw err
    }
  }

  private call(target: string, b: Record<string, unknown>): Record<string, unknown> {
    const email = String(b.Username ?? '').trim().toLowerCase()
    switch (target) {
      case 'SignUp': {
        const password = String(b.Password ?? '')
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new CognitoError('InvalidParameterException', 'Invalid email address format.')
        if (this.users.has(email)) throw new CognitoError('UsernameExistsException', 'An account with the given email already exists.')
        if (password.length < MIN_PASSWORD) {
          throw new CognitoError('InvalidPasswordException', `Password did not conform with policy: Password not long enough`)
        }
        const user: User = { sub: randomUUID(), email, password, confirmed: false }
        this.users.set(email, user)
        this.sendCode(user)
        return { UserConfirmed: false, UserSub: user.sub, CodeDeliveryDetails: this.delivery(email) }
      }
      case 'ResendConfirmationCode': {
        const user = this.users.get(email)
        if (user && !user.confirmed) this.sendCode(user)
        return { CodeDeliveryDetails: this.delivery(email) }
      }
      case 'ConfirmSignUp': {
        const user = this.users.get(email)
        if (!user) throw new CognitoError('CodeMismatchException', 'Invalid verification code provided, please try again.')
        if (user.confirmed) throw new CognitoError('NotAuthorizedException', 'User cannot be confirmed. Current status is CONFIRMED')
        this.checkCode(user, b.ConfirmationCode)
        user.confirmed = true
        return {}
      }
      case 'InitiateAuth': {
        const params = (b.AuthParameters ?? {}) as Record<string, string>
        if (b.AuthFlow === 'REFRESH_TOKEN_AUTH') {
          // Refresh tokens carry who they're for, so they outlive a restart of the dev server.
          const c = readToken(String(params.REFRESH_TOKEN ?? ''))
          if (c?.token_use !== 'refresh' || typeof c.sub !== 'string' || typeof c.email !== 'string' || this.deleted.has(c.sub)) {
            throw new CognitoError('NotAuthorizedException', 'Invalid Refresh Token')
          }
          const who = { sub: c.sub, email: c.email, ...(c.who && typeof c.who === 'object' ? c.who : {}) } as Who
          return { AuthenticationResult: this.tokens(who, false), ChallengeParameters: {} }
        }
        if (b.AuthFlow !== 'USER_PASSWORD_AUTH') throw new CognitoError('InvalidParameterException', 'Unsupported auth flow')
        const user = this.users.get(String(params.USERNAME ?? '').trim().toLowerCase())
        if (!user || user.password !== params.PASSWORD) throw new CognitoError('NotAuthorizedException', 'Incorrect username or password.')
        if (!user.confirmed) throw new CognitoError('UserNotConfirmedException', 'User is not confirmed.')
        return { AuthenticationResult: this.tokens({ sub: user.sub, email: user.email }, true), ChallengeParameters: {} }
      }
      case 'ForgotPassword': {
        const user = this.users.get(email)
        if (user && !user.confirmed) {
          throw new CognitoError('InvalidParameterException', 'Cannot reset password for the user as there is no registered/verified email or phone_number')
        }
        if (user) this.sendCode(user)
        // Like the user pool (PreventUserExistenceErrors): the same answer for an unknown address.
        return { CodeDeliveryDetails: this.delivery(email) }
      }
      case 'ConfirmForgotPassword': {
        const user = this.users.get(email)
        if (!user) throw new CognitoError('CodeMismatchException', 'Invalid verification code provided, please try again.')
        const password = String(b.Password ?? '')
        if (password.length < MIN_PASSWORD) {
          throw new CognitoError('InvalidPasswordException', 'Password did not conform with policy: Password not long enough')
        }
        this.checkCode(user, b.ConfirmationCode)
        user.password = password
        return {}
      }
      case 'RevokeToken':
        return {}
      default:
        throw new CognitoError('InvalidAction', `The local stand-in for Cognito doesn't do ${target}`)
    }
  }

  private sendCode(user: User) {
    user.code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    this.sent.set(user.email, user.code)
    this.onCode(user.email, user.code)
  }

  private checkCode(user: User, code: unknown) {
    if (!user.code || String(code ?? '').trim() !== user.code) {
      throw new CognitoError('CodeMismatchException', 'Invalid verification code provided, please try again.')
    }
    user.code = undefined
  }

  private delivery(email: string) {
    return { Destination: masked(email), DeliveryMedium: 'EMAIL', AttributeName: 'email' }
  }

  private tokens(user: Who, withRefresh: boolean) {
    const iat = Math.floor(this.now() / 1000)
    const common = { sub: user.sub, iss: 'local', iat, exp: iat + HOUR_S }
    const username = user.username ?? user.sub
    // As Cognito's id token says who signed in with Google, and since when.
    const identities = user.google
      ? { identities: [{ userId: user.google.id, providerName: 'Google', providerType: 'Google', issuer: null, primary: 'true', dateCreated: String(user.google.since) }] }
      : {}
    const who = user.google ? { who: { username: user.username, google: user.google } } : {}
    return {
      AccessToken: token({ ...common, token_use: 'access', client_id: 'local', username }),
      IdToken: token({ ...common, token_use: 'id', aud: 'local', 'cognito:username': username, email: user.email, email_verified: true, ...identities }),
      ...(withRefresh ? { RefreshToken: token({ sub: user.sub, email: user.email, token_use: 'refresh', iat, ...who }) } : {}),
      ExpiresIn: HOUR_S,
      TokenType: 'Bearer',
    }
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

function page(status: number, html: string): WebReply {
  return {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pretend Google (local)</title>
<style>body{font:16px system-ui,sans-serif;max-width:28rem;margin:3rem auto;padding:0 1rem;color:#1f1d1a}
input{font:inherit;padding:.5rem;width:100%;box-sizing:border-box;margin:.25rem 0 1rem}button{font:inherit;padding:.5rem 1rem}</style>
${status === 200 ? html : `<h1>Pretend Google</h1><p>${esc(html)}</p>`}`,
  }
}
