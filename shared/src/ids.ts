// Board ids are UUIDs: unguessable, so nobody can find a board without its link, and
// the service never lists boards. Item ids only need to be unique within a board, so
// they are 12 random characters (62^12 ≈ 3 × 10^21), a third the size of a UUID.

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ITEM_ID = /^[A-Za-z0-9_-]{6,32}$/

export function newItemId(length = 12): string {
  // 248 is the largest multiple of 62 below 256: rejecting bytes above it keeps
  // every character equally likely.
  let out = ''
  while (out.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2))
    for (const b of bytes) {
      if (b < 248 && out.length < length) out += ALPHABET[b % 62]
    }
  }
  return out
}

export function newBoardId(): string {
  return crypto.randomUUID()
}

export const isBoardId = (s: unknown): s is string => typeof s === 'string' && UUID.test(s)
export const isItemId = (s: unknown): s is string => typeof s === 'string' && ITEM_ID.test(s)
