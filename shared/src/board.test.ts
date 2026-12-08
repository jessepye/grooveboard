import { describe, expect, it } from 'vitest'
import { applyOp, emptyBoard, pageItems, findItem } from './board'
import type { Sticky, Stroke } from './model'

const stroke = (id: string, t: number, over: Partial<Stroke> = {}): Stroke => ({
  kind: 'stroke', id, t, u: t, tool: 'pen', color: '#000000', size: 4, pts: [0, 0, 1, 1], ...over,
})
const sticky = (id: string, t: number, over: Partial<Sticky> = {}): Sticky => ({
  kind: 'sticky', id, t, u: t, x: 0, y: 0, color: '#FFE066', rot: 0, text: '', ...over,
})

describe('board reducer', () => {
  it('adds items and lists a page in drawing order (by t, then id)', () => {
    let b = emptyBoard()
    b = applyOp(b, { type: 'add', page: 0, items: [stroke('b', 20), stroke('a', 10)] })
    b = applyOp(b, { type: 'add', page: 0, items: [stroke('c', 20)] })
    b = applyOp(b, { type: 'add', page: 1, items: [stroke('z', 5)] })
    expect(pageItems(b, 0).map(i => i.id)).toEqual(['a', 'b', 'c'])
    expect(pageItems(b, 1).map(i => i.id)).toEqual(['z'])
    expect(pageItems(b, 7)).toEqual([])
  })

  it('treats a repeated add as idempotent, keeping the newer version', () => {
    let b = emptyBoard()
    b = applyOp(b, { type: 'add', page: 0, items: [sticky('s', 1, { u: 5, text: 'new' })] })
    b = applyOp(b, { type: 'add', page: 0, items: [sticky('s', 1, { u: 2, text: 'old' })] })
    expect((pageItems(b, 0)[0] as Sticky).text).toBe('new')
  })

  it('applies an update only to an item that exists, and only if it is newer', () => {
    let b = applyOp(emptyBoard(), { type: 'add', page: 0, items: [sticky('s', 1, { u: 5, text: 'five' })] })
    const older = applyOp(b, { type: 'update', page: 0, items: [sticky('s', 1, { u: 4, text: 'four' })] })
    expect(older).toBe(b)
    b = applyOp(b, { type: 'update', page: 0, items: [sticky('s', 1, { u: 6, text: 'six' })] })
    expect((findItem(b, 's')?.item as Sticky).text).toBe('six')
    // An update for something already deleted must not bring it back.
    const ghost = applyOp(b, { type: 'update', page: 0, items: [sticky('gone', 1, { u: 9 })] })
    expect(ghost).toBe(b)
  })

  it('applies an update of several items at once (a group moved together)', () => {
    let b = applyOp(emptyBoard(), { type: 'add', page: 0, items: [sticky('a', 1, { u: 5 }), sticky('b', 2, { u: 5 })] })
    b = applyOp(b, { type: 'update', page: 0, items: [sticky('a', 1, { u: 6, x: 50 }), sticky('b', 2, { u: 4, x: 50 }), sticky('gone', 3, { u: 9 })] })
    expect((findItem(b, 'a')?.item as Sticky).x).toBe(50)
    expect((findItem(b, 'b')?.item as Sticky).x).not.toBe(50)
    expect(findItem(b, 'gone')).toBeUndefined()
  })

  it('deletes by id, ignoring ids it does not have', () => {
    let b = applyOp(emptyBoard(), { type: 'add', page: 0, items: [stroke('a', 1), stroke('b', 2)] })
    b = applyOp(b, { type: 'del', page: 0, ids: ['a', 'nope'] })
    expect(pageItems(b, 0).map(i => i.id)).toEqual(['b'])
  })

  it('returns the same state when nothing changes, so React can skip work', () => {
    const b = applyOp(emptyBoard(), { type: 'add', page: 0, items: [stroke('a', 1)] })
    expect(applyOp(b, { type: 'del', page: 0, ids: ['nope'] })).toBe(b)
    expect(applyOp(b, { type: 'clear', page: 3 })).toBe(b)
  })

  it('clears one page only', () => {
    let b = applyOp(emptyBoard(), { type: 'add', page: 0, items: [stroke('a', 1)] })
    b = applyOp(b, { type: 'add', page: 1, items: [stroke('b', 1)] })
    b = applyOp(b, { type: 'clear', page: 0 })
    expect(pageItems(b, 0)).toEqual([])
    expect(pageItems(b, 1).map(i => i.id)).toEqual(['b'])
  })

  it('merges meta changes', () => {
    let b = applyOp(emptyBoard(), { type: 'meta', meta: { title: 'Math' } })
    b = applyOp(b, { type: 'meta', meta: { pages: 3 } })
    expect(b.meta).toEqual({ title: 'Math', pages: 3, background: 'blank' })
  })

  it('loads a snapshot on top of what it has (late joiners keep buffered changes)', () => {
    let b = applyOp(emptyBoard(), { type: 'add', page: 0, items: [stroke('mine', 9)] })
    b = applyOp(b, { type: 'load', items: [{ page: 0, item: stroke('theirs', 3) }, { page: 2, item: stroke('p2', 1) }] })
    expect(pageItems(b, 0).map(i => i.id)).toEqual(['theirs', 'mine'])
    expect(pageItems(b, 2).map(i => i.id)).toEqual(['p2'])
  })

  it('finds an item and its page by id', () => {
    const b = applyOp(emptyBoard(), { type: 'add', page: 4, items: [stroke('a', 1)] })
    expect(findItem(b, 'a')?.page).toBe(4)
    expect(findItem(b, 'missing')).toBeUndefined()
  })
})
