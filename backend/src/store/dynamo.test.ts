// Runs the Store contract against DynamoDB Local when DYNAMODB_ENDPOINT is set
// (CI starts one as a service container; locally:
//   docker run -d -p 8000:8000 amazon/dynamodb-local
//   DYNAMODB_ENDPOINT=http://localhost:8000 npm test -w backend
// ). Without it these tests are skipped.

import { describe, it } from 'vitest'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoStore, createTable } from './dynamo'
import { storeContract } from './store.contract'

const endpoint = process.env.DYNAMODB_ENDPOINT

if (endpoint) {
  const client = new DynamoDBClient({
    endpoint,
    region: 'us-east-1',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  })
  const table = `grooveboard-test-${Date.now()}`
  let ready: Promise<void> | null = null
  storeContract('DynamoStore', async () => {
    ready ??= createTable(client, table)
    await ready
    return new DynamoStore(client, table)
  })
} else {
  describe('DynamoStore', () => {
    it.skip('needs DYNAMODB_ENDPOINT (DynamoDB Local) to run', () => {})
  })
}
