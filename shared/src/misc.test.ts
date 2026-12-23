import { describe, expect, it, vi } from 'vitest'
import { createClock } from './clock'
import { formatBoardId, isBoardId, isCreatorKey, isItemId, isSeat, newBoardId, newCreatorKey, newItemId, newSeat, parseBoardId } from './ids'
import { ANIMALS, ADJECTIVES, BOARD_PLACES, PEER_COLORS, boardTitle, defaultBoardTitle, isFriendlyName, isPeerColor, randomIdentity } from './names'

describe('clock (a hybrid logical clock)', () => {
  it('follows the wall clock when it moves forward', () => {
    let now = 1000
    const clock = createClock(() => now)
    expect(clock.next()).toBe(1000)
    now = 2000
    expect(clock.next()).toBe(2000)
  })

  it('never repeats or goes backwards, even when the wall clock stalls', () => {
    const clock = createClock(() => 1000)
    expect([clock.next(), clock.next(), clock.next()]).toEqual([1000, 1001, 1002])
  })

  it('stays ahead of every time it has seen, so later edits sort after what you saw', () => {
    const clock = createClock(() => 1000)
    clock.observe(5000) // a peer whose clock runs fast
    expect(clock.next()).toBe(5001)
    clock.observe(10) // older times change nothing
    expect(clock.next()).toBe(5002)
  })
})

describe('ids', () => {
  it('makes short random item ids that pass validation', () => {
    const a = newItemId()
    const b = newItemId()
    expect(a).not.toBe(b)
    expect(isItemId(a)).toBe(true)
    expect(a).toHaveLength(12)
  })

  it('accepts short board ids, and the UUIDs of older boards', () => {
    expect(isBoardId(crypto.randomUUID())).toBe(true)
    expect(isBoardId('k7mx4tnp2q')).toBe(true)
    expect(isBoardId('42')).toBe(false)
    expect(isBoardId('k7m-x4tn-p2q')).toBe(false) // stored and sent one way only
    expect(isBoardId('K7MX4TNP2Q')).toBe(false)
    expect(isBoardId('k7mx4tnp2')).toBe(false)
    expect(isBoardId('k7mx4tnp2qq')).toBe(false)
    for (const c of '01oilaeu') expect(isBoardId(`k7mx4tnp2${c}`)).toBe(false)
    expect(isBoardId('not-a-uuid-at-all-not-a-uuid-at-all-xx')).toBe(false)
  })

  it('makes creator keys: 32 random bytes, URL-safe, never the same twice', () => {
    const keys = Array.from({ length: 50 }, () => newCreatorKey())
    expect(new Set(keys).size).toBe(50)
    for (const k of keys) expect(isCreatorKey(k)).toBe(true)
    expect(keys[0]).toHaveLength(43)
    expect(isCreatorKey('short')).toBe(false)
    expect(isCreatorKey('a'.repeat(42) + '=')).toBe(false)
    expect(isCreatorKey(42)).toBe(false)
  })

  it('makes seats: 16 random bytes, URL-safe, never the same twice', () => {
    const seats = Array.from({ length: 50 }, () => newSeat())
    expect(new Set(seats).size).toBe(50)
    for (const s of seats) expect(isSeat(s)).toBe(true)
    expect(seats[0]).toHaveLength(22)
    expect(isSeat(newCreatorKey())).toBe(false)
    expect(isSeat(null)).toBe(false)
  })

  it('makes board ids of 10 easy-to-read characters, never the same twice', () => {
    const ids = Array.from({ length: 500 }, () => newBoardId())
    expect(new Set(ids).size).toBe(500)
    for (const id of ids) expect(isBoardId(id)).toBe(true)
    expect(new Set(ids.join('')).size).toBe(28) // every character gets used
  })

  it('makes board ids without crypto.randomUUID (plain HTTP, older Safari)', () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    try {
      expect(isBoardId(newBoardId())).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reads a board id however it was typed, and shows it in groups', () => {
    for (const typed of ['k7mx4tnp2q', 'k7m-x4tn-p2q', 'K7M-X4TN-P2Q', 'k7mx4-tnp2q']) {
      expect(parseBoardId(typed)).toBe('k7mx4tnp2q')
    }
    expect(formatBoardId('k7mx4tnp2q')).toBe('k7m-x4tn-p2q')
    const uuid = '6f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d'
    expect(parseBoardId(uuid.toUpperCase())).toBe(uuid)
    expect(formatBoardId(uuid)).toBe(uuid)
    expect(parseBoardId('k7m-x4tn-p2')).toBeNull()
    expect(parseBoardId('jamboard-alternative')).toBeNull()
  })
})

describe('names', () => {
  it('makes a name from the word lists and a color from the palette', () => {
    for (let i = 0; i < 50; i++) {
      const who = randomIdentity()
      expect(isFriendlyName(who.name)).toBe(true)
      expect(isPeerColor(who.color)).toBe(true)
    }
  })

  it('recognises every combination and nothing else', () => {
    expect(isFriendlyName(`${ADJECTIVES[0]} ${ANIMALS[0]}`)).toBe(true)
    expect(isFriendlyName(`${ADJECTIVES.at(-1)} ${ANIMALS.at(-1)}`)).toBe(true)
    expect(isFriendlyName('Mean Person')).toBe(false)
    expect(isFriendlyName(`${ADJECTIVES[0]}  ${ANIMALS[0]}`)).toBe(false)
    expect(isPeerColor(PEER_COLORS[0])).toBe(true)
    expect(isPeerColor('#123456')).toBe(false)
  })
})

describe('default board titles', () => {
  it('names an untitled board from its id, the same way every time', () => {
    const id = crypto.randomUUID()
    expect(defaultBoardTitle(id)).toBe(defaultBoardTitle(id))
    const [adj, place] = defaultBoardTitle(id).split(' ')
    expect(ADJECTIVES).toContain(adj)
    expect(BOARD_PLACES).toContain(place)
  })

  it('gives different boards different names (mostly)', () => {
    const names = new Set(Array.from({ length: 50 }, () => defaultBoardTitle(crypto.randomUUID())))
    expect(names.size).toBeGreaterThan(30)
  })

  it('shows the title when there is one, and the default name otherwise', () => {
    const id = crypto.randomUUID()
    expect(boardTitle('Volcano project', id)).toBe('Volcano project')
    expect(boardTitle('', id)).toBe(defaultBoardTitle(id))
  })
})
