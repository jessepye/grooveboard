// The accounts API: a signed-in person's settings and list of boards (the routes are
// listed at the top of shared/src/account.ts). Written against an AccountStore and an
// Identity so the same code runs in Lambda (behind an API Gateway HTTP API that checks
// Cognito's tokens before anything runs) and locally (the dev server checks its own).
//
// Every request arrives with the account's id already proven (`user`): this code never
// sees a password or a token. What a browser sends is checked in shared/ first.

import { isBoardId, parseBoardsBody, parsePrefsBody } from '@grooveboard/shared'
import type { AccountStore } from '../store/accounts'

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

export interface AccountsDeps {
  store: AccountStore
  identity: Identity
  now?: () => number
  log?: (entry: Record<string, unknown>) => void
}

/** Far more than any request needs (100 boards are ~15 KB). */
const MAX_BODY_CHARS = 64 * 1024

const BOARD_PATH = /^\/me\/boards\/([^/]+)$/

export function createAccounts({ store, identity, now = Date.now, log = defaultLog }: AccountsDeps) {
  const invalid = (message: string): AccountResponse => ({ status: 400, body: { error: 'invalid', message } })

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
      if (method === 'GET') return { status: 200, body: await store.get(user) }
      if (method === 'DELETE') {
        // The data first: if Cognito then fails, the account is still there to try again.
        await store.deleteAccount(user)
        await identity.deleteUser(user)
        log({ event: 'account-deleted' })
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

    const m = BOARD_PATH.exec(p)
    if (m) {
      if (method !== 'DELETE') return { status: 405 }
      const id = decodeURIComponent(m[1])
      if (!isBoardId(id)) return invalid('not a board id')
      await store.forgetBoard(user, id.toLowerCase())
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
