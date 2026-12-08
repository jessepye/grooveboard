import { describe, expect, it } from 'vitest'
import { STAMP_KINDS, type Stamp } from '@grooveboard/shared'
import { stampRings, stampShape, stampSvgPath } from './stamps'

const stamp = (over: Partial<Stamp> = {}): Stamp => ({
  kind: 'stamp', id: 'stamp0000001', t: 1, u: 1, stamp: 'star', color: '#FFB23F', size: 40, rot: 0, x: 100, y: 200, ...over,
})

const bounds = (rings: number[][]) => {
  const xs = rings.flatMap(r => r.filter((_, i) => i % 2 === 0))
  const ys = rings.flatMap(r => r.filter((_, i) => i % 2 === 1))
  return { x1: Math.min(...xs), x2: Math.max(...xs), y1: Math.min(...ys), y2: Math.max(...ys) }
}

describe('stampShape', () => {
  it('gives every kind a closed outline that fits a unit box around the middle', () => {
    for (const kind of STAMP_KINDS) {
      const rings = stampShape(kind)
      expect(rings.length, kind).toBeGreaterThan(0)
      for (const r of rings) {
        expect(r.length % 2, kind).toBe(0)
        expect(r.length, kind).toBeGreaterThanOrEqual(6)
      }
      const b = bounds(rings)
      expect(b.x1, kind).toBeGreaterThanOrEqual(-0.5)
      expect(b.x2, kind).toBeLessThanOrEqual(0.5)
      expect(b.y1, kind).toBeGreaterThanOrEqual(-0.5)
      expect(b.y2, kind).toBeLessThanOrEqual(0.5)
      // Big enough to fill most of its box one way or the other.
      expect(Math.max(b.x2 - b.x1, b.y2 - b.y1), kind).toBeGreaterThan(0.8)
    }
  })

  it('points the arrow to the right', () => {
    const b = bounds(stampShape('arrow'))
    expect(b.x2 - b.x1).toBeGreaterThan(b.y2 - b.y1)
  })
})

describe('stampRings', () => {
  it('places the outline at the stamp, scaled to its size', () => {
    const b = bounds(stampRings(stamp({ stamp: 'dot', size: 40 })))
    expect((b.x1 + b.x2) / 2).toBeCloseTo(100, 0)
    expect((b.y1 + b.y2) / 2).toBeCloseTo(200, 0)
    expect(b.x2 - b.x1).toBeGreaterThan(30)
    expect(b.x2 - b.x1).toBeLessThanOrEqual(40)
  })

  it('turns the stamp by `rot` degrees, clockwise on screen', () => {
    // An arrow turned 90° points down: taller than wide, tip below the middle.
    const rings = stampRings(stamp({ stamp: 'arrow', rot: 90 }))
    const b = bounds(rings)
    expect(b.y2 - b.y1).toBeGreaterThan(b.x2 - b.x1)
    const flat = rings.flat()
    const tipY = Math.max(...flat.filter((_, i) => i % 2 === 1))
    expect(tipY).toBeGreaterThan(210)
  })

  it('rounds to tenths, like everything else on the page', () => {
    for (const v of stampRings(stamp({ rot: 33 })).flat()) expect(Math.round(v * 10) / 10).toBe(v)
  })
})

describe('stampSvgPath', () => {
  it('draws the outline in a 24-unit icon box', () => {
    const d = stampSvgPath('x')
    expect(d).toMatch(/^M[\d.]+ [\d.]+( L[\d.]+ [\d.]+)+ Z/)
    for (const n of d.match(/[\d.]+/g)!.map(Number)) {
      expect(n).toBeGreaterThanOrEqual(0)
      expect(n).toBeLessThanOrEqual(24)
    }
  })
})
