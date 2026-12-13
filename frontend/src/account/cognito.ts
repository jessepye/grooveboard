// Signing up, in and out with Amazon Cognito, straight from the browser: Cognito's JSON
// API needs no SDK for these calls (none of them is signed with AWS keys). Locally the
// dev server answers the same calls (backend/src/local/cognito.ts).
//
// Errors come back as CognitoError, with Cognito's name for what went wrong (`code`) and
// a message written for the person at the keyboard.

export interface Tokens {
  accessToken: string
  idToken: string
  refreshToken: string
  /** When the access and id tokens stop working (ms). */
  expiresAt: number
}

export class CognitoError extends Error {
  /** `message` is for people; `detail` is Cognito's own words. */
  constructor(public code: string, message: string, public detail = '') {
    super(message)
    this.name = 'CognitoError'
  }
}

const TRY_LATER = 'Too many tries. Wait a few minutes, then try again.'

/** What to tell someone, for each of Cognito's errors. */
export function friendlyMessage(code: string, message = ''): string {
  switch (code) {
    case 'NotAuthorizedException':
      if (/attempts exceeded/i.test(message)) return TRY_LATER
      if (/refresh token/i.test(message)) return 'You were signed out. Sign in again.'
      return 'That email and password don’t match. Check them and try again.'
    case 'UsernameExistsException':
      return 'There’s already an account with this email. Sign in instead.'
    case 'InvalidPasswordException':
      return 'Use a password at least 8 characters long.'
    case 'CodeMismatchException':
      return 'That code isn’t right. Check the email and try again.'
    case 'ExpiredCodeException':
      return 'That code has expired. Ask for a new one.'
    case 'LimitExceededException':
      // Cognito's own email sender allows about 50 emails a day (infra/README.md, "Accounts").
      if (/email limit/i.test(message)) return 'GrooveBoard can’t send any more emails today. Try again tomorrow.'
      return TRY_LATER
    case 'TooManyRequestsException':
    case 'TooManyFailedAttemptsException':
      return TRY_LATER
    case 'CodeDeliveryFailureException':
      return 'We couldn’t send the email. Check the address and try again.'
    case 'InvalidParameterException':
      if (/email/i.test(message) && /format/i.test(message)) return 'That doesn’t look like an email address.'
      if (/no registered\/verified email/i.test(message)) return 'This account isn’t confirmed yet, so its password can’t be reset. Sign in to get a new code.'
      return 'Something in the form isn’t right. Check it and try again.'
    case 'network':
      return 'Can’t reach GrooveBoard. Check your internet connection and try again.'
    default:
      return 'Something went wrong. Try again in a moment.'
  }
}

/** The claims of a token Cognito signed, without checking the signature: only for showing
 * who is signed in. The accounts API's checks are API Gateway's (infra/template.yaml). */
export function readClaims(token: string): Record<string, unknown> {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const bytes = Uint8Array.from(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')), c => c.charCodeAt(0))
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return {}
  }
}

export interface Cognito {
  /** Starts an account; Cognito emails a code to confirm the address. */
  signUp(email: string, password: string): Promise<{ destination?: string }>
  confirmSignUp(email: string, code: string): Promise<void>
  resendCode(email: string): Promise<{ destination?: string }>
  /** Throws CognitoError 'UserNotConfirmedException' for an account still waiting for its code. */
  signIn(email: string, password: string): Promise<Tokens>
  /** New access and id tokens; the refresh token stays the same. */
  refresh(refreshToken: string): Promise<Tokens>
  forgotPassword(email: string): Promise<{ destination?: string }>
  resetPassword(email: string, code: string, password: string): Promise<void>
  /** Ends a refresh token (signing out). */
  revoke(refreshToken: string): Promise<void>
}

export function createCognito({ url, clientId, fetch: fetchFn = (...a) => fetch(...a), now = Date.now }: {
  url: string
  clientId: string
  fetch?: typeof fetch
  now?: () => number
}): Cognito {
  async function call(op: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    let res: Response
    try {
      res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AWSCognitoIdentityProviderService.${op}` },
        body: JSON.stringify({ ClientId: clientId, ...body }),
      })
    } catch {
      throw new CognitoError('network', friendlyMessage('network'))
    }
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) {
      const code = String(data.__type ?? res.headers.get('x-amzn-errortype') ?? 'Unknown').split('#').pop()!.split(':')[0]
      const message = String(data.message ?? data.Message ?? '')
      throw new CognitoError(code, friendlyMessage(code, message), message)
    }
    return data
  }

  const email = (e: string) => e.trim().toLowerCase()
  const destination = (r: Record<string, unknown>) =>
    ({ destination: (r.CodeDeliveryDetails as { Destination?: string } | undefined)?.Destination })

  function tokens(r: Record<string, unknown>, refreshToken?: string): Tokens {
    const a = (r.AuthenticationResult ?? {}) as Record<string, unknown>
    if (typeof a.AccessToken !== 'string' || typeof a.IdToken !== 'string') {
      // A challenge (new password, MFA): not used by this user pool.
      throw new CognitoError('Unexpected', friendlyMessage('Unexpected'))
    }
    return {
      accessToken: a.AccessToken,
      idToken: a.IdToken,
      refreshToken: typeof a.RefreshToken === 'string' ? a.RefreshToken : refreshToken ?? '',
      expiresAt: now() + Number(a.ExpiresIn ?? 3600) * 1000,
    }
  }

  return {
    signUp: async (e, password) =>
      destination(await call('SignUp', { Username: email(e), Password: password, UserAttributes: [{ Name: 'email', Value: email(e) }] })),
    confirmSignUp: async (e, code) => {
      await call('ConfirmSignUp', { Username: email(e), ConfirmationCode: code.trim() })
    },
    resendCode: async e => destination(await call('ResendConfirmationCode', { Username: email(e) })),
    signIn: async (e, password) =>
      tokens(await call('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email(e), PASSWORD: password } })),
    refresh: async refreshToken =>
      tokens(await call('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: refreshToken } }), refreshToken),
    forgotPassword: async e => destination(await call('ForgotPassword', { Username: email(e) })),
    resetPassword: async (e, code, password) => {
      await call('ConfirmForgotPassword', { Username: email(e), ConfirmationCode: code.trim(), Password: password })
    },
    revoke: async refreshToken => {
      await call('RevokeToken', { Token: refreshToken })
    },
  }
}
