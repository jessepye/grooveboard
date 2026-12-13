// The Store in DynamoDB: one on-demand table, keyed by `pk` and `sk`.
//
//   pk               sk                 what
//   B#<board>        M                  settings (title, pages, background), item and byte
//                                       counts, expiresAt (30 days after last open or change);
//                                       for a board an account made: keyHash (its creator
//                                       key's hash), ownerId, and trashedAt while in the trash
//   B#<board>        I#<page>#<item>    one item: its JSON in `j`, its update time in `u`
//   B#<board>        C#<connection>     someone on the board: name, color, page, expiresAt
//   C#<connection>   C                  a connection: its board, IP hash, rate-limit window
//   IP#<hash>        C#<connection>     counts connections per IP address
//
// Accounts keep their settings and boards lists in the same table, under U#<user>
// (accounts.ts). The index "owner" (ownerId → the board's M item, with its title and
// trashedAt) lists the boards an account made; only M items carry ownerId, so it holds
// nothing else, and only a title change or the trash writes to it.
//
// The trash: trashedAt set, expiresAt LIMITS.trashDays later, so TTL and the cleanup
// function delete it then like any expired board. "Delete forever" keeps the M item as a
// tombstone (trashedAt, no owner, expiresAt now) so the board can't be opened until TTL
// removes it, typically within a day or two, and the cleanup function the rest.
//
// Items have no expiry of their own. When a board's settings item expires (DynamoDB's
// TTL deletes it), the cleanup function sees that in the table's stream and deletes the
// rest of the board (cleanup/lambda.ts). Connection items expire on their own, in case
// a disconnect was missed.
//
// Why one item per stroke rather than one per page: DynamoDB items stop at 400 KB, and
// a busy page is bigger than that. Many small items also mean a change writes only what
// changed.

import {
  ConditionalCheckFailedException, CreateTableCommand, DescribeTableCommand,
  UpdateTimeToLiveCommand, type DynamoDBClient,
} from '@aws-sdk/client-dynamodb'
import {
  BatchWriteCommand, DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand,
  QueryCommand, UpdateCommand, type NativeAttributeValue,
} from '@aws-sdk/lib-dynamodb'
import { DEFAULT_META, LIMITS, type BoardMeta, type Item, type PagedItem } from '@grooveboard/shared'
import {
  CONNECTION_TTL_MS, DAY_MS, itemBytes,
  type AddResult, type BoardConnection, type BoardState, type ConnectionRecord, type OwnedBoard, type Presence, type Store,
} from './types'
import type { BoardLimits } from './memory'

type Row = Record<string, NativeAttributeValue>

const B = (board: string) => `B#${board}`
const C = (conn: string) => `C#${conn}`
const IP = (hash: string) => `IP#${hash}`
const I = (page: number, id: string) => `I#${page}#${id}`
const META = 'M'
/** The index of boards by owner (the template's GlobalSecondaryIndexes). */
export const OWNER_INDEX = 'owner'
const seconds = (ms: number) => Math.floor(ms / 1000)
const windowOf = (now: number) => Math.floor(now / (LIMITS.rateWindowSeconds * 1000))
const isConditionFailure = (err: unknown) =>
  err instanceof ConditionalCheckFailedException || (err as { name?: string })?.name === 'ConditionalCheckFailedException'

export class DynamoStore implements Store {
  private db: DynamoDBDocumentClient

  constructor(
    client: DynamoDBClient,
    private table: string,
    private limits: BoardLimits = { maxBoardItems: LIMITS.maxBoardItems, maxBoardBytes: LIMITS.maxBoardBytes },
  ) {
    this.db = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } })
  }

  // ─── connections ──────────────────────────────────────────────────────────

  async addConnection({ id, board, ipHash, now }: { id: string; board: string; ipHash: string; now: number }) {
    const expiresAt = seconds(now + CONNECTION_TTL_MS)
    await Promise.all([
      this.put({ pk: C(id), sk: 'C', board, ipHash, connectedAt: now, rw: windowOf(now), rc: 0, expiresAt }),
      this.put({ pk: B(board), sk: C(id), expiresAt }),
      this.put({ pk: IP(ipHash), sk: C(id), expiresAt }),
    ])
  }

  async removeConnection(id: string): Promise<ConnectionRecord | null> {
    const res = await this.db.send(new DeleteCommand({ TableName: this.table, Key: { pk: C(id), sk: 'C' }, ReturnValues: 'ALL_OLD' }))
    const row = res.Attributes
    if (!row) return null
    await Promise.all([
      this.delete({ pk: B(row.board), sk: C(id) }),
      this.delete({ pk: IP(row.ipHash), sk: C(id) }),
    ])
    return toConnection(row)
  }

  async useConnection(id: string, now: number) {
    const w = windowOf(now)
    const Key = { pk: C(id), sk: 'C' }
    try {
      // The usual case: same window, under the limit.
      const res = await this.db.send(new UpdateCommand({
        TableName: this.table, Key,
        UpdateExpression: 'SET rc = rc + :one',
        ConditionExpression: 'attribute_exists(pk) AND rw = :w AND rc < :max',
        ExpressionAttributeValues: { ':one': 1, ':w': w, ':max': LIMITS.maxMessagesPerWindow },
        ReturnValues: 'ALL_NEW',
      }))
      return { conn: toConnection(res.Attributes!), allowed: true }
    } catch (err) {
      if (!isConditionFailure(err)) throw err
    }
    try {
      // A new window starts its count again.
      const res = await this.db.send(new UpdateCommand({
        TableName: this.table, Key,
        UpdateExpression: 'SET rw = :w, rc = :one',
        ConditionExpression: 'attribute_exists(pk) AND rw < :w',
        ExpressionAttributeValues: { ':one': 1, ':w': w },
        ReturnValues: 'ALL_NEW',
        ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
      }))
      return { conn: toConnection(res.Attributes!), allowed: true }
    } catch (err) {
      if (!isConditionFailure(err)) throw err
      // The item came back with the failure only if the connection exists: over the limit.
      const old = (err as { Item?: Record<string, { S?: string; N?: string }> }).Item
      if (!old) return null
      return {
        allowed: false,
        conn: { id, board: old.board.S!, ipHash: old.ipHash.S!, connectedAt: Number(old.connectedAt.N) },
      }
    }
  }

  async setPresence(id: string, board: string, who: Presence) {
    const entries = Object.entries(who).filter(([, v]) => v !== undefined)
    await this.db.send(new UpdateCommand({
      TableName: this.table, Key: { pk: B(board), sk: C(id) },
      UpdateExpression: `SET ${entries.map((_, i) => `#k${i} = :v${i}`).join(', ')}`,
      ConditionExpression: 'attribute_exists(pk)',
      ExpressionAttributeNames: Object.fromEntries(entries.map(([k], i) => [`#k${i}`, k])),
      ExpressionAttributeValues: Object.fromEntries(entries.map(([, v], i) => [`:v${i}`, v])),
    })).catch(err => {
      if (!isConditionFailure(err)) throw err
    })
  }

  async setPage(id: string, board: string, page: number) {
    await this.db.send(new UpdateCommand({
      TableName: this.table, Key: { pk: B(board), sk: C(id) },
      UpdateExpression: 'SET #p = :p',
      ConditionExpression: 'attribute_exists(pk)',
      ExpressionAttributeNames: { '#p': 'page' },
      ExpressionAttributeValues: { ':p': page },
    })).catch(err => {
      if (!isConditionFailure(err)) throw err
    })
  }

  async listConnections(board: string, now: number): Promise<BoardConnection[]> {
    const rows = await this.query(B(board), 'C#', { consistent: true })
    return rows
      .filter(r => r.expiresAt > seconds(now))
      .map(r => {
        const id = String(r.sk).slice(2)
        if (!r.name) return { id }
        return {
          id, name: r.name, color: r.color,
          ...(typeof r.page === 'number' ? { page: r.page } : {}),
          ...(typeof r.seat === 'string' ? { seat: r.seat } : {}),
        }
      })
  }

  async countConnectionsFromIp(ipHash: string, now: number) {
    const rows = await this.query(IP(ipHash), 'C#', { projection: 'expiresAt' })
    return rows.filter(r => r.expiresAt > seconds(now)).length
  }

  // ─── boards ───────────────────────────────────────────────────────────────

  async getMeta(board: string): Promise<BoardMeta> {
    const res = await this.db.send(new GetCommand({ TableName: this.table, Key: { pk: B(board), sk: META }, ConsistentRead: true }))
    const r = res.Item ?? {}
    return {
      title: r.title ?? DEFAULT_META.title,
      pages: r.pages ?? DEFAULT_META.pages,
      background: r.background ?? DEFAULT_META.background,
    }
  }

  async setMeta(board: string, meta: Partial<BoardMeta>, now: number) {
    const entries = Object.entries(meta)
    try {
      await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { pk: B(board), sk: META },
        UpdateExpression: `SET ${entries.map((_, i) => `#k${i} = :v${i}`).join(', ')}, expiresAt = :exp, updatedAt = :now`,
        ConditionExpression: 'attribute_not_exists(trashedAt)',
        ExpressionAttributeNames: Object.fromEntries(entries.map(([k], i) => [`#k${i}`, k])),
        ExpressionAttributeValues: {
          ...Object.fromEntries(entries.map(([, v], i) => [`:v${i}`, v])),
          ':exp': retention(now), ':now': now,
        },
      }))
      return true
    } catch (err) {
      if (isConditionFailure(err)) return false
      throw err
    }
  }

  async openBoard(board: string, now: number, keyHash?: string): Promise<BoardState> {
    try {
      await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { pk: B(board), sk: META },
        UpdateExpression: 'SET expiresAt = :exp',
        ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(trashedAt)',
        ExpressionAttributeValues: { ':exp': retention(now) },
      }))
      return 'open'
    } catch (err) {
      if (!isConditionFailure(err)) throw err
    }
    // In the trash, or not started: a board with nothing on it has nothing to keep,
    // unless its creator is here to start it.
    if (await this.isTrashed(board)) return 'trashed'
    if (keyHash) {
      await this.db.send(new PutCommand({
        TableName: this.table,
        Item: { pk: B(board), sk: META, keyHash, expiresAt: retention(now) },
        ConditionExpression: 'attribute_not_exists(pk)',
      })).catch(err => {
        if (!isConditionFailure(err)) throw err // someone started it just now
      })
    }
    return 'open'
  }

  async addItems(board: string, page: number, items: Item[], now: number): Promise<AddResult> {
    const sizes = items.map(itemBytes)
    const bytes = sizes.reduce((a, s) => a + s, 0)
    // Count first, under a condition: the counts never pass the limits, even when
    // several people add at once.
    try {
      await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { pk: B(board), sk: META },
        UpdateExpression: 'ADD #items :n, #bytes :b SET expiresAt = :exp, updatedAt = :now',
        ConditionExpression: '(attribute_not_exists(#items) OR #items <= :maxItems) AND (attribute_not_exists(#bytes) OR #bytes <= :maxBytes) AND attribute_not_exists(trashedAt)',
        ExpressionAttributeNames: { '#items': 'items', '#bytes': 'bytes' },
        ExpressionAttributeValues: {
          ':n': items.length, ':b': bytes,
          ':maxItems': this.limits.maxBoardItems - items.length,
          ':maxBytes': this.limits.maxBoardBytes - bytes,
          ':exp': retention(now), ':now': now,
        },
      }))
    } catch (err) {
      if (!isConditionFailure(err)) throw err
      return { ok: false, reason: (await this.isTrashed(board)) ? 'board-deleted' : 'board-full' }
    }
    await this.batchWrite(items.map((item, i) => ({
      PutRequest: { Item: { pk: B(board), sk: I(page, item.id), j: JSON.stringify(item), u: item.u, sz: sizes[i] } },
    })))
    return { ok: true }
  }

  async updateItem(board: string, page: number, item: Item) {
    try {
      await this.db.send(new PutCommand({
        TableName: this.table,
        Item: { pk: B(board), sk: I(page, item.id), j: JSON.stringify(item), u: item.u, sz: itemBytes(item) },
        ConditionExpression: 'attribute_exists(pk) AND u <= :u',
        ExpressionAttributeValues: { ':u': item.u },
      }))
      return true
    } catch (err) {
      if (isConditionFailure(err)) return false
      throw err
    }
  }

  async deleteItems(board: string, page: number, ids: string[]) {
    const results = await Promise.all([...new Set(ids)].map(async id => {
      const res = await this.db.send(new DeleteCommand({ TableName: this.table, Key: { pk: B(board), sk: I(page, id) }, ReturnValues: 'ALL_OLD' }))
      return res.Attributes ? { id, sz: Number(res.Attributes.sz) || 0 } : null
    }))
    const deleted = results.filter(r => r !== null)
    await this.uncount(board, deleted.length, deleted.reduce((a, d) => a + d.sz, 0))
    return deleted.map(d => d.id)
  }

  async clearPage(board: string, page: number) {
    const rows = await this.query(B(board), `I#${page}#`, { projection: 'sk, sz', consistent: true })
    await this.batchWrite(rows.map(r => ({ DeleteRequest: { Key: { pk: B(board), sk: r.sk } } })))
    await this.uncount(board, rows.length, rows.reduce((a, r) => a + (Number(r.sz) || 0), 0))
    return rows.map(r => String(r.sk).slice(`I#${page}#`.length))
  }

  async loadItems(board: string): Promise<PagedItem[]> {
    const rows = await this.query(B(board), 'I#', { projection: 'sk, j', consistent: true })
    return rows.map(r => ({ page: Number(String(r.sk).split('#')[1]), item: JSON.parse(r.j) as Item }))
  }

  async deleteBoard(board: string) {
    const rows = await this.query(B(board), '', { projection: 'pk, sk' })
    await this.batchWrite(rows.map(r => ({ DeleteRequest: { Key: { pk: r.pk, sk: r.sk } } })))
  }

  // ─── ownership and the trash ──────────────────────────────────────────────

  async claimBoard(board: string, keyHash: string, owner: string, now: number) {
    return this.ifAllowed(new UpdateCommand({
      TableName: this.table, Key: { pk: B(board), sk: META },
      UpdateExpression: 'SET ownerId = :o, keyHash = if_not_exists(keyHash, :h), expiresAt = if_not_exists(expiresAt, :exp)',
      ConditionExpression: 'attribute_not_exists(trashedAt) AND (attribute_not_exists(pk) OR keyHash = :h) AND (attribute_not_exists(ownerId) OR ownerId = :o)',
      ExpressionAttributeValues: { ':o': owner, ':h': keyHash, ':exp': retention(now) },
    }))
  }

  async ownedBoards(owner: string): Promise<OwnedBoard[]> {
    const rows: Row[] = []
    let ExclusiveStartKey: Row | undefined
    do {
      const res = await this.db.send(new QueryCommand({
        TableName: this.table, IndexName: OWNER_INDEX,
        KeyConditionExpression: 'ownerId = :o',
        ExpressionAttributeValues: { ':o': owner },
        ExclusiveStartKey,
      }))
      rows.push(...(res.Items ?? []))
      ExclusiveStartKey = res.LastEvaluatedKey
    } while (ExclusiveStartKey)
    return rows
      .filter(r => r.sk === META && String(r.pk).startsWith('B#'))
      .map(r => ({
        id: String(r.pk).slice(2),
        title: r.title ?? DEFAULT_META.title,
        ...(r.trashedAt === undefined ? {} : { trashedAt: Number(r.trashedAt) }),
      }))
  }

  async trashBoard(board: string, owner: string, now: number) {
    return this.ifAllowed(new UpdateCommand({
      TableName: this.table, Key: { pk: B(board), sk: META },
      UpdateExpression: 'SET trashedAt = :now, expiresAt = :exp',
      ConditionExpression: 'ownerId = :o AND attribute_not_exists(trashedAt)',
      ExpressionAttributeValues: { ':o': owner, ':now': now, ':exp': seconds(now + LIMITS.trashDays * DAY_MS) },
    }))
  }

  async restoreBoard(board: string, owner: string, now: number) {
    return this.ifAllowed(new UpdateCommand({
      TableName: this.table, Key: { pk: B(board), sk: META },
      UpdateExpression: 'REMOVE trashedAt SET expiresAt = :exp',
      ConditionExpression: 'ownerId = :o AND attribute_exists(trashedAt)',
      ExpressionAttributeValues: { ':o': owner, ':exp': retention(now) },
    }))
  }

  async destroyBoard(board: string, owner: string, now: number): Promise<BoardState | null> {
    try {
      const res = await this.db.send(new UpdateCommand({
        TableName: this.table, Key: { pk: B(board), sk: META },
        UpdateExpression: 'SET trashedAt = if_not_exists(trashedAt, :now), expiresAt = :gone REMOVE ownerId, keyHash',
        ConditionExpression: 'ownerId = :o',
        ExpressionAttributeValues: { ':o': owner, ':now': now, ':gone': seconds(now) },
        ReturnValues: 'ALL_OLD',
      }))
      return res.Attributes?.trashedAt === undefined ? 'open' : 'trashed'
    } catch (err) {
      if (isConditionFailure(err)) return null
      throw err
    }
  }

  // ─── helpers ──────────────────────────────────────────────────────────────

  private async isTrashed(board: string) {
    const res = await this.db.send(new GetCommand({
      TableName: this.table, Key: { pk: B(board), sk: META }, ConsistentRead: true, ProjectionExpression: 'trashedAt',
    }))
    return res.Item?.trashedAt !== undefined
  }

  /** Runs a conditional update: true if the condition held. */
  private async ifAllowed(cmd: UpdateCommand) {
    try {
      await this.db.send(cmd)
      return true
    } catch (err) {
      if (isConditionFailure(err)) return false
      throw err
    }
  }

  private async uncount(board: string, n: number, bytes: number) {
    if (n === 0) return
    await this.db.send(new UpdateCommand({
      TableName: this.table, Key: { pk: B(board), sk: META },
      UpdateExpression: 'ADD #items :n, #bytes :b',
      ConditionExpression: 'attribute_exists(pk)',
      ExpressionAttributeNames: { '#items': 'items', '#bytes': 'bytes' },
      ExpressionAttributeValues: { ':n': -n, ':b': -bytes },
    })).catch(err => {
      if (!isConditionFailure(err)) throw err
    })
  }

  private put(Item: Row) {
    return this.db.send(new PutCommand({ TableName: this.table, Item }))
  }

  private delete(Key: Row) {
    return this.db.send(new DeleteCommand({ TableName: this.table, Key }))
  }

  private async query(pk: string, skPrefix: string, opts: { projection?: string; consistent?: boolean } = {}) {
    const rows: Row[] = []
    let ExclusiveStartKey: Row | undefined
    const names: Record<string, string> = {}
    const projection = opts.projection?.split(',').map(s => s.trim()).map(a => {
      names[`#${a}`] = a
      return `#${a}`
    }).join(', ')
    do {
      const res = await this.db.send(new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: skPrefix ? 'pk = :pk AND begins_with(sk, :sk)' : 'pk = :pk',
        ExpressionAttributeValues: skPrefix ? { ':pk': pk, ':sk': skPrefix } : { ':pk': pk },
        ...(projection ? { ProjectionExpression: projection, ExpressionAttributeNames: names } : {}),
        ConsistentRead: opts.consistent ?? false,
        ExclusiveStartKey,
      }))
      rows.push(...(res.Items ?? []))
      ExclusiveStartKey = res.LastEvaluatedKey
    } while (ExclusiveStartKey)
    return rows
  }

  /** BatchWriteItem takes 25 requests at a time and may hand some back: retry those. */
  private async batchWrite(requests: NonNullable<ConstructorParameters<typeof BatchWriteCommand>[0]['RequestItems']>[string]) {
    const groups: (typeof requests)[] = []
    for (let i = 0; i < requests.length; i += 25) groups.push(requests.slice(i, i + 25))
    // A few groups at a time keeps a big clear quick without a burst of throttling.
    for (let i = 0; i < groups.length; i += 8) {
      await Promise.all(groups.slice(i, i + 8).map(async group => {
        let pending = group
        for (let attempt = 0; pending.length; attempt++) {
          if (attempt > 0) await new Promise(r => setTimeout(r, Math.min(1000, 50 * 2 ** attempt)))
          if (attempt > 8) throw new Error(`DynamoDB kept ${pending.length} writes unprocessed`)
          const res = await this.db.send(new BatchWriteCommand({ RequestItems: { [this.table]: pending } }))
          pending = res.UnprocessedItems?.[this.table] ?? []
        }
      }))
    }
  }
}

const retention = (now: number) => seconds(now + LIMITS.retentionDays * DAY_MS)

function toConnection(row: Row): ConnectionRecord {
  return { id: String(row.pk).slice(2), board: row.board, ipHash: row.ipHash, connectedAt: Number(row.connectedAt) }
}

/** Creates the table as the SAM template does (for tests and local development). */
export async function createTable(client: DynamoDBClient, table: string) {
  await client.send(new CreateTableCommand({
    TableName: table,
    BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [
      { AttributeName: 'pk', AttributeType: 'S' }, { AttributeName: 'sk', AttributeType: 'S' },
      { AttributeName: 'ownerId', AttributeType: 'S' },
    ],
    KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
    GlobalSecondaryIndexes: [{
      IndexName: OWNER_INDEX,
      KeySchema: [{ AttributeName: 'ownerId', KeyType: 'HASH' }],
      Projection: { ProjectionType: 'INCLUDE', NonKeyAttributes: ['title', 'trashedAt'] },
    }],
  }))
  for (let i = 0; i < 50; i++) {
    const { Table } = await client.send(new DescribeTableCommand({ TableName: table }))
    if (Table?.TableStatus === 'ACTIVE') break
    await new Promise(r => setTimeout(r, 100))
  }
  await client.send(new UpdateTimeToLiveCommand({
    TableName: table, TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
  })).catch(() => {}) // DynamoDB Local accepts this; nothing depends on it locally
}
