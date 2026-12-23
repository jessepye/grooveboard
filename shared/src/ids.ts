// A board id is all that protects a board (the service never lists boards), but it is also
// something people type, copied from a classroom screen. So: 10 random characters, shown in
// groups (k7m-x4tn-p2q), of 28 that are easy to tell apart (no 0/o, 1/l/i) and, with no
// vowels, don't spell words. 28^10 ≈ 3 × 10^14: with 10,000 boards live, guessing at the
// service's full message rate day and night would take about two years to find one. Don't
// make them shorter: 8 characters would take a day.
//
// Boards made before Dec 2026 have UUIDs, and keep them.
//
// Item ids only need to be unique within a board, so they are 12 random characters.

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const BOARD_ALPHABET = '23456789bcdfghjkmnpqrstvwxyz'
const SHORT_BOARD_ID = new RegExp(`^[${BOARD_ALPHABET}]{10}$`)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ITEM_ID = /^[A-Za-z0-9_-]{6,32}$/

function randomChars(alphabet: string, length: number): string {
  // Bytes past the largest multiple of the alphabet's size are rejected, which keeps
  // every character equally likely.
  const limit = 256 - (256 % alphabet.length)
  let out = ''
  while (out.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2))
    for (const b of bytes) {
      if (b < limit && out.length < length) out += alphabet[b % alphabet.length]
    }
  }
  return out
}

export const newItemId = (length = 12): string => randomChars(ALPHABET, length)

export const newBoardId = (): string => randomChars(BOARD_ALPHABET, 10)

/** A short board id as stored and sent: lowercase, no dashes. */
export const isShortBoardId = (s: unknown): s is string => typeof s === 'string' && SHORT_BOARD_ID.test(s)

export const isBoardId = (s: unknown): s is string => isShortBoardId(s) || (typeof s === 'string' && UUID.test(s))

/** The board id someone typed or followed: capitals are fine, and so are dashes anywhere
 * in a short one, or none. Null if it can't be a board's. */
export function parseBoardId(typed: string): string | null {
  const id = typed.toLowerCase()
  if (UUID.test(id)) return id
  const short = id.replace(/-/g, '')
  return isShortBoardId(short) ? short : null
}

/** A board id as shown in links: short ones in groups, k7m-x4tn-p2q. */
export const formatBoardId = (id: string): string =>
  isShortBoardId(id) ? `${id.slice(0, 3)}-${id.slice(3, 7)}-${id.slice(7)}` : id

// A creator key proves "this browser started that board": 32 random bytes, base64url.
// The browser that starts a board keeps it, and sends it in its hello; the service keeps
// only a hash. Signed in (then or later), the browser hands the key to the account, which
// claims the board with it: only the board's owner can delete it. A board link alone can't
// claim a board, because the key never leaves the browser that made it, except to GrooveBoard.
const CREATOR_KEY = /^[A-Za-z0-9_-]{43}$/

export function newCreatorKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const isCreatorKey = (s: unknown): s is string => typeof s === 'string' && CREATOR_KEY.test(s)

// A seat is one open page's place on a board: 16 random bytes, base64url, made when the page
// opens the board and kept while it stays open, across reconnects. The service never passes
// it on to anyone (a seat could push its page off the board), and forgets it with the connection.
const SEAT = /^[A-Za-z0-9_-]{22}$/

export function newSeat(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const isSeat = (s: unknown): s is string => typeof s === 'string' && SEAT.test(s)
export const isItemId = (s: unknown): s is string => typeof s === 'string' && ITEM_ID.test(s)
