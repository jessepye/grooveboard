import { describe, expect, it } from 'vitest'
import { createClock } from './clock'
import { isBoardId, isItemId, newItemId } from './ids'
import { ANIMALS, ADJECTIVES, PEER_COLORS, isFriendlyName, isPeerColor, randomIdentity } from './names'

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
