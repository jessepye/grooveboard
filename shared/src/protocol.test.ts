import { describe, expect, it } from 'vitest'
import { parseClientMessage, encodeServerMessage, MAX_MESSAGE_BYTES } from './protocol'
import { LIMITS } from './limits'
import type { Fill, Stroke, Sticky } from './model'

const NOW = 1_800_000_000_000

const stroke = (over: Partial<Stroke> = {}): Stroke => ({
  kind: 'stroke',
  id: 'abcdef123456',
  t: NOW - 10,
  u: NOW - 10,
  tool: 'pen',
  color: '#2A2118',
  size: 4,
  pts: [10, 10, 20, 20],
  ...over,
})

const sticky = (over: Partial<Sticky> = {}): Sticky => ({
  kind: 'sticky',
  id: 'sticky000001',
  t: NOW - 5,
  u: NOW - 5,
  x: 100,
  y: 120,
  color: '#FFE066',
  rot: 1.5,
  text: 'Count by 2s!',
  ...over,
})

const fill = (over: Partial<Fill> = {}): Fill => ({
  kind: 'fill',
  id: 'fill00000001',
  t: NOW - 10,
  u: NOW - 5,
  tool: 'highlighter',
  color: '#F8E16C',
  // A square with a square hole.
  rings: [[0, 0, 100, 0, 100, 100, 0, 100], [40, 40, 60, 40, 60, 60, 40, 60]],
  ...over,
})

const parse = (msg: unknown) => parseClientMessage(JSON.stringify(msg), NOW)

describe('parseClientMessage', () => {
  it('accepts a hello with a friendly name and a peer color', () => {
    const r = parse({ type: 'hello', name: 'Happy Panda', color: '#F25B3A' })
    expect(r).toEqual({ ok: true, msg: { type: 'hello', name: 'Happy Panda', color: '#F25B3A' } })
  })

  it('accepts the creator key of a board this browser started in hello, and nothing else there', () => {
    const key = 'A'.repeat(21) + '-_' + 'b'.repeat(20)
    expect(parse({ type: 'hello', name: 'Happy Panda', color: '#F25B3A', key })).toEqual({ ok: true, msg: { type: 'hello', name: 'Happy Panda', color: '#F25B3A', key } })
    expect(parse({ type: 'hello', name: 'Happy Panda', color: '#F25B3A', key: 'my-board' }).ok).toBe(false)
    expect(parse({ type: 'hello', name: 'Happy Panda', color: '#F25B3A', key: 7 }).ok).toBe(false)
  })

  it('accepts the seat of the open page in hello, and nothing else there', () => {
    const seat = 'AbCdEfGhIjKlMnOpQrSt-_'
    expect(parse({ type: 'hello', name: 'Happy Panda', color: '#F25B3A', seat })).toEqual({ ok: true, msg: { type: 'hello', name: 'Happy Panda', color: '#F25B3A', seat } })
    expect(parse({ type: 'hello', name: 'Happy Panda', color: '#F25B3A', seat: 'my seat' }).ok).toBe(false)
    expect(parse({ type: 'hello', name: 'Happy Panda', color: '#F25B3A', seat: 'a'.repeat(23) }).ok).toBe(false)
    expect(parse({ type: 'hello', name: 'Happy Panda', color: '#F25B3A', seat: 7 }).ok).toBe(false)
  })

  it('accepts the page someone is looking at in hello, and a page message when it changes', () => {
    expect(parse({ type: 'hello', name: 'Happy Panda', color: '#F25B3A', page: 3 })).toEqual({ ok: true, msg: { type: 'hello', name: 'Happy Panda', color: '#F25B3A', page: 3 } })
    expect(parse({ type: 'hello', name: 'Happy Panda', color: '#F25B3A', page: LIMITS.maxPages }).ok).toBe(false)
    expect(parse({ type: 'page', page: 2 })).toEqual({ ok: true, msg: { type: 'page', page: 2 } })
    expect(parse({ type: 'page', page: -1 }).ok).toBe(false)
    expect(parse({ type: 'page', page: 1.5 }).ok).toBe(false)
  })

  it('accepts an update of several items, up to the per-message limit', () => {
    const a = sticky()
    const b = sticky({ id: 'sticky000002', x: 300 })
    expect(parse({ type: 'update', page: 1, items: [a, b] })).toEqual({ ok: true, msg: { type: 'update', page: 1, items: [a, b] } })
    expect(parse({ type: 'update', page: 1, items: [] }).ok).toBe(false)
    expect(parse({ type: 'update', page: 1, items: Array(LIMITS.maxItemsPerMessage + 1).fill(a) }).ok).toBe(false)
  })

  it('keeps `filled` on rectangles and circles, and only there', () => {
    const shape = { kind: 'shape', id: 'shape0000001', t: NOW, u: NOW, shape: 'rect', color: '#4FB3E8', size: 4, x1: 1, y1: 2, x2: 300, y2: 400 }
    expect(parse({ type: 'add', page: 0, items: [{ ...shape, filled: true }] })).toEqual({ ok: true, msg: { type: 'add', page: 0, items: [{ ...shape, filled: true }] } })
    expect(parse({ type: 'add', page: 0, items: [{ ...shape, shape: 'ellipse', filled: true }] })).toMatchObject({ ok: true, msg: { items: [{ filled: true }] } })
    // A line has no inside: the flag is dropped.
    expect(parse({ type: 'add', page: 0, items: [{ ...shape, shape: 'line', filled: true }] })).toEqual({ ok: true, msg: { type: 'add', page: 0, items: [{ ...shape, shape: 'line' }] } })
    expect(parse({ type: 'add', page: 0, items: [{ ...shape, filled: false }] })).toEqual({ ok: true, msg: { type: 'add', page: 0, items: [shape] } })
    expect(parse({ type: 'add', page: 0, items: [{ ...shape, filled: 'yes' }] }).ok).toBe(false)
  })

  it('refuses free-text names: names come from the shared word lists only', () => {
    expect(parse({ type: 'hello', name: 'anything I like', color: '#F25B3A' }).ok).toBe(false)
  })

  it('accepts an add of strokes and stickies, keeping only known fields', () => {
    const r = parse({ type: 'add', page: 0, items: [{ ...stroke(), extra: 'x' }, sticky()] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.msg).toEqual({ type: 'add', page: 0, items: [stroke(), sticky()] })
  })

  it('accepts shapes and text boxes', () => {
    const shape = { kind: 'shape', id: 'shape0000001', t: NOW, u: NOW, shape: 'arrow', color: '#4FB3E8', size: 4, x1: 1, y1: 2, x2: 300, y2: 400 }
    const text = { kind: 'text', id: 'text00000001', t: NOW, u: NOW, x: 50, y: 60, color: '#2A2118', size: 24, text: 'Hello' }
    expect(parse({ type: 'add', page: 2, items: [shape, text] })).toEqual({ ok: true, msg: { type: 'add', page: 2, items: [shape, text] } })
  })

  it('accepts stamps, keeping only known fields', () => {
    const stamp = { kind: 'stamp', id: 'stamp0000001', t: NOW, u: NOW, stamp: 'star', color: '#FFB23F', size: 40, x: 200, y: 300 }
    expect(parse({ type: 'add', page: 0, items: [{ ...stamp, extra: 1 }] })).toEqual({ ok: true, msg: { type: 'add', page: 0, items: [stamp] } })
  })

  it('rejects stamps of an unknown kind or size', () => {
    const stamp = { kind: 'stamp', id: 'stamp0000001', t: NOW, u: NOW, stamp: 'star', color: '#FFB23F', size: 40, x: 200, y: 300 }
    expect(parse({ type: 'add', page: 0, items: [{ ...stamp, stamp: 'skull' }] }).ok).toBe(false)
    expect(parse({ type: 'add', page: 0, items: [{ ...stamp, size: LIMITS.maxStampSize + 1 }] }).ok).toBe(false)
    expect(parse({ type: 'add', page: 0, items: [{ ...stamp, size: LIMITS.minStampSize - 1 }] }).ok).toBe(false)
  })

  it('accepts a one-point stroke (a dot)', () => {
    expect(parse({ type: 'add', page: 0, items: [stroke({ pts: [5, 5] })] }).ok).toBe(true)
  })

  it.each([
    ['an odd number of coordinates', { pts: [1, 2, 3] }],
    ['no points', { pts: [] }],
    ['too many points', { pts: Array(LIMITS.maxStrokePoints * 2 + 2).fill(1) }],
    ['a non-number coordinate', { pts: [1, 'x'] }],
    ['a coordinate far off the page', { pts: [1, 99999] }],
    ['a bad color', { color: 'red' }],
    ['an unknown tool', { tool: 'flamethrower' }],
    ['a zero size', { size: 0 }],
    ['a huge size', { size: 1000 }],
    ['a bad id', { id: 'no spaces allowed' }],
    ['a creation time far in the future', { t: NOW + 2 * 3600_000 }],
    ['a non-integer time', { t: 1.5 }],
  ])('rejects a stroke with %s', (_label, over) => {
    expect(parse({ type: 'add', page: 0, items: [stroke(over as Partial<Stroke>)] }).ok).toBe(false)
  })

  it('refuses pixel-eraser rubs as strokes: rubbing cuts the ink instead', () => {
    expect(parse({ type: 'add', page: 0, items: [stroke({ tool: 'eraser' as Stroke['tool'] })] }).ok).toBe(false)
  })

  it('accepts a fill (what is left of rubbed-out ink)', () => {
    expect(parse({ type: 'add', page: 0, items: [{ ...fill(), extra: 1 }] })).toEqual({ ok: true, msg: { type: 'add', page: 0, items: [fill()] } })
    expect(parse({ type: 'update', page: 0, items: [fill({ tool: 'pen' })] }).ok).toBe(true)
  })

  it.each([
    ['no rings', { rings: [] }],
    ['a ring that is not a list', { rings: [5] }],
    ['a ring of two points', { rings: [[0, 0, 1, 1]] }],
    ['a ring with an odd number of coordinates', { rings: [[0, 0, 1, 0, 1, 1, 0]] }],
    ['too many rings', { rings: Array(LIMITS.maxFillRings + 1).fill([0, 0, 1, 0, 1, 1]) }],
    ['too many points in all', { rings: [Array(LIMITS.maxFillPoints * 2 + 2).fill(1)] }],
    ['a coordinate far off the page', { rings: [[0, 0, 1, 0, 1, 99999]] }],
    ['an unknown tool', { tool: 'eraser' }],
    ['a bad color', { color: 'blue' }],
  ])('rejects a fill with %s', (_label, over) => {
    expect(parse({ type: 'add', page: 0, items: [fill(over as Partial<Fill>)] }).ok).toBe(false)
  })

  it('rejects sticky text over the length limit', () => {
    expect(parse({ type: 'add', page: 0, items: [sticky({ text: 'x'.repeat(LIMITS.maxTextLength + 1) })] }).ok).toBe(false)
  })

  it.each([
    ['a negative page', { type: 'clear', page: -1 }],
    ['a page past the limit', { type: 'clear', page: LIMITS.maxPages }],
    ['a fractional page', { type: 'clear', page: 0.5 }],
    ['an empty add', { type: 'add', page: 0, items: [] }],
    ['too many items in one add', { type: 'add', page: 0, items: Array(LIMITS.maxItemsPerMessage + 1).fill(stroke()) }],
    ['an empty delete', { type: 'del', page: 0, ids: [] }],
    ['an unknown type', { type: 'explode' }],
    ['a cursor off in space', { type: 'cursor', page: 0, x: 1e9, y: 0 }],
  ])('rejects %s', (_label, msg) => {
    expect(parse(msg).ok).toBe(false)
  })

  it('accepts update, del, clear, meta, cursor, live and ping', () => {
    expect(parse({ type: 'update', page: 0, items: [sticky()] }).ok).toBe(true)
    expect(parse({ type: 'del', page: 0, ids: ['abcdef123456'] }).ok).toBe(true)
    expect(parse({ type: 'clear', page: 3 }).ok).toBe(true)
    expect(parse({ type: 'meta', meta: { title: "Mrs. Park's Math Class" } }).ok).toBe(true)
    expect(parse({ type: 'meta', meta: { pages: 3, background: 'lines' } }).ok).toBe(true)
    expect(parse({ type: 'cursor', page: 0, x: 10, y: 20 }).ok).toBe(true)
    expect(parse({ type: 'cursor', page: null })).toEqual({ ok: true, msg: { type: 'cursor', page: null } })
    expect(parse({ type: 'live', page: 0, ink: { id: 'abcdef123456', tool: 'laser', color: '#F25B3A', size: 6, pts: [1, 2] } }).ok).toBe(true)
    expect(parse({ type: 'ping' })).toEqual({ ok: true, msg: { type: 'ping' } })
  })

  it('rejects meta changes that are empty or out of range', () => {
    expect(parse({ type: 'meta', meta: {} }).ok).toBe(false)
    expect(parse({ type: 'meta', meta: { pages: 0 } }).ok).toBe(false)
    expect(parse({ type: 'meta', meta: { pages: LIMITS.maxPages + 1 } }).ok).toBe(false)
    expect(parse({ type: 'meta', meta: { background: 'plaid' } }).ok).toBe(false)
    expect(parse({ type: 'meta', meta: { title: 'x'.repeat(LIMITS.maxTitleLength + 1) } }).ok).toBe(false)
  })

  it('rejects text that is not JSON, or JSON that is not an object', () => {
    expect(parseClientMessage('{not json', NOW).ok).toBe(false)
    expect(parseClientMessage('[1,2]', NOW).ok).toBe(false)
    expect(parseClientMessage('null', NOW).ok).toBe(false)
  })

  it('rejects messages bigger than API Gateway would carry', () => {
    const big = JSON.stringify({ type: 'ping', pad: 'x'.repeat(MAX_MESSAGE_BYTES) })
    expect(parseClientMessage(big, NOW).ok).toBe(false)
  })
})

describe('encodeServerMessage', () => {
  it('serializes to JSON', () => {
    expect(JSON.parse(encodeServerMessage({ type: 'leave', id: 'c1' }))).toEqual({ type: 'leave', id: 'c1' })
  })
})
