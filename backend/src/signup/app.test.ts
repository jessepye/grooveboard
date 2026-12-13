import { describe, expect, it, vi } from 'vitest'
import { checkSignUp, externalUser, SignUpRefused, type Directory, type DirectoryUser } from './app'
import { poolDirectory } from './lambda'

function directory(users: (DirectoryUser & { email: string })[]) {
  const links: [string, string, string][] = []
  const dir: Directory = {
    usersWithEmail: async email => users.filter(u => u.email === email),
    link: async (...a) => {
      links.push(a)
    },
  }
  return { dir, links }
}

const google = (attributes: Record<string, string>) =>
  ({ source: 'PreSignUp_ExternalProvider', username: 'google_1234567890', attributes })

describe('signing up', () => {
  it('reads Cognito’s name for a Google sign-in, whatever its case', () => {
    expect(externalUser('Google_1234')).toEqual({ provider: 'Google', id: '1234' })
    expect(externalUser('google_1234')).toEqual({ provider: 'Google', id: '1234' })
    expect(externalUser('6f1c2a4e-8b3d-4c5e-9f70-000000000001')).toBeNull()
    expect(externalUser('Facebook_1')).toBeNull()
    expect(externalUser('Google_')).toBeNull()
  })

  it('links a first Google sign-in to the account with that email, then refuses to make another', async () => {
    const { dir, links } = directory([{ email: 'kid@example.com', username: 'uuid-1', status: 'CONFIRMED', emailVerified: true }])
    const log = vi.fn()
    await expect(checkSignUp(google({ email: 'Kid@Example.com', email_verified: 'true' }), dir, log)).rejects.toThrow(SignUpRefused)
    expect(links).toEqual([['uuid-1', 'Google', '1234567890']])
    expect(log).toHaveBeenCalledWith({ event: 'sign-in-linked', provider: 'Google' })
  })

  it('makes a new account for a Google sign-in with a new email', async () => {
    const { dir, links } = directory([])
    await expect(checkSignUp(google({ email: 'new@gmail.com', email_verified: 'true' }), dir)).resolves.toBeUndefined()
    expect(links).toEqual([])
  })

  it('never links when Google didn’t check the email, or the account never confirmed it', async () => {
    const { dir, links } = directory([
      { email: 'a@example.com', username: 'uuid-1', status: 'CONFIRMED', emailVerified: true },
      { email: 'b@example.com', username: 'uuid-2', status: 'UNCONFIRMED', emailVerified: false },
    ])
    await checkSignUp(google({ email: 'a@example.com', email_verified: 'false' }), dir)
    await checkSignUp(google({ email: 'a@example.com' }), dir)
    await checkSignUp(google({ email: 'b@example.com', email_verified: 'true' }), dir)
    expect(links).toEqual([])
  })

  it('refuses an email-and-password account for an email that signs in with Google', async () => {
    const { dir } = directory([{ email: 'g@gmail.com', username: 'google_99', status: 'EXTERNAL_PROVIDER', emailVerified: true }])
    const err = await checkSignUp({ source: 'PreSignUp_SignUp', username: 'uuid-3', attributes: { email: 'g@gmail.com' } }, dir).catch(e => e)
    expect(err).toBeInstanceOf(SignUpRefused)
    expect(err.message).toBe('GOOGLE_ACCOUNT')
    await expect(checkSignUp({ source: 'PreSignUp_SignUp', username: 'uuid-4', attributes: { email: 'other@gmail.com' } }, dir)).resolves.toBeUndefined()
  })

  it('lets anything else through', async () => {
    const { dir } = directory([{ email: 'g@gmail.com', username: 'google_99', status: 'EXTERNAL_PROVIDER', emailVerified: true }])
    await expect(checkSignUp({ source: 'PreSignUp_AdminCreateUser', username: 'x', attributes: { email: 'g@gmail.com' } }, dir)).resolves.toBeUndefined()
    await expect(checkSignUp({ source: 'PreSignUp_SignUp', username: 'x', attributes: {} }, dir)).resolves.toBeUndefined()
  })
})

describe('the user pool, for signing up', () => {
  it('lists users by email and links with Cognito’s names for them', async () => {
    const send = vi.fn(async (cmd: { constructor: { name: string }; input: unknown }) =>
      cmd.constructor.name === 'ListUsersCommand'
        ? { Users: [{ Username: 'uuid-1', UserStatus: 'CONFIRMED', Attributes: [{ Name: 'email_verified', Value: 'true' }] }] }
        : {})
    const dir = poolDirectory('pool-1', { send } as never)
    expect(await dir.usersWithEmail('kid@example.com')).toEqual([{ username: 'uuid-1', status: 'CONFIRMED', emailVerified: true }])
    expect(send.mock.calls[0][0].input).toEqual({ UserPoolId: 'pool-1', Filter: 'email = "kid@example.com"', Limit: 10 })
    await dir.link('uuid-1', 'Google', '123')
    expect(send.mock.calls[1][0].input).toEqual({
      UserPoolId: 'pool-1',
      DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: 'uuid-1' },
      SourceUser: { ProviderName: 'Google', ProviderAttributeName: 'Cognito_Subject', ProviderAttributeValue: '123' },
    })
    expect(await dir.usersWithEmail('bad"quote@example.com')).toEqual([])
    expect(send).toHaveBeenCalledTimes(2)
  })
})
