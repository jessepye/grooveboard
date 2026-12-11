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
  // crypto.randomUUID only exists on HTTPS (or localhost), and in Safari from 15.4. A
  // tablet trying a dev server over Wi-Fi, or an older iPad, gets one made from random
  // bytes instead: a version 4 UUID all the same.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40 // version 4
  b[8] = (b[8] & 0x3f) | 0x80 // RFC 4122 variant
  const hex = Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export const isBoardId = (s: unknown): s is string => typeof s === 'string' && UUID.test(s)
export const isItemId = (s: unknown): s is string => typeof s === 'string' && ITEM_ID.test(s)
