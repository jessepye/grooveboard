// Board addresses: https://grooveboard.online/b/<board uuid>. Opening "/" starts a new
// board. CloudFront serves index.html for /b/… paths (infra/template.yaml).

import { isBoardId, newBoardId } from '@grooveboard/shared'

export function boardIdFromPath(pathname: string): string | null {
  const m = /^\/b\/([^/]+)\/?$/.exec(pathname)
  return m && isBoardId(m[1]) ? m[1].toLowerCase() : null
}

export const boardPath = (id: string) => `/b/${id}`

export const boardUrl = (id: string) => `${window.location.origin}${boardPath(id)}`

/** The board in the address bar; starts a new board (and puts it in the address bar)
 * when there is none. */
export function ensureBoardId(): string {
  const id = boardIdFromPath(window.location.pathname)
  if (id) return id
  const fresh = newBoardId()
  window.history.replaceState(null, '', boardPath(fresh))
  return fresh
}
