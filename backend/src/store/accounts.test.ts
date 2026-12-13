// The AccountStore contract, in memory always and on DynamoDB Local when
// DYNAMODB_ENDPOINT is set (see dynamo.test.ts).

import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoAccounts, MemoryAccounts } from './accounts'
import { accountsContract } from './accounts.contract'
import { createTable } from './dynamo'

accountsContract('MemoryAccounts', max => new MemoryAccounts(max))

const endpoint = process.env.DYNAMODB_ENDPOINT
if (endpoint) {
  const client = new DynamoDBClient({
    endpoint,
    region: 'us-east-1',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  })
  const table = `grooveboard-accounts-test-${Date.now()}`
  let ready: Promise<void> | null = null
  accountsContract('DynamoAccounts', async max => {
    ready ??= createTable(client, table)
    await ready
    return new DynamoAccounts(client, table, max)
  })
}
