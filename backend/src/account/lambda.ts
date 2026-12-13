// The Lambda behind the accounts API (an API Gateway HTTP API at api.<domain>). API
// Gateway checks the Cognito token on every route before this runs (infra/template.yaml,
// AccountAuthorizer), and passes the account's id in the token's claims. This turns
// those events into calls on the accounts app (app.ts), wired to DynamoDB and Cognito.

import { AdminDeleteUserCommand, CognitoIdentityProviderClient, UserNotFoundException } from '@aws-sdk/client-cognito-identity-provider'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoAccounts } from '../store/accounts'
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
  private client = new CognitoIdentityProviderClient({})
  constructor(private userPoolId: string) {}

  async deleteUser(user: string) {
    try {
      // A user pool signed in by email takes the account's id (`sub`) as its username.
      await this.client.send(new AdminDeleteUserCommand({ UserPoolId: this.userPoolId, Username: user }))
    } catch (err) {
      if (err instanceof UserNotFoundException || (err as { name?: string })?.name === 'UserNotFoundException') return
      throw err
    }
  }
}

function fromEnvironment(): Accounts {
  return createAccounts({
    store: new DynamoAccounts(new DynamoDBClient({}), required('TABLE_NAME')),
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
