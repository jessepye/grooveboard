// What happens when someone is about to get a new account (Cognito's pre sign-up trigger),
// so that one email is one account, however its owner signs in:
//
// - Signing in with Google for the first time, with an email that already has a
//   GrooveBoard account (email and password, confirmed): the Google sign-in is linked to
//   that account, and this sign-up is refused with LINKED. Cognito still tries to make a
//   second account after the link, so the first sign-in always fails; the browser sees
//   LINKED and goes to Google again, and that time Cognito signs in to the linked account.
// - Making an account with email and password, for an email that already signs in with
//   Google: refused with GOOGLE_ACCOUNT ("use Continue with Google"), rather than making
//   a second account with the same email.
//
// A Google sign-in is only linked when Google says it checked the email (email_verified),
// and only to an account whose email was confirmed with a code: so nobody can reach
// someone else's account with a Google account that merely claims their address.
//
// The same logic runs in AWS (lambda.ts, against the user pool) and in the dev server's
// stand-in for Cognito (local/cognito.ts).

/** An account in the user pool, as listing users by email describes it. */
export interface DirectoryUser {
  username: string
  /** Cognito's: CONFIRMED, UNCONFIRMED, EXTERNAL_PROVIDER (signs in with Google), ... */
  status: string
  emailVerified: boolean
}

/** The user pool, as far as signing up needs it. */
export interface Directory {
  usersWithEmail(email: string): Promise<DirectoryUser[]>
  /** Lets `provider`'s user `providerUserId` sign in to the account `username`. */
  link(username: string, provider: string, providerUserId: string): Promise<void>
}

export interface SignUpRequest {
  /** Cognito's triggerSource: PreSignUp_SignUp, PreSignUp_ExternalProvider, PreSignUp_AdminCreateUser */
  source: string
  /** For a Google sign-in, Cognito's username for it: "Google_<Google's id>" (maybe lowercased). */
  username: string
  attributes: Record<string, string | undefined>
}

/** Cognito shows the browser "PreSignUp failed with error <message>." */
export class SignUpRefused extends Error {
  constructor(public code: 'LINKED' | 'GOOGLE_ACCOUNT') {
    super(code)
    this.name = 'SignUpRefused'
  }
}

/** The identity providers people can sign in with, as named in the user pool (infra/template.yaml). */
const PROVIDERS = ['Google']

/** "Google_1234" or "google_1234" → { provider: 'Google', id: '1234' }. */
export function externalUser(username: string): { provider: string; id: string } | null {
  const at = username.indexOf('_')
  if (at < 1) return null
  const provider = PROVIDERS.find(p => p.toLowerCase() === username.slice(0, at).toLowerCase())
  const id = username.slice(at + 1)
  return provider && id ? { provider, id } : null
}

/** Throws SignUpRefused, or returns to let the sign-up go ahead. */
export async function checkSignUp(req: SignUpRequest, directory: Directory, log: (entry: Record<string, unknown>) => void = () => {}) {
  const email = (req.attributes.email ?? '').trim().toLowerCase()
  if (!email) return

  if (req.source === 'PreSignUp_ExternalProvider') {
    const external = externalUser(req.username)
    if (!external || req.attributes.email_verified !== 'true') return
    const users = await directory.usersWithEmail(email)
    const account = users.find(u => u.status === 'CONFIRMED' && u.emailVerified && !externalUser(u.username))
    if (!account) return
    await directory.link(account.username, external.provider, external.id)
    log({ event: 'sign-in-linked', provider: external.provider })
    throw new SignUpRefused('LINKED')
  }

  if (req.source === 'PreSignUp_SignUp') {
    const users = await directory.usersWithEmail(email)
    if (users.some(u => u.status === 'EXTERNAL_PROVIDER')) {
      log({ event: 'sign-up-refused', reason: 'signs-in-with-google' })
      throw new SignUpRefused('GOOGLE_ACCOUNT')
    }
  }
}
