// A stand-in for Amazon Cognito, for `npm run dev` and tests: the browser signs up, signs
// in and resets passwords against it exactly as against Cognito (the same JSON API,
// the same error names), so the app's sign-in code is the same code locally and live.
//
// Accounts are kept in memory (a restart forgets them, like boards in memory). Instead
// of emailing codes, it prints them in the dev server's output:
//   [accounts] Code for someone@example.com: 123456
// Its tokens are signed with a fixed local key, so you stay signed in across restarts of
// the dev server. Nothing in AWS ever accepts them.

import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'

const KEY = 'grooveboard-local-only'
const HOUR_S = 3600
const MIN_PASSWORD = 8 // as the user pool's policy (infra/template.yaml)

interface User {
  sub: string
  email: string
  password: string
  confirmed: boolean
  code?: string
}

export interface CognitoReply {
  status: number
  body: Record<string, unknown>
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
  private deleted = new Set<string>()
  /** The codes sent, by email: for tests (a person reads them in the server's output). */
  readonly sent = new Map<string, string>()

  constructor(
    private onCode: (email: string, code: string) => void = () => {},
    private now: () => number = Date.now,
  ) {}

  /** One call of Cognito's API: `target` is the X-Amz-Target header's last part, e.g. "SignUp". */
  handle(target: string, body: unknown): CognitoReply {
    try {
      const b = (typeof body === 'object' && body ? body : {}) as Record<string, unknown>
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
    this.deleted.add(sub)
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
          return { AuthenticationResult: this.tokens({ sub: c.sub, email: c.email }, false), ChallengeParameters: {} }
        }
        if (b.AuthFlow !== 'USER_PASSWORD_AUTH') throw new CognitoError('InvalidParameterException', 'Unsupported auth flow')
        const user = this.users.get(String(params.USERNAME ?? '').trim().toLowerCase())
        if (!user || user.password !== params.PASSWORD) throw new CognitoError('NotAuthorizedException', 'Incorrect username or password.')
        if (!user.confirmed) throw new CognitoError('UserNotConfirmedException', 'User is not confirmed.')
        return { AuthenticationResult: this.tokens(user, true), ChallengeParameters: {} }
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

  private tokens(user: Pick<User, 'sub' | 'email'>, withRefresh: boolean) {
    const iat = Math.floor(this.now() / 1000)
    const common = { sub: user.sub, iss: 'local', iat, exp: iat + HOUR_S }
    return {
      AccessToken: token({ ...common, token_use: 'access', client_id: 'local', username: user.sub }),
      IdToken: token({ ...common, token_use: 'id', aud: 'local', email: user.email, email_verified: true }),
      ...(withRefresh ? { RefreshToken: token({ sub: user.sub, email: user.email, token_use: 'refresh', iat }) } : {}),
      ExpiresIn: HOUR_S,
      TokenType: 'Bearer',
    }
  }
}
