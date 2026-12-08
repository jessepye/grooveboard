import { describe, expect, it } from 'vitest'
import { LIMITS, type Fill, type Item, type Shape, type Stamp, type Stroke } from '@grooveboard/shared'
import { cutItem, prepareRub } from './cut'
import { itemBounds } from './gestures'
import { hitItem } from '../lib/geometry'

const stroke = (pts: number[], over: Partial<Stroke> = {}): Stroke => ({
  kind: 'stroke', id: 'stroke000001', t: 5, u: 5, tool: 'pen', color: '#2A2118', size: 4, pts, ...over,
})
const shape = (over: Partial<Shape> = {}): Shape => ({
  kind: 'shape', id: 'shape0000001', t: 7, u: 7, shape: 'rect', color: '#4FB3E8', size: 4, x1: 100, y1: 100, x2: 300, y2: 200, ...over,
})

let n = 0
const ids = () => `piece${String(++n).padStart(7, '0')}`
const cut = (item: Item, rubPts: number[], size: number) => cutItem(item, prepareRub(rubPts, size), ids, 99)

/** Whether (x, y) is inked in this fill (even-odd over its rings). */
function inside(f: Fill, x: number, y: number): boolean {
  let odd = false
  for (const r of f.rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      if ((r[i + 1] > y) !== (r[j + 1] > y) && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) odd = !odd
    }
  }
  return odd
}
const inked = (pieces: Fill[], x: number, y: number) => pieces.some(p => inside(p, x, y))

describe('cutItem', () => {
  it('leaves an item the rub missed alone', () => {
    expect(cut(stroke([0, 100, 200, 100]), [0, 300, 200, 300], 20)).toBeNull()
  })

  it('cuts a line in two where the rub crosses it; each piece is its own item', () => {
    const line = stroke([0, 100, 200, 100], { tool: 'highlighter', color: '#F8E16C', size: 20 })
    const pieces = cut(line, [100, 0, 100, 200], 20)!
    expect(pieces).toHaveLength(2)
    for (const p of pieces) {
      // Same look, same place in the drawing order, a fresh id and change time.
      expect(p).toMatchObject({ kind: 'fill', tool: 'highlighter', color: '#F8E16C', t: 5, u: 99 })
      expect(p.id).toMatch(/^piece/)
    }
    expect(inked(pieces, 50, 100)).toBe(true)
    expect(inked(pieces, 150, 100)).toBe(true)
    expect(inked(pieces, 100, 100)).toBe(false)
    expect(inked(pieces, 50, 150)).toBe(false)
  })

  it('nibbles the edge of a thick stroke, keeping the rest of its width', () => {
    const thick = stroke([0, 100, 200, 100], { size: 40 })
    const pieces = cut(thick, [50, 80, 150, 80], 10)!
    expect(pieces).toHaveLength(1)
    expect(inked(pieces, 100, 82)).toBe(false)
    expect(inked(pieces, 100, 100)).toBe(true)
    expect(inked(pieces, 100, 115)).toBe(true)
    expect(inked(pieces, 20, 82)).toBe(true)
  })

  it('leaves a hole when the rub is inside the ink', () => {
    const dot = stroke([100, 100], { size: 60 })
    const [piece, ...rest] = cut(dot, [100, 100], 10)!
    expect(rest).toHaveLength(0)
    expect(piece.rings).toHaveLength(2)
    expect(inked([piece], 100, 100)).toBe(false)
    expect(inked([piece], 100, 120)).toBe(true)
  })

  it('removes an item rubbed out completely', () => {
    expect(cut(stroke([100, 100, 110, 100]), [80, 100, 130, 100], 30)).toEqual([])
  })

  it('cuts shapes along their outline, solid like a pen', () => {
    const rect = shape()
    // Through the top and bottom sides: a left and a right half.
    const pieces = cut(rect, [200, 50, 200, 250], 10)!
    expect(pieces).toHaveLength(2)
    expect(pieces[0]).toMatchObject({ kind: 'fill', tool: 'pen', color: '#4FB3E8', t: 7 })
    expect(inked(pieces, 100, 150)).toBe(true)
    expect(inked(pieces, 300, 150)).toBe(true)
    expect(inked(pieces, 200, 100)).toBe(false)
    expect(inked(pieces, 150, 150)).toBe(false)
  })

  it.each([
    ['an ellipse', shape({ shape: 'ellipse' }), 300, 150],
    ['a line', shape({ shape: 'line' }), 120, 110],
    ['an arrow', shape({ shape: 'arrow' }), 120, 110],
  ])('cuts %s', (_label, s, x, y) => {
    const pieces = cut(s, [x, y], 10)!
    expect(pieces.length).toBeGreaterThan(0)
    expect(inked(pieces, x, y)).toBe(false)
  })

  it('cuts a filled shape across its inside too', () => {
    // A rub straight down through the middle of a filled rectangle splits it in two.
    const pieces = cut(shape({ filled: true }), [200, 50, 200, 250], 10)!
    expect(pieces).toHaveLength(2)
    expect(inked(pieces, 150, 150)).toBe(true)
    expect(inked(pieces, 250, 150)).toBe(true)
    expect(inked(pieces, 200, 150)).toBe(false)
    // The same, drawn from the other corner (the outline runs the other way round).
    const reversed = cut(shape({ filled: true, x1: 300, y1: 200, x2: 100, y2: 100 }), [200, 50, 200, 250], 10)!
    expect(reversed).toHaveLength(2)
    expect(inked(reversed, 150, 150)).toBe(true)
  })

  it('cuts stamps, solid like a pen', () => {
    const stamp: Stamp = { kind: 'stamp', id: 'stamp0000001', t: 8, u: 8, stamp: 'dot', color: '#F25B3A', size: 60, x: 200, y: 200 }
    // A rub straight down the middle splits the dot in two.
    const pieces = cut(stamp, [200, 150, 200, 250], 10)!
    expect(pieces).toHaveLength(2)
    expect(pieces.every(p => p.tool === 'pen' && p.color === '#F25B3A' && p.t === 8)).toBe(true)
    expect(inked(pieces, 180, 200)).toBe(true)
    expect(inked(pieces, 200, 200)).toBe(false)
    expect(cut(stamp, [400, 400, 410, 400], 10)).toBeNull()
  })

  it('cuts a fill again', () => {
    const [left, right] = cut(stroke([0, 100, 200, 100], { size: 20 }), [100, 0, 100, 200], 20)!
    const piece = inside(left, 50, 100) ? left : right
    const again = cut(piece, [50, 0, 50, 200], 10)!
    expect(again).toHaveLength(2)
    expect(inked(again, 50, 100)).toBe(false)
    expect(inked(again, 20, 100)).toBe(true)
  })

  it('follows the smoothed curve that is drawn, not the raw points', () => {
    // Drawn as a curve through the midpoints: (100, 50) is the far corner, never inked.
    const bend = stroke([0, 0, 100, 0, 100, 100], { size: 4 })
    const pieces = cut(bend, [0, 0], 2)!
    expect(inked(pieces, 100, 1)).toBe(false)
    expect(inked(pieces, 75, 12.5)).toBe(true)
  })

  it('keeps pieces within the size limits and rounds them to tenths', () => {
    const pts: number[] = []
    for (let i = 0; i < LIMITS.maxStrokePoints; i++) pts.push(i * 0.5, 400 + (i % 2 ? 60 : -60))
    const pieces = cut(stroke(pts, { size: 8 }), [500, 0, 500, 850], 20)!
    expect(pieces.length).toBeGreaterThanOrEqual(2)
    for (const p of pieces) {
      expect(p.rings.length).toBeLessThanOrEqual(LIMITS.maxFillRings)
      expect(p.rings.reduce((sum, r) => sum + r.length, 0)).toBeLessThanOrEqual(LIMITS.maxFillPoints * 2)
      for (const r of p.rings) for (const v of r) expect(Math.round(v * 10) / 10).toBe(v)
    }
  })

  it('drops crumbs too small to see', () => {
    // A round rub over the line's middle leaves only slivers of its two round caps.
    const pieces = cut(stroke([0, 100, 100, 100], { size: 4 }), [50, 100], 103.9)!
    expect(pieces).toEqual([])
  })
})

describe('fills elsewhere', () => {
  const [piece] = cut(stroke([100, 100], { size: 60 }), [100, 100], 10)!

  it('are hit where they are inked, not in their holes', () => {
    expect(hitItem(piece, 100, 125, 2)).toBe(true)
    expect(hitItem(piece, 100, 100, 2)).toBe(false)
    expect(hitItem(piece, 100, 200, 8)).toBe(false)
  })

  it('know their bounds', () => {
    const b = itemBounds(piece)
    expect(b.x).toBeCloseTo(70, 0)
    expect(b.w).toBeCloseTo(60, 0)
  })
})

describe('filled shapes elsewhere', () => {
  it('are hit anywhere inside, an outline only on its edge', () => {
    expect(hitItem(shape({ filled: true }), 200, 150, 2)).toBe(true)
    expect(hitItem(shape({ shape: 'ellipse', filled: true }), 200, 150, 2)).toBe(true)
    expect(hitItem(shape(), 200, 150, 2)).toBe(false)
    expect(hitItem(shape({ filled: true }), 400, 150, 2)).toBe(false)
  })
})

describe('stamps elsewhere', () => {
  const stamp: Stamp = { kind: 'stamp', id: 'stamp0000001', t: 8, u: 8, stamp: 'dot', color: '#F25B3A', size: 60, x: 200, y: 200 }

  it('are hit anywhere on their ink', () => {
    expect(hitItem(stamp, 200, 200, 2)).toBe(true)
    expect(hitItem(stamp, 225, 200, 2)).toBe(true)
    expect(hitItem(stamp, 260, 200, 2)).toBe(false)
  })

  it('know their bounds', () => {
    const b = itemBounds(stamp)
    expect(b.x).toBeCloseTo(170, 0)
    expect(b.y).toBeCloseTo(170, 0)
    expect(b.w).toBeCloseTo(60, 0)
    expect(b.h).toBeCloseTo(60, 0)
  })
})
