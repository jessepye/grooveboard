import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import type { ServerMessage } from '@grooveboard/shared'
import { startLocalServer, type LocalServer } from './server'

const BOARD = '6f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d'

/** A test client that keeps every message it receives and can wait for one. */
function client(url: string, headers: Record<string, string> = { Origin: 'http://localhost:5173' }) {
  const ws = new WebSocket(url, { headers })
  const inbox: ServerMessage[] = []
  const waiters: (() => void)[] = []
  ws.on('message', data => {
    inbox.push(JSON.parse(String(data)))
    waiters.splice(0).forEach(w => w())
  })
  const until = async (pred: (m: ServerMessage[]) => boolean) => {
    while (!pred(inbox)) await new Promise<void>((resolve, reject) => {
      waiters.push(resolve)
      setTimeout(() => reject(new Error(`timed out; got ${JSON.stringify(inbox)}`)), 2000)
    })
  }
  const opened = new Promise<void>((resolve, reject) => {
    ws.on('open', () => resolve())
    ws.on('error', reject)
    ws.on('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)))
  })
  return { ws, inbox, until, opened, send: (m: object) => ws.send(JSON.stringify(m)) }
}

describe('local realtime server', () => {
  let server: LocalServer
  afterEach(async () => server?.close())

  it('lets two browsers on the same board see each other’s strokes', async () => {
    server = await startLocalServer({ port: 0 })
    const url = `ws://127.0.0.1:${server.port}/?board=${BOARD}`

    const a = client(url)
    await a.opened
    a.send({ type: 'hello', name: 'Happy Panda', color: '#F25B3A' })
    await a.until(m => m.some(x => x.type === 'state'))

    const b = client(url)
    await b.opened
    b.send({ type: 'hello', name: 'Brave Otter', color: '#4FB3E8' })
    await b.until(m => m.some(x => x.type === 'state'))
    expect(b.inbox[0]).toMatchObject({ type: 'welcome', peers: [{ name: 'Happy Panda' }] })

    const stroke = { kind: 'stroke', id: 'abcdef123456', t: Date.now(), u: Date.now(), tool: 'pen', color: '#2A2118', size: 4, pts: [1, 2, 3, 4] }
    a.send({ type: 'add', page: 0, items: [stroke] })
    await b.until(m => m.some(x => x.type === 'add'))
    expect(b.inbox.at(-1)).toEqual({ type: 'add', page: 0, items: [stroke] })

    // A third browser joining later gets it in the board it loads.
    const c = client(url)
    await c.opened
    c.send({ type: 'hello', name: 'Calm Owl', color: '#5DD0A8' })
    await c.until(m => m.some(x => x.type === 'state'))
    expect(c.inbox.find(x => x.type === 'state')).toEqual({ type: 'state', items: [{ page: 0, item: stroke }], done: true })

    b.ws.close()
    await a.until(m => m.some(x => x.type === 'leave'))
    a.ws.close()
    c.ws.close()
  })

  it('refuses the handshake the way API Gateway would', async () => {
    server = await startLocalServer({ port: 0 })
    await expect(client(`ws://127.0.0.1:${server.port}/?board=nope`).opened).rejects.toThrow('HTTP 400')
  })
})
