// What accounts keep: each account's settings and its list of boards (shared/src/account.ts).
// Two implementations pass the same tests (accounts.contract.ts): in memory for local
// development, and DynamoDB, in the boards' table:
//
//   pk          sk           what
//   U#<user>    A            settings (`prefs`, when they were saved) and `n`, the boards counted
//   U#<user>    B#<board>    a board on the list: `title`, `openedAt`
//
// <user> is the account's id from Cognito (the token's `sub`). Nothing here expires: the
// list goes when the account is deleted. A board on the list can still have expired
// (boards go 30 days after anyone last opened them); the list only remembers it.

import {
  ConditionalCheckFailedException, type DynamoDBClient,
} from '@aws-sdk/client-dynamodb'
import {
  BatchWriteCommand, DeleteCommand, DynamoDBDocumentClient, PutCommand, QueryCommand, UpdateCommand,
  type NativeAttributeValue,
} from '@aws-sdk/lib-dynamodb'
import { LIMITS, byOpenedAt, checkPrefs, type AccountData, type SavedBoard, type UserPrefs } from '@grooveboard/shared'

/** What the account's own rows hold (the boards it owns are the boards' own: Store.ownedBoards). */
export type AccountRows = Pick<AccountData, 'prefs' | 'boards'>

export interface AccountStore {
  /** Settings (null until first saved) and boards, newest first. Empty for a new account. */
  get(user: string): Promise<AccountRows>
  setPrefs(user: string, prefs: UserPrefs, now: number): Promise<void>
  /** Adds boards to the list, or updates those it has where the given copy was opened
   * later. When the list passes its limit, the boards opened longest ago go. */
  saveBoards(user: string, boards: SavedBoard[]): Promise<void>
  /** Takes a board off the list. The board itself stays. */
  forgetBoard(user: string, board: string): Promise<void>
  /** Forgets everything the account kept. */
  deleteAccount(user: string): Promise<void>
}

// ─── in memory ────────────────────────────────────────────────────────────────

export class MemoryAccounts implements AccountStore {
  private accounts = new Map<string, { prefs: UserPrefs | null; boards: Map<string, SavedBoard> }>()

  constructor(private maxBoards: number = LIMITS.maxAccountBoards) {}

  private account(user: string) {
    let a = this.accounts.get(user)
    if (!a) this.accounts.set(user, (a = { prefs: null, boards: new Map() }))
    return a
  }

  async get(user: string): Promise<AccountRows> {
    const a = this.accounts.get(user)
    return { prefs: a?.prefs ? { ...a.prefs } : null, boards: a ? [...a.boards.values()].map(b => ({ ...b })).sort(byOpenedAt) : [] }
  }

  async setPrefs(user: string, prefs: UserPrefs) {
    this.account(user).prefs = { ...prefs }
  }

  async saveBoards(user: string, boards: SavedBoard[]) {
    const { boards: list } = this.account(user)
    for (const b of boards) {
      const had = list.get(b.id)
      if (!had || had.openedAt < b.openedAt) list.set(b.id, { ...b })
    }
    if (list.size > this.maxBoards) {
      for (const old of [...list.values()].sort(byOpenedAt).slice(this.maxBoards)) list.delete(old.id)
    }
  }

  async forgetBoard(user: string, board: string) {
    this.accounts.get(user)?.boards.delete(board)
  }

  async deleteAccount(user: string) {
    this.accounts.delete(user)
  }
}

// ─── DynamoDB ─────────────────────────────────────────────────────────────────

type Row = Record<string, NativeAttributeValue>
const U = (user: string) => `U#${user}`
const B = (board: string) => `B#${board}`
const ACCOUNT = 'A'
const isConditionFailure = (err: unknown) =>
  err instanceof ConditionalCheckFailedException || (err as { name?: string })?.name === 'ConditionalCheckFailedException'

export class DynamoAccounts implements AccountStore {
  private db: DynamoDBDocumentClient

  constructor(client: DynamoDBClient, private table: string, private maxBoards: number = LIMITS.maxAccountBoards) {
    this.db = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } })
  }

  async get(user: string): Promise<AccountRows> {
    const rows = await this.rows(user)
    const account = rows.find(r => r.sk === ACCOUNT)
    const boards = rows.filter(r => String(r.sk).startsWith('B#')).map(toBoard).sort(byOpenedAt)
    return { prefs: account?.prefs ? checkPrefs(account.prefs) : null, boards }
  }

  async setPrefs(user: string, prefs: UserPrefs, now: number) {
    await this.db.send(new UpdateCommand({
      TableName: this.table, Key: { pk: U(user), sk: ACCOUNT },
      UpdateExpression: 'SET prefs = :p, prefsAt = :now',
      ExpressionAttributeValues: { ':p': prefs, ':now': now },
    }))
  }

  async saveBoards(user: string, boards: SavedBoard[]) {
    // A board is written only if it is new to the list or opened later than the copy
    // there; new ones are counted, so a full list is noticed without reading it.
    const added = await Promise.all(boards.map(async b => {
      try {
        const res = await this.db.send(new PutCommand({
          TableName: this.table,
          Item: { pk: U(user), sk: B(b.id), title: b.title, openedAt: b.openedAt },
          ConditionExpression: 'attribute_not_exists(sk) OR openedAt < :at',
          ExpressionAttributeValues: { ':at': b.openedAt },
          ReturnValues: 'ALL_OLD',
        }))
        return res.Attributes ? 0 : 1
      } catch (err) {
        if (isConditionFailure(err)) return 0 // the list has a newer copy
        throw err
      }
    }))
    const n = added.reduce<number>((a, b) => a + b, 0)
    if (n === 0) return
    const res = await this.db.send(new UpdateCommand({
      TableName: this.table, Key: { pk: U(user), sk: ACCOUNT },
      UpdateExpression: 'ADD n :n', ExpressionAttributeValues: { ':n': n }, ReturnValues: 'UPDATED_NEW',
    }))
    if (Number(res.Attributes?.n) > this.maxBoards) await this.trim(user)
  }

  /** Deletes the boards opened longest ago, down to the limit, and counts the list again
   * (two browsers adding the same board at once can each count it). */
  private async trim(user: string) {
    const boards = (await this.rows(user)).filter(r => String(r.sk).startsWith('B#')).map(toBoard).sort(byOpenedAt)
    const old = boards.slice(this.maxBoards)
    await this.deleteKeys(old.map(b => ({ pk: U(user), sk: B(b.id) })))
    await this.db.send(new UpdateCommand({
      TableName: this.table, Key: { pk: U(user), sk: ACCOUNT },
      UpdateExpression: 'SET n = :n', ExpressionAttributeValues: { ':n': boards.length - old.length },
    }))
  }

  async forgetBoard(user: string, board: string) {
    const res = await this.db.send(new DeleteCommand({ TableName: this.table, Key: { pk: U(user), sk: B(board) }, ReturnValues: 'ALL_OLD' }))
    if (!res.Attributes) return
    await this.db.send(new UpdateCommand({
      TableName: this.table, Key: { pk: U(user), sk: ACCOUNT },
      UpdateExpression: 'ADD n :n', ExpressionAttributeValues: { ':n': -1 },
    }))
  }

  async deleteAccount(user: string) {
    const rows = await this.rows(user, 'pk, sk')
    await this.deleteKeys(rows.map(r => ({ pk: r.pk, sk: r.sk })))
  }

  private async rows(user: string, projection?: string): Promise<Row[]> {
    const out: Row[] = []
    let start: Row | undefined
    do {
      const res = await this.db.send(new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': U(user) },
        ProjectionExpression: projection,
        ExclusiveStartKey: start,
      }))
      out.push(...(res.Items ?? []))
      start = res.LastEvaluatedKey
    } while (start)
    return out
  }

  private async deleteKeys(keys: Row[]) {
    for (let i = 0; i < keys.length; i += 25) {
      let requests: Record<string, Row[]> | undefined = {
        [this.table]: keys.slice(i, i + 25).map(Key => ({ DeleteRequest: { Key } })),
      }
      for (let tries = 0; requests && Object.keys(requests).length && tries < 8; tries++) {
        if (tries) await new Promise(r => setTimeout(r, 50 * 2 ** tries))
        const res = await this.db.send(new BatchWriteCommand({ RequestItems: requests }))
        requests = res.UnprocessedItems as Record<string, Row[]> | undefined
      }
    }
  }
}

const toBoard = (r: Row): SavedBoard => ({ id: String(r.sk).slice(2), title: String(r.title ?? ''), openedAt: Number(r.openedAt) })
