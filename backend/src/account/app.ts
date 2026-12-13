// The accounts API: a signed-in person's settings, list of boards, and the boards they
// made, with the trash (the routes are listed at the top of shared/src/account.ts).
// Written against stores, an Identity and endBoard so the same code runs in Lambda
// (behind an API Gateway HTTP API that checks Cognito's tokens before anything runs) and
// locally (the dev server checks its own).
//
// Deleting a board (to the trash, or for good) ends everyone's connection to it at once
// (endBoard, realtime/app.ts). Deleting the account deletes every board it made, for good.
//
// Every request arrives with the account's id already proven (`user`): this code never
// sees a password or a token. What a browser sends is checked in shared/ first.

import {
  isBoardId, parseBoardsBody, parseClaimsBody, parsePrefsBody, trashEndsAt,
  type AccountData, type TrashedBoard,
} from '@grooveboard/shared'
import type { AccountStore } from '../store/accounts'
import { hashCreatorKey, type Store } from '../store/types'

export interface AccountRequest {
  method: string
  path: string
  /** The account's id (Cognito's `sub`), or null if the request had no valid token. */
  user: string | null
  body?: string | null
}

export interface AccountResponse {
  status: number
  body?: unknown
}

/** Where the accounts themselves (email, password) live: Cognito, or the dev server's stand-in. */
export interface Identity {
  deleteUser(user: string): Promise<void>
}

/** The boards' side of ownership: claiming, the trash, deleting for good. */
export type BoardOwnership = Pick<Store, 'claimBoard' | 'ownedBoards' | 'trashBoard' | 'restoreBoard' | 'destroyBoard'>

export interface AccountsDeps {
  store: AccountStore
  boards: BoardOwnership
  /** Ends everyone's connection to a board that was just deleted (realtime/app.ts endBoard). */
  endBoard(board: string): Promise<void>
  identity: Identity
  now?: () => number
  log?: (entry: Record<string, unknown>) => void
}

/** Far more than any request needs (100 boards are ~15 KB). */
const MAX_BODY_CHARS = 64 * 1024

const BOARD_PATH = /^\/me\/boards\/([^/]+)(\/trash|\/restore)?$/
const TRASH_PATH = /^\/me\/trash\/([^/]+)$/
/** Boards deleted at once when an account goes (DynamoDB writes in flight). */
const AT_ONCE = 25

export function createAccounts({ store, boards, endBoard, identity, now = Date.now, log = defaultLog }: AccountsDeps) {
  const invalid = (message: string): AccountResponse => ({ status: 400, body: { error: 'invalid', message } })
  const notYours: AccountResponse = { status: 404, body: { error: 'not-found', message: 'That board isn’t one of yours, or isn’t there.' } }

  /** Ends the connections to a deleted board; a failure there doesn't undo the delete. */
  async function end(board: string) {
    await endBoard(board).catch(err => log({ event: 'end-board-failed', error: String(err) }))
  }

  async function read(user: string): Promise<AccountData> {
    const [rows, owned] = await Promise.all([store.get(user), boards.ownedBoards(user)])
    const trash: TrashedBoard[] = owned
      .filter((b): b is TrashedBoard => b.trashedAt !== undefined)
      .filter(b => trashEndsAt(b) > now()) // past its time: TTL removes it soon
      .map(({ id, title, trashedAt }) => ({ id, title, trashedAt }))
      .sort((a, b) => b.trashedAt - a.trashedAt)
    return { ...rows, owned: owned.filter(b => b.trashedAt === undefined).map(b => b.id), trash }
  }

  async function deleteAll(user: string) {
    const owned = await boards.ownedBoards(user)
    for (let i = 0; i < owned.length; i += AT_ONCE) {
      await Promise.all(owned.slice(i, i + AT_ONCE).map(async b => {
        if ((await boards.destroyBoard(b.id, user, now())) === 'open') await end(b.id)
      }))
    }
    return owned.length
  }

  function json(body: string | null | undefined): { ok: true; value: unknown } | { ok: false } {
    if (!body || body.length > MAX_BODY_CHARS) return { ok: false }
    try {
      return { ok: true, value: JSON.parse(body) }
    } catch {
      return { ok: false }
    }
  }

  async function route({ method, path, user, body }: AccountRequest): Promise<AccountResponse> {
    if (!user) return { status: 401, body: { error: 'signed-out', message: 'Sign in first.' } }
    const p = path.replace(/\/+$/, '')

    if (p === '/me') {
      if (method === 'GET') return { status: 200, body: await read(user) }
      if (method === 'DELETE') {
        // The boards and data first: if Cognito then fails, the account is still there
        // to try again.
        const deleted = await deleteAll(user)
        await store.deleteAccount(user)
        await identity.deleteUser(user)
        log({ event: 'account-deleted', boards: deleted })
        return { status: 204 }
      }
      return { status: 405 }
    }

    if (p === '/me/prefs') {
      if (method !== 'PUT') return { status: 405 }
      const data = json(body)
      if (!data.ok) return invalid('the body must be JSON')
      const prefs = parsePrefsBody(data.value)
      if (!prefs.ok) return invalid(prefs.error)
      await store.setPrefs(user, prefs.value, now())
      return { status: 204 }
    }

    if (p === '/me/boards') {
      if (method !== 'POST') return { status: 405 }
      const data = json(body)
      if (!data.ok) return invalid('the body must be JSON')
      const boards = parseBoardsBody(data.value, now())
      if (!boards.ok) return invalid(boards.error)
      await store.saveBoards(user, boards.value)
      return { status: 204 }
    }

    if (p === '/me/claims') {
      if (method !== 'POST') return { status: 405 }
      const data = json(body)
      if (!data.ok) return invalid('the body must be JSON')
      const claims = parseClaimsBody(data.value)
      if (!claims.ok) return invalid(claims.error)
      const won = await Promise.all(claims.value.map(c => boards.claimBoard(c.board, hashCreatorKey(c.key), user, now())))
      const owned = claims.value.filter((_, i) => won[i]).map(c => c.board)
      log({ event: 'claimed', boards: owned.length, refused: claims.value.length - owned.length })
      return { status: 200, body: { owned } }
    }

    const m = BOARD_PATH.exec(p)
    if (m) {
      const id = decodeURIComponent(m[1]).toLowerCase()
      if (!isBoardId(id)) return invalid('not a board id')
      if (!m[2]) {
        if (method !== 'DELETE') return { status: 405 }
        await store.forgetBoard(user, id)
        return { status: 204 }
      }
      if (method !== 'POST') return { status: 405 }
      if (m[2] === '/trash') {
        if (!(await boards.trashBoard(id, user, now()))) return notYours
        await end(id)
        log({ event: 'board-trashed' })
        return { status: 204 }
      }
      if (!(await boards.restoreBoard(id, user, now()))) return notYours
      log({ event: 'board-restored' })
      return { status: 204 }
    }

    const t = TRASH_PATH.exec(p)
    if (t) {
      if (method !== 'DELETE') return { status: 405 }
      const id = decodeURIComponent(t[1]).toLowerCase()
      if (!isBoardId(id)) return invalid('not a board id')
      const was = await boards.destroyBoard(id, user, now())
      if (!was) return notYours
      if (was === 'open') await end(id)
      log({ event: 'board-deleted' })
      return { status: 204 }
    }

    return { status: 404 }
  }

  return {
    async handle(req: AccountRequest): Promise<AccountResponse> {
      const res = await route(req)
      if (res.status >= 400) log({ event: 'refused', method: req.method, path: req.path.replace(/[0-9a-f-]{36}/gi, '<id>'), status: res.status })
      return res
    },
  }
}

export type Accounts = ReturnType<typeof createAccounts>

const defaultLog = (entry: Record<string, unknown>) => console.log(JSON.stringify(entry))
