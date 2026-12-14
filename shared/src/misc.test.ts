import { describe, expect, it, vi } from 'vitest'
import { createClock } from './clock'
import { isBoardId, isCreatorKey, isItemId, isSeat, newBoardId, newCreatorKey, newItemId, newSeat } from './ids'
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

  it('accepts only UUIDs as board ids (unguessable, never sequential)', () => {
    expect(isBoardId(crypto.randomUUID())).toBe(true)
    expect(isBoardId('42')).toBe(false)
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

  it('makes random board ids without crypto.randomUUID (plain HTTP, older Safari)', () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    try {
      const ids = Array.from({ length: 50 }, () => newBoardId())
      expect(new Set(ids).size).toBe(50)
      for (const id of ids) {
        expect(isBoardId(id)).toBe(true)
        expect(id[14]).toBe('4') // version 4
        expect('89ab').toContain(id[19]) // RFC 4122 variant
      }
    } finally {
      vi.unstubAllGlobals()
    }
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
