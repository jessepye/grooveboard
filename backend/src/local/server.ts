// The realtime service on your own computer: a plain WebSocket server that stands in for
// API Gateway, running the same app code (realtime/app.ts) with boards kept in memory.
//
//   npm run dev -w backend          ws://localhost:3001/?board=<uuid>
//
// Like API Gateway it refuses a bad handshake with an HTTP status, caps messages at
// 128 KB, and calls the app once per message. Set DYNAMODB_ENDPOINT (DynamoDB Local) and
// TABLE_NAME to keep boards in DynamoDB instead of memory.

import { createServer, type IncomingMessage } from 'node:http'
import { randomUUID } from 'node:crypto'
import { WebSocketServer, type WebSocket } from 'ws'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { MAX_MESSAGE_BYTES, encodeServerMessage, type ServerMessage } from '@grooveboard/shared'
import { createRealtime } from '../realtime/app'
import type { Sender } from '../realtime/sender'
import { MemoryStore } from '../store/memory'
import { DynamoStore, createTable } from '../store/dynamo'
import type { Store } from '../store/types'

export interface LocalServer {
  port: number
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

export async function startLocalServer({ port = 3001, store = new MemoryStore() as Store, quiet = true } = {}): Promise<LocalServer> {
  const sender = new SocketSender()
  const app = createRealtime({
    store, sender,
    config: { disabled: false, allowedOrigins: [], ipSalt: 'local' },
    log: quiet ? () => {} : e => console.log(JSON.stringify(e)),
  })
  const http = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('GrooveBoard realtime (local)\n')
  })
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
    close: () => new Promise<void>(resolve => {
      for (const ws of wss.clients) ws.terminate()
      wss.close()
      http.close(() => resolve())
    }),
  }
}

async function storeFromEnvironment(): Promise<Store> {
  const endpoint = process.env.DYNAMODB_ENDPOINT
  if (!endpoint) return new MemoryStore()
  const client = new DynamoDBClient({ endpoint, region: 'us-east-1', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } })
  const table = process.env.TABLE_NAME ?? 'grooveboard-local'
  await createTable(client, table).catch(() => {}) // already there from last time
  return new DynamoStore(client, table)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 3001)
  const store = await storeFromEnvironment()
  await startLocalServer({ port, store, quiet: false })
  console.log(`GrooveBoard realtime (local, ${store instanceof MemoryStore ? 'in memory' : 'DynamoDB Local'}) on ws://localhost:${port}`)
}
