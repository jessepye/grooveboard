// The Lambda behind the accounts API (an API Gateway HTTP API at api.<domain>). API
// Gateway checks the Cognito token on every route before this runs (infra/template.yaml,
// AccountAuthorizer), and passes the account's id in the token's claims. This turns
// those events into calls on the accounts app (app.ts), wired to DynamoDB, Cognito, and
// the WebSocket API's @connections API (to close connections to a deleted board).

import {
  AdminDeleteUserCommand, CognitoIdentityProviderClient, ListUsersCommand, UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { endBoard } from '../realtime/app'
import { ApiGatewaySender } from '../realtime/sender'
import { DynamoAccounts } from '../store/accounts'
import { DynamoStore } from '../store/dynamo'
import { createAccounts, type Accounts, type Identity } from './app'

/** The parts of an HTTP API (payload 2.0) event this reads. */
export interface HttpEvent {
  rawPath?: string
  body?: string | null
  isBase64Encoded?: boolean
  requestContext: {
    http?: { method?: string }
    authorizer?: { jwt?: { claims?: Record<string, string | number | boolean | string[] | undefined> } }
  }
}

export interface HttpResult {
  statusCode: number
  headers: Record<string, string>
  body?: string
}

export function createHandler(app: Accounts) {
  return async (event: HttpEvent): Promise<HttpResult> => {
    const sub = event.requestContext.authorizer?.jwt?.claims?.sub
    const body = event.body && event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body
    const res = await app.handle({
      method: event.requestContext.http?.method ?? 'GET',
      path: event.rawPath ?? '/',
      user: typeof sub === 'string' && sub ? sub : null,
      body,
    })
    return {
      statusCode: res.status,
      // Answers are about one person: never kept by a browser or anything in between.
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      ...(res.body === undefined ? {} : { body: JSON.stringify(res.body) }),
    }
  }
}

export class CognitoIdentity implements Identity {
  constructor(
    private userPoolId: string,
    private client: Pick<CognitoIdentityProviderClient, 'send'> = new CognitoIdentityProviderClient({}),
  ) {}

  async deleteUser(user: string) {
    // An account made with an email and password has its id (`sub`) as its username.
    if (await this.deleteByName(user)) return
    // One made by signing in with Google is named "Google_<Google's id>": find it by its id.
    const found = await this.client.send(new ListUsersCommand({ UserPoolId: this.userPoolId, Filter: `sub = "${user.replace(/["\\]/g, '')}"`, Limit: 1 }))
    for (const u of found.Users ?? []) if (u.Username) await this.deleteByName(u.Username)
  }

  /** False if there's no such user (deleted already, or named differently). */
  private async deleteByName(username: string): Promise<boolean> {
    try {
      await this.client.send(new AdminDeleteUserCommand({ UserPoolId: this.userPoolId, Username: username }))
      return true
    } catch (err) {
      if (err instanceof UserNotFoundException || (err as { name?: string })?.name === 'UserNotFoundException') return false
      throw err
    }
  }
}

function fromEnvironment(): Accounts {
  const db = new DynamoDBClient({})
  const boards = new DynamoStore(db, required('TABLE_NAME'))
  const sender = new ApiGatewaySender(required('WS_MANAGEMENT_ENDPOINT'))
  return createAccounts({
    store: new DynamoAccounts(db, required('TABLE_NAME')),
    boards,
    endBoard: board => endBoard({ store: boards, sender }, board),
    identity: new CognitoIdentity(required('USER_POOL_ID')),
  })
}

function required(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is not set`)
  return v
}

let app: Accounts | undefined
export const handler = (event: HttpEvent) => createHandler((app ??= fromEnvironment()))(event)
