// Addresses: / is the landing page, /new starts a board, and
// https://grooveboard.online/b/<board uuid> opens that board. /signed-in is where Google
// sign-in comes back to (the landing page finishes it). Any other path shows the
// landing page. CloudFront serves index.html for all of them (infra/template.yaml).

import { isBoardId, newBoardId } from '@grooveboard/shared'
import { creatorKeys } from './creatorKeys'

export type Route = { kind: 'home' } | { kind: 'board'; id: string }

export const HOME_PATH = '/'
export const NEW_BOARD_PATH = '/new'
/** Where Google sign-in comes back to (infra/template.yaml, the client's CallbackURLs). */
export const SIGNED_IN_PATH = '/signed-in'

export const isSignInReturn = () => window.location.pathname === SIGNED_IN_PATH

export function boardIdFromPath(pathname: string): string | null {
  const m = /^\/b\/([^/]+)\/?$/.exec(pathname)
  return m && isBoardId(m[1]) ? m[1].toLowerCase() : null
}

export const boardPath = (id: string) => `/b/${id}`

export const boardUrl = (id: string) => `${window.location.origin}${boardPath(id)}`

const isNewBoardPath = (pathname: string) => /^\/new\/?$/.test(pathname)

interface LinkClick {
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  button: number
  preventDefault(): void
}

/** A link's click handler that goes there without reloading the page. Ctrl/Cmd/Shift-
 * clicks and middle clicks are left to the browser, to open the link in a new tab. */
export const inPageClick = (go: () => void) => (e: LinkClick) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  e.preventDefault()
  go()
}

/** What the address bar asks for. /new makes a board (with its creator key: this browser
 * started it) and puts its address in place of /new, so going back doesn't make another. */
export function currentRoute(): Route {
  const { pathname } = window.location
  const id = boardIdFromPath(pathname)
  if (id) return { kind: 'board', id }
  if (isNewBoardPath(pathname)) {
    const fresh = newBoardId()
    creatorKeys.make(fresh)
    window.history.replaceState(null, '', boardPath(fresh))
    return { kind: 'board', id: fresh }
  }
  return { kind: 'home' }
}
