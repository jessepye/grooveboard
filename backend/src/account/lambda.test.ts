import { describe, expect, it, vi } from 'vitest'
import { createHandler } from './lambda'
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
