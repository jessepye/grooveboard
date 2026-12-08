import { describe, expect, it } from 'vitest'
import { LIMITS, PAGE_WIDTH, STICKY_SIZE, type Fill, type Item, type Shape, type Stamp, type Sticky, type Stroke, type TextBox } from '@grooveboard/shared'
import { itemBounds } from './gestures'
import { groupBounds, itemsInRect, transformItem, type Transform } from './transform'

const stroke = (over: Partial<Stroke> = {}): Stroke => ({ kind: 'stroke', id: 'stroke000001', t: 5, u: 5, tool: 'pen', color: '#2A2118', size: 4, pts: [100, 100, 200, 100], ...over })
const shape = (over: Partial<Shape> = {}): Shape => ({ kind: 'shape', id: 'shape0000001', t: 7, u: 7, shape: 'rect', color: '#4FB3E8', size: 4, x1: 100, y1: 100, x2: 300, y2: 200, ...over })
const stamp = (over: Partial<Stamp> = {}): Stamp => ({ kind: 'stamp', id: 'stamp0000001', t: 8, u: 8, stamp: 'star', color: '#FFB23F', size: 40, x: 200, y: 200, ...over })
const sticky = (over: Partial<Sticky> = {}): Sticky => ({ kind: 'sticky', id: 'sticky000001', t: 9, u: 9, x: 100, y: 100, color: '#FFE066', rot: 2, text: 'hi', ...over })
const text = (over: Partial<TextBox> = {}): TextBox => ({ kind: 'text', id: 'text00000001', t: 9, u: 9, x: 100, y: 100, color: '#2A2118', size: 20, text: 'Hello', ...over })

const move = (dx: number, dy: number): Transform => ({ cx: 0, cy: 0, scale: 1, angle: 0, dx, dy })
const scaleAt = (cx: number, cy: number, scale: number): Transform => ({ cx, cy, scale, angle: 0, dx: 0, dy: 0 })
const turnAt = (cx: number, cy: number, degrees: number): Transform => ({ cx, cy, scale: 1, angle: (degrees * Math.PI) / 180, dx: 0, dy: 0 })

const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 0))

describe('transformItem', () => {
  it('moves anything, keeping its id and times', () => {
    expect(transformItem(stroke(), move(10, 5))).toEqual(stroke({ pts: [110, 105, 210, 105] }))
    expect(transformItem(sticky(), move(10, 5))).toEqual(sticky({ x: 110, y: 105 }))
    expect(transformItem(shape(), move(-50, 0))).toEqual(shape({ x1: 50, x2: 250 }))
  })

  it('resizes ink around a point, and its line width with it', () => {
    expect(transformItem(stroke(), scaleAt(100, 100, 2))).toEqual(stroke({ pts: [100, 100, 300, 100], size: 8 }))
    expect(transformItem(shape(), scaleAt(100, 100, 0.5))).toEqual(shape({ x2: 200, y2: 150, size: 2 }))
  })

  it('keeps line widths within the limits', () => {
    expect((transformItem(stroke({ size: 80 }), scaleAt(0, 0, 3)) as Stroke).size).toBe(LIMITS.maxSize)
    expect((transformItem(stroke({ size: 1 }), scaleAt(0, 0, 0.1)) as Stroke).size).toBe(0.5)
  })

  it('turns strokes, lines and fills point by point', () => {
    const s = transformItem(stroke(), turnAt(100, 100, 90)) as Stroke
    near(s.pts, [100, 100, 100, 200])
    const l = transformItem(shape({ shape: 'arrow' }), turnAt(100, 100, 90)) as Shape
    near([l.x1, l.y1, l.x2, l.y2], [100, 100, 0, 300])
    const f: Fill = { kind: 'fill', id: 'fill00000001', t: 1, u: 1, tool: 'pen', color: '#000000', rings: [[0, 0, 10, 0, 10, 10]] }
    near((transformItem(f, turnAt(0, 0, 180)) as Fill).rings[0], [0, 0, -10, 0, -10, -10])
  })

  it('keeps a rectangle or circle turned a quarter turn a shape, sideways', () => {
    const r = transformItem(shape({ filled: true }), turnAt(200, 150, 90)) as Shape
    expect(r.kind).toBe('shape')
    expect(r.filled).toBe(true)
    const b = { x: Math.min(r.x1, r.x2), y: Math.min(r.y1, r.y2), w: Math.abs(r.x2 - r.x1), h: Math.abs(r.y2 - r.y1) }
    near([b.x, b.y, b.w, b.h], [150, 50, 100, 200])
  })

  it('turns a rectangle at any other angle into its outline, as a fill in its place', () => {
    const r = transformItem(shape(), turnAt(200, 150, 45)) as Fill
    expect(r).toMatchObject({ kind: 'fill', id: 'shape0000001', t: 7, u: 7, tool: 'pen', color: '#4FB3E8' })
    // Turned 45°, the 200×100 box stands on a corner: about 212 + the line width across.
    const b = itemBounds(r)
    expect(b.w).toBeGreaterThan(210)
    expect(b.w).toBeLessThan(220)
    expect(b.x + b.w / 2).toBeCloseTo(200, 0)
  })

  it('resizes a stamp, and turns it into a fill when turned or grown past the stamp sizes', () => {
    expect(transformItem(stamp(), scaleAt(200, 200, 2))).toEqual(stamp({ size: 80 }))
    expect(transformItem(stamp(), turnAt(200, 200, 30))).toMatchObject({ kind: 'fill', id: 'stamp0000001', color: '#FFB23F' })
    const big = transformItem(stamp(), scaleAt(200, 200, 10))
    expect(big.kind).toBe('fill')
    expect(itemBounds(big).w).toBeGreaterThan(LIMITS.maxStampSize)
  })

  it('moves sticky notes with the group without turning or resizing them, and keeps them on the page', () => {
    // A note's middle is (190, 190); half a turn around (300, 190) puts it at (410, 190).
    expect(transformItem(sticky(), turnAt(300, 190, 180))).toMatchObject({ x: 320, y: 100, rot: 2 })
    expect(transformItem(sticky(), scaleAt(100, 100, 3))).toMatchObject({ x: 280, y: 280 })
    expect((transformItem(sticky({ x: PAGE_WIDTH - STICKY_SIZE }), move(500, 0)) as Sticky).x).toBe(PAGE_WIDTH - STICKY_SIZE)
  })

  it('resizes text by its font size (within the limits), and keeps it upright', () => {
    expect(transformItem(text(), scaleAt(100, 100, 2))).toEqual(text({ size: 40 }))
    expect((transformItem(text(), scaleAt(100, 100, 10)) as TextBox).size).toBe(LIMITS.maxFontSize)
    const turned = transformItem(text(), turnAt(0, 0, 90)) as TextBox
    expect(turned.kind).toBe('text')
    expect(turned.size).toBe(20)
  })
})

describe('groupBounds', () => {
  it('is the box around all the items', () => {
    expect(groupBounds([stroke({ size: 0.5 }), sticky({ x: 300, y: 300 })])).toEqual({ x: 99.75, y: 99.75, w: 380.25, h: 380.25 })
    expect(groupBounds([])).toBeNull()
  })
})

describe('itemsInRect', () => {
  const items: Item[] = [
    stroke({ id: 'inside00001', pts: [110, 110, 120, 120] }),
    stroke({ id: 'crossing001', pts: [0, 150, 500, 150] }), // passes through the box, no point inside
    stroke({ id: 'outside0001', pts: [600, 600, 700, 700] }),
    shape({ id: 'aroundbox01', x1: 0, y1: 0, x2: 1000, y2: 800 }), // an outline all around the box
    shape({ id: 'filledbig01', x1: 0, y1: 0, x2: 1000, y2: 800, filled: true }), // filled: the box is on it
    sticky({ id: 'sticky00001', x: 180, y: 180 }),
  ]

  it('picks what the box touches, not what merely surrounds it', () => {
    expect(itemsInRect(items, { x: 100, y: 100, w: 100, h: 100 }).sort()).toEqual(['crossing001', 'filledbig01', 'inside00001', 'sticky00001'])
  })
})
