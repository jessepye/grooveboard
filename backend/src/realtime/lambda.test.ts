import { describe, expect, it, vi } from 'vitest'
import { createHandler } from './lambda'
import type { Realtime } from './app'

const fakeApp = () => ({
  onConnect: vi.fn(async () => ({ status: 200 })),
  onDisconnect: vi.fn(async () => {}),
  onMessage: vi.fn(async () => {}),
}) satisfies Realtime

const ctx = (routeKey: string, extra: Record<string, unknown> = {}) => ({
  requestContext: { routeKey, connectionId: 'abc=', identity: { sourceIp: '203.0.113.7' } },
  ...extra,
})

describe('the realtime Lambda handler', () => {
  it('maps $connect to onConnect with the board, origin and IP', async () => {
    const app = fakeApp()
    app.onConnect.mockResolvedValueOnce({ status: 403 })
    const res = await createHandler(app)(ctx('$connect', {
      queryStringParameters: { board: 'b-1' },
      headers: { Origin: 'https://grooveboard.online' },
    }))
    expect(app.onConnect).toHaveBeenCalledWith({ connectionId: 'abc=', board: 'b-1', origin: 'https://grooveboard.online', ip: '203.0.113.7' })
    expect(res).toEqual({ statusCode: 403 })
  })

  it('reads the origin header whatever its case', async () => {
    const app = fakeApp()
    await createHandler(app)(ctx('$connect', { headers: { origin: 'https://x' } }))
    expect(app.onConnect).toHaveBeenCalledWith(expect.objectContaining({ origin: 'https://x', board: undefined }))
  })

  it('maps $disconnect and messages', async () => {
    const app = fakeApp()
    const handler = createHandler(app)
    expect(await handler(ctx('$disconnect'))).toEqual({ statusCode: 200 })
    expect(app.onDisconnect).toHaveBeenCalledWith({ connectionId: 'abc=' })
    expect(await handler(ctx('$default', { body: '{"type":"ping"}' }))).toEqual({ statusCode: 200 })
    expect(app.onMessage).toHaveBeenCalledWith({ connectionId: 'abc=', body: '{"type":"ping"}' })
  })
})
