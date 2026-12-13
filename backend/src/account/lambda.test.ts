import { describe, expect, it, vi } from 'vitest'
import { UserNotFoundException } from '@aws-sdk/client-cognito-identity-provider'
import { CognitoIdentity, createHandler } from './lambda'
import type { Accounts } from './app'

const fakeApp = () => ({ handle: vi.fn(async () => ({ status: 200, body: { ok: 1 } as unknown })) }) satisfies Accounts

describe('the accounts Lambda handler', () => {
  it('passes the method, path, body and the account id from the checked token', async () => {
    const app = fakeApp()
    const res = await createHandler(app)({
      rawPath: '/me/prefs',
      body: '{"prefs":{}}',
      requestContext: { http: { method: 'PUT' }, authorizer: { jwt: { claims: { sub: 'user-1', email: 'a@b.c' } } } },
    })
    expect(app.handle).toHaveBeenCalledWith({ method: 'PUT', path: '/me/prefs', user: 'user-1', body: '{"prefs":{}}' })
    expect(res).toEqual({ statusCode: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: '{"ok":1}' })
  })

  it('decodes a base64 body, and has no account without claims', async () => {
    const app = fakeApp()
    app.handle.mockResolvedValueOnce({ status: 204, body: undefined })
    const res = await createHandler(app)({
      rawPath: '/me/boards',
      body: Buffer.from('{"boards":[]}').toString('base64'),
      isBase64Encoded: true,
      requestContext: { http: { method: 'POST' } },
    })
    expect(app.handle).toHaveBeenCalledWith({ method: 'POST', path: '/me/boards', user: null, body: '{"boards":[]}' })
    expect(res.statusCode).toBe(204)
    expect(res.body).toBeUndefined()
  })
})

describe('deleting the Cognito user', () => {
  const names = (send: ReturnType<typeof vi.fn>) => send.mock.calls.map(([c]) => [c.constructor.name, c.input])

  it('deletes an email account by its id', async () => {
    const send = vi.fn(async () => ({}))
    await new CognitoIdentity('pool', { send } as never).deleteUser('uuid-1')
    expect(names(send)).toEqual([['AdminDeleteUserCommand', { UserPoolId: 'pool', Username: 'uuid-1' }]])
  })

  it('finds an account made with Google by its id, since it is named after Google', async () => {
    const send = vi.fn(async (c: { constructor: { name: string }; input: { Username?: string } }) => {
      if (c.constructor.name === 'ListUsersCommand') return { Users: [{ Username: 'google_123' }] }
      if (c.input.Username === 'uuid-2') throw new UserNotFoundException({ message: 'User does not exist.', $metadata: {} })
      return {}
    })
    await new CognitoIdentity('pool', { send } as never).deleteUser('uuid-2')
    expect(names(send)).toEqual([
      ['AdminDeleteUserCommand', { UserPoolId: 'pool', Username: 'uuid-2' }],
      ['ListUsersCommand', { UserPoolId: 'pool', Filter: 'sub = "uuid-2"', Limit: 1 }],
      ['AdminDeleteUserCommand', { UserPoolId: 'pool', Username: 'google_123' }],
    ])
  })

  it('is done when there is nobody to delete', async () => {
    const send = vi.fn(async (c: { constructor: { name: string } }) => {
      if (c.constructor.name === 'ListUsersCommand') return { Users: [] }
      throw new UserNotFoundException({ message: 'User does not exist.', $metadata: {} })
    })
    await expect(new CognitoIdentity('pool', { send } as never).deleteUser('gone')).resolves.toBeUndefined()
  })
})
