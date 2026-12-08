import { describe, expect, it, vi } from 'vitest'
import { createCleanup, type StreamEvent } from './lambda'

const ttlRemoval = (pk: string, sk: string) => ({
  eventName: 'REMOVE',
  userIdentity: { type: 'Service', principalId: 'dynamodb.amazonaws.com' },
  dynamodb: { Keys: { pk: { S: pk }, sk: { S: sk } } },
})

describe('retention cleanup', () => {
  it('deletes the rest of a board when DynamoDB expires its settings item', async () => {
    const deleteBoard = vi.fn(async () => {})
    const event: StreamEvent = {
      Records: [
        ttlRemoval('B#6f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d', 'M'),
        ttlRemoval('B#7f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d', 'M'),
      ],
    }
    await createCleanup({ deleteBoard }, () => {})(event)
    expect(deleteBoard.mock.calls).toEqual([
      ['6f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d'],
      ['7f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d'],
    ])
  })

  it('ignores everything else: other items, and deletions people made', async () => {
    const deleteBoard = vi.fn(async () => {})
    await createCleanup({ deleteBoard }, () => {})({
      Records: [
        ttlRemoval('C#abc', 'C'), // an expired connection
        ttlRemoval('B#6f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d', 'I#0#abcdef'),
        { eventName: 'REMOVE', dynamodb: { Keys: { pk: { S: 'B#6f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d' }, sk: { S: 'M' } } } },
        { eventName: 'INSERT', dynamodb: { Keys: { pk: { S: 'B#x' }, sk: { S: 'M' } } } },
      ],
    })
    expect(deleteBoard).not.toHaveBeenCalled()
  })
})
