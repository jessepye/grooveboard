// The Lambda behind API Gateway's WebSocket API: one function for all three routes
// ($connect, $disconnect, $default). It turns API Gateway's events into calls on the
// realtime app (app.ts), wired to DynamoDB and API Gateway's @connections API.

import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { createRealtime, type Realtime } from './app'
import { ApiGatewaySender } from './sender'
import { DynamoStore } from '../store/dynamo'

interface WebSocketEvent {
  requestContext: { routeKey?: string; connectionId?: string; identity?: { sourceIp?: string } }
  queryStringParameters?: Record<string, string | undefined> | null
  headers?: Record<string, string | undefined> | null
  body?: string | null
}

const header = (headers: WebSocketEvent['headers'], name: string) =>
  Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === name)?.[1]

export function createHandler(app: Realtime) {
  return async (event: WebSocketEvent): Promise<{ statusCode: number }> => {
    const { routeKey, connectionId = '' } = event.requestContext
    switch (routeKey) {
      case '$connect': {
        const { status } = await app.onConnect({
          connectionId,
          board: event.queryStringParameters?.board,
          origin: header(event.headers, 'origin'),
          ip: event.requestContext.identity?.sourceIp,
        })
        return { statusCode: status }
      }
      case '$disconnect':
        await app.onDisconnect({ connectionId })
        return { statusCode: 200 }
      default:
        await app.onMessage({ connectionId, body: event.body ?? '' })
        return { statusCode: 200 }
    }
  }
}

function fromEnvironment(): Realtime {
  const env = process.env
  return createRealtime({
    store: new DynamoStore(new DynamoDBClient({}), required('TABLE_NAME')),
    sender: new ApiGatewaySender(required('WS_MANAGEMENT_ENDPOINT')),
    config: {
      disabled: env.REALTIME_DISABLED === '1',
      allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean),
      ipSalt: env.IP_SALT ?? '',
    },
  })
}

function required(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is not set`)
  return v
}

let app: Realtime | undefined
export const handler = (event: WebSocketEvent) => createHandler((app ??= fromEnvironment()))(event)
