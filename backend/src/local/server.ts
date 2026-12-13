// GrooveBoard's services on your own computer, on one port, running the same app code
// as in AWS with everything kept in memory:
//
//   npm run dev -w backend
//   ws://localhost:3001/?board=<uuid>     the realtime service (realtime/app.ts)
//   http://localhost:3001/api/me          the accounts API (account/app.ts)
//   http://localhost:3001/cognito/        a stand-in for Amazon Cognito (local/cognito.ts):
//                                         sign-up codes are printed here, not emailed, and
//                                         /cognito/oauth2/... signs in with a pretend Google
//
// Like API Gateway it refuses a bad handshake with an HTTP status, caps messages at
// 128 KB, and calls the app once per message. Set DYNAMODB_ENDPOINT (DynamoDB Local) and
// TABLE_NAME to keep boards and accounts in DynamoDB instead of memory.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { WebSocketServer, type WebSocket } from 'ws'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { MAX_MESSAGE_BYTES, encodeServerMessage, type ServerMessage } from '@grooveboard/shared'
import { createAccounts } from '../account/app'
import { createRealtime, endBoard } from '../realtime/app'
import type { Sender } from '../realtime/sender'
import { MemoryStore } from '../store/memory'
import { DynamoStore, createTable } from '../store/dynamo'
import type { Store } from '../store/types'
import { DynamoAccounts, MemoryAccounts, type AccountStore } from '../store/accounts'
import { LocalCognito } from './cognito'

export interface LocalServer {
  port: number
  /** The stand-in for Cognito: tests read the codes it "sent" here. */
  cognito: LocalCognito
  close(): Promise<void>
}

class SocketSender implements Sender {
  sockets = new Map<string, WebSocket>()
  async send(id: string, msg: ServerMessage) {
    const ws = this.sockets.get(id)
    if (!ws || ws.readyState !== ws.OPEN) return 'gone' as const
    ws.send(encodeServerMessage(msg))
    return 'ok' as const
  }
  async close(id: string) {
    this.sockets.get(id)?.close(1000, 'closed by server')
  }
}

export async function startLocalServer({
  port = 3001, store = new MemoryStore() as Store, accounts = new MemoryAccounts() as AccountStore, quiet = true,
} = {}): Promise<LocalServer> {
  const sender = new SocketSender()
  const log = quiet ? () => {} : (e: Record<string, unknown>) => console.log(JSON.stringify(e))
  const app = createRealtime({
    store, sender,
    config: { disabled: false, allowedOrigins: [], ipSalt: 'local' },
    log,
  })
  const cognito = new LocalCognito(quiet ? undefined : (email, code) => console.log(`[accounts] Code for ${email}: ${code}`))
  const accountsApi = createAccounts({
    store: accounts, boards: store, identity: cognito, log,
    endBoard: board => endBoard({ store, sender }, board),
  })

  const http = createServer((req, res) => {
    serveHttp(req, res).catch(err => {
      console.error(err)
      if (!res.headersSent) res.writeHead(500).end()
    })
  })

  async function serveHttp(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    // In AWS these are other addresses (api.<domain>, Cognito's); the page is on another
    // port here, so the browser asks first (CORS), as it does live.
    const cors = {
      'access-control-allow-origin': req.headers.origin ?? '*',
      'access-control-allow-headers': 'authorization, content-type, x-amz-target, x-amz-user-agent',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE',
      'access-control-max-age': '600',
    }
    const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/')
    const isCognito = url.pathname === '/cognito' || url.pathname === '/cognito/'
    const isSignInPage = !isCognito && url.pathname.startsWith('/cognito/')
    if (req.method === 'OPTIONS' && (isApi || isCognito || isSignInPage)) {
      res.writeHead(204, cors).end()
      return
    }
    if (isCognito && req.method === 'POST') {
      const target = String(req.headers['x-amz-target'] ?? '').split('.').pop() ?? ''
      const reply = await cognito.handle(target, parseJson(await readBody(req)))
      res.writeHead(reply.status, { ...cors, 'content-type': 'application/x-amz-json-1.1' }).end(JSON.stringify(reply.body))
      return
    }
    if (isSignInPage) {
      const reply = await cognito.web(req.method ?? 'GET', url.pathname.slice('/cognito'.length), url.searchParams, await readBody(req), req.headers.cookie)
      res.writeHead(reply.status, { ...cors, ...reply.headers }).end(reply.body)
      return
    }
    if (isApi) {
      const auth = String(req.headers.authorization ?? '')
      const user = auth.startsWith('Bearer ') ? cognito.verifyAccessToken(auth.slice(7)) : null
      const out = await accountsApi.handle({ method: req.method ?? 'GET', path: url.pathname.slice(4) || '/', user, body: await readBody(req) })
      res.writeHead(out.status, { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(out.body === undefined ? undefined : JSON.stringify(out.body))
      return
    }
    res.writeHead(200, { 'content-type': 'text/plain' }).end('GrooveBoard (local)\n')
  }
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES })

  http.on('upgrade', async (req: IncomingMessage, socket, head) => {
    const id = randomUUID()
    const url = new URL(req.url ?? '/', 'http://localhost')
    const { status } = await app.onConnect({
      connectionId: id,
      board: url.searchParams.get('board') ?? undefined,
      origin: req.headers.origin,
      ip: req.socket.remoteAddress,
    })
    if (status !== 200) {
      socket.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
      return
    }
    wss.handleUpgrade(req, socket, head, ws => {
      sender.sockets.set(id, ws)
      // One message at a time per connection, in order.
      let queue = Promise.resolve()
      ws.on('message', data => {
        queue = queue.then(() => app.onMessage({ connectionId: id, body: String(data) })).catch(err => console.error(err))
      })
      ws.on('close', () => {
        sender.sockets.delete(id)
        queue = queue.then(() => app.onDisconnect({ connectionId: id })).catch(err => console.error(err))
      })
    })
  })

  await new Promise<void>(resolve => http.listen(port, resolve))
  const address = http.address()
  return {
    port: typeof address === 'object' && address ? address.port : port,
    cognito,
    close: () => new Promise<void>(resolve => {
      for (const ws of wss.clients) ws.terminate()
      wss.close()
      http.close(() => resolve())
    }),
  }
}

const MAX_BODY_BYTES = 256 * 1024

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', chunk => {
      body += chunk
      if (body.length > MAX_BODY_BYTES) req.destroy(new Error('body too large'))
    })
    req.on('end', () => resolve(body))
    req.on('error', reject)
  })
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function storesFromEnvironment(): Promise<{ store: Store; accounts: AccountStore }> {
  const endpoint = process.env.DYNAMODB_ENDPOINT
  if (!endpoint) return { store: new MemoryStore(), accounts: new MemoryAccounts() }
  const client = new DynamoDBClient({ endpoint, region: 'us-east-1', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } })
  const table = process.env.TABLE_NAME ?? 'grooveboard-local'
  await createTable(client, table).catch(() => {}) // already there from last time
  return { store: new DynamoStore(client, table), accounts: new DynamoAccounts(client, table) }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 3001)
  const { store, accounts } = await storesFromEnvironment()
  await startLocalServer({ port, store, accounts, quiet: false })
  console.log(`GrooveBoard realtime and accounts (local, ${store instanceof MemoryStore ? 'in memory' : 'DynamoDB Local'}) on ws://localhost:${port}`)
  console.log('Sign-up and password codes are printed here: [accounts] Code for …')
}
