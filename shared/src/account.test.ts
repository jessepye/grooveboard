import { describe, expect, it } from 'vitest'
import { checkPrefs, mergeBoards, parseBoardsBody, parseClaimsBody, parsePrefsBody, samePrefs, trashEndsAt, type UserPrefs } from './account'
import { LIMITS } from './limits'

const NOW = Date.UTC(2026, 11, 13)
const prefs: UserPrefs = { name: 'Happy Panda', color: '#F25B3A', theme: 'ocean', toolbarSide: 'auto', showCursors: true, snapShapes: false }
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('account settings', () => {
  it('accepts settings that pass, dropping unknown fields', () => {
    const r = parsePrefsBody({ prefs: { ...prefs, extra: 'x' } })
    expect(r).toEqual({ ok: true, value: prefs })
  })

  it('refuses a name that is not from the name lists, so accounts can’t carry unkind names either', () => {
    expect(parsePrefsBody({ prefs: { ...prefs, name: 'Mean Name' } }).ok).toBe(false)
    expect(parsePrefsBody({ prefs: { ...prefs, color: '#000000' } }).ok).toBe(false)
  })

  it('refuses unknown themes and toolbar sides, and switches that aren’t true or false', () => {
    expect(parsePrefsBody({ prefs: { ...prefs, theme: 'neon' } }).ok).toBe(false)
    expect(parsePrefsBody({ prefs: { ...prefs, toolbarSide: 'middle' } }).ok).toBe(false)
    expect(parsePrefsBody({ prefs: { ...prefs, showCursors: 'yes' } }).ok).toBe(false)
    expect(parsePrefsBody(null).ok).toBe(false)
    expect(parsePrefsBody({}).ok).toBe(false)
  })

  it('checks settings read back from storage', () => {
    expect(checkPrefs(prefs)).toEqual(prefs)
    expect(checkPrefs({ ...prefs, theme: 1 })).toBeNull()
  })

  it('compares settings field by field', () => {
    expect(samePrefs(prefs, { ...prefs })).toBe(true)
    expect(samePrefs(prefs, { ...prefs, theme: 'mint' })).toBe(false)
    expect(samePrefs(null, prefs)).toBe(false)
    expect(samePrefs(null, null)).toBe(true)
  })
})

describe('account boards', () => {
  it('accepts boards with an id, a title and when they were opened', () => {
    const r = parseBoardsBody({ boards: [{ id: id(1).toUpperCase(), title: 'Maths', openedAt: NOW, extra: 1 }] }, NOW)
    expect(r).toEqual({ ok: true, value: [{ id: id(1), title: 'Maths', openedAt: NOW }] })
  })

  it('refuses ids that are not board ids, long titles and times that can’t be right', () => {
    const one = (b: object) => parseBoardsBody({ boards: [{ id: id(1), title: '', openedAt: NOW, ...b }] }, NOW).ok
    expect(one({})).toBe(true)
    expect(one({ id: '42' })).toBe(false)
    expect(one({ title: 'x'.repeat(LIMITS.maxTitleLength + 1) })).toBe(false)
    expect(one({ title: 5 })).toBe(false)
    expect(one({ openedAt: NOW + 2 * LIMITS.maxClockSkewMs })).toBe(false)
    expect(one({ openedAt: 1000 })).toBe(false)
    expect(one({ openedAt: NOW + 0.5 })).toBe(false)
  })

  it('takes 1 to the most boards a request may carry', () => {
    const many = (n: number) => ({ boards: Array.from({ length: n }, (_, i) => ({ id: id(i), title: '', openedAt: NOW })) })
    expect(parseBoardsBody(many(0), NOW).ok).toBe(false)
    expect(parseBoardsBody(many(LIMITS.maxBoardsPerRequest), NOW).ok).toBe(true)
    expect(parseBoardsBody(many(LIMITS.maxBoardsPerRequest + 1), NOW).ok).toBe(false)
    expect(parseBoardsBody({ boards: 'all' }, NOW).ok).toBe(false)
  })

  it('merges lists: each board once, the copy opened last, newest first', () => {
    const merged = mergeBoards(
      [{ id: id(1), title: 'Old title', openedAt: 1 }, { id: id(2), title: 'B', openedAt: 5 }],
      [{ id: id(1), title: 'New title', openedAt: 9 }, { id: id(2), title: 'B older', openedAt: 2 }],
    )
    expect(merged).toEqual([
      { id: id(1), title: 'New title', openedAt: 9 },
      { id: id(2), title: 'B', openedAt: 5 },
    ])
  })
})

describe('claims and the trash', () => {
  const key = (n: number) => String(n).padStart(43, 'k')

  it('accepts claims of a board id and its creator key, each board once', () => {
    const r = parseClaimsBody({ claims: [{ board: id(1).toUpperCase(), key: key(1), extra: 1 }, { board: id(1), key: key(2) }, { board: id(2), key: key(3) }] })
    expect(r).toEqual({ ok: true, value: [{ board: id(1), key: key(2) }, { board: id(2), key: key(3) }] })
  })

  it('refuses claims without a board id or a creator key, and too many or none', () => {
    expect(parseClaimsBody({ claims: [{ board: '42', key: key(1) }] }).ok).toBe(false)
    expect(parseClaimsBody({ claims: [{ board: id(1), key: 'guess' }] }).ok).toBe(false)
    expect(parseClaimsBody({ claims: [] }).ok).toBe(false)
    expect(parseClaimsBody({ claims: Array.from({ length: LIMITS.maxBoardsPerRequest + 1 }, (_, i) => ({ board: id(i), key: key(i) })) }).ok).toBe(false)
    expect(parseClaimsBody({}).ok).toBe(false)
  })

  it('says when a board in the trash is deleted for good', () => {
    expect(trashEndsAt({ id: id(1), title: '', trashedAt: NOW })).toBe(NOW + LIMITS.trashDays * 24 * 3600_000)
  })
})

