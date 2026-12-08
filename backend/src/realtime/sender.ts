// How the realtime app talks back to browsers. In AWS that's API Gateway's
// @connections API; locally it's the open WebSocket (local/server.ts).

import { ApiGatewayManagementApiClient, DeleteConnectionCommand, PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi'
import { encodeServerMessage, type ServerMessage } from '@grooveboard/shared'

export interface Sender {
  /** 'gone' means the browser has disconnected; forget the connection. */
  send(connectionId: string, msg: ServerMessage): Promise<'ok' | 'gone'>
  close(connectionId: string): Promise<void>
}

const isGone = (err: unknown) =>
  (err as { name?: string })?.name === 'GoneException' ||
  (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 410

export class ApiGatewaySender implements Sender {
  private client: ApiGatewayManagementApiClient

  /** `endpoint`: https://{api-id}.execute-api.{region}.amazonaws.com/{stage} */
  constructor(endpoint: string, client?: ApiGatewayManagementApiClient) {
    this.client = client ?? new ApiGatewayManagementApiClient({ endpoint })
  }

  async send(connectionId: string, msg: ServerMessage) {
    try {
      await this.client.send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: encodeServerMessage(msg) }))
      return 'ok' as const
    } catch (err) {
      if (isGone(err)) return 'gone' as const
      throw err
    }
  }

  async close(connectionId: string) {
    try {
      await this.client.send(new DeleteConnectionCommand({ ConnectionId: connectionId }))
    } catch (err) {
      if (!isGone(err)) throw err
    }
  }
}
