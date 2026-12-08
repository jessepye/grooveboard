import { describe, expect, it } from 'vitest'
import { recognizeShape } from './recognize'

/** A little hand wobble, the same every run. */
function wobble(seed: number, amount: number) {
  let s = seed
  return () => {
    s = (s * 9301 + 49297) % 233280
    return (s / 233280 - 0.5) * 2 * amount
  }
}

function circle(cx: number, cy: number, rx: number, ry: number, { turns = 1, n = 60, jitter = 2, start = 0 } = {}) {
  const j = wobble(7, jitter)
  const pts: number[] = []
  for (let i = 0; i <= n * turns; i++) {
    const a = start + (i / n) * Math.PI * 2
    pts.push(cx + rx * Math.cos(a) + j(), cy + ry * Math.sin(a) + j())
  }
  return pts
}

function polyline(corners: [number, number][], { step = 6, jitter = 2 } = {}) {
  const j = wobble(3, jitter)
  const pts: number[] = []
  for (let k = 0; k + 1 < corners.length; k++) {
    const [ax, ay] = corners[k]
    const [bx, by] = corners[k + 1]
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step))
    for (let i = 0; i < n; i++) {
      const [dx, dy] = k === 0 && i === 0 ? [0, 0] : [j(), j()] // pressed exactly at the start
      pts.push(ax + ((bx - ax) * i) / n + dx, ay + ((by - ay) * i) / n + dy)
    }
  }
  const [lx, ly] = corners[corners.length - 1]
  pts.push(lx, ly)
  return pts
}

const box = (x1: number, y1: number, x2: number, y2: number): [number, number][] => [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1 + 4]]

describe('recognizeShape', () => {
  it('straightens a wobbly line, keeping where it started and ended', () => {
    const r = recognizeShape(polyline([[100, 100], [400, 180]], { jitter: 3 }))
    expect(r).toEqual({ shape: 'line', x1: 100, y1: 100, x2: 400, y2: 180 })
  })

  it('turns a rough circle into a circle that fits it', () => {
    const r = recognizeShape(circle(300, 300, 100, 100))
    expect(r?.shape).toBe('ellipse')
    expect(r!.x1).toBeCloseTo(200, -1)
    expect(r!.y1).toBeCloseTo(200, -1)
    expect(r!.x2).toBeCloseTo(400, -1)
    expect(r!.y2).toBeCloseTo(400, -1)
  })

  it('knows a squashed oval, and one drawn a little past where it started', () => {
    expect(recognizeShape(circle(300, 300, 160, 70))?.shape).toBe('ellipse')
    expect(recognizeShape(circle(300, 300, 100, 90, { turns: 1.15, start: 1 }))?.shape).toBe('ellipse')
  })

  it('turns a rough box into a rectangle', () => {
    const r = recognizeShape(polyline(box(100, 120, 400, 300)))
    expect(r?.shape).toBe('rect')
    expect(r!.x1).toBeCloseTo(100, -1)
    expect(r!.y1).toBeCloseTo(120, -1)
    expect(r!.x2).toBeCloseTo(400, -1)
    expect(r!.y2).toBeCloseTo(300, -1)
  })

  it('knows a box whose corners are a little rounded', () => {
    const pts: number[] = []
    // A rounded rectangle: straight sides with quarter circles of radius 15 at the corners.
    const [x1, y1, x2, y2, r] = [100, 100, 300, 250, 15]
    const arc = (cx: number, cy: number, a0: number) => {
      for (let i = 0; i <= 6; i++) {
        const a = a0 + (i / 6) * (Math.PI / 2)
        pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a))
      }
    }
    arc(x2 - r, y1 + r, -Math.PI / 2)
    arc(x2 - r, y2 - r, 0)
    arc(x1 + r, y2 - r, Math.PI / 2)
    arc(x1 + r, y1 + r, Math.PI)
    pts.push(x2 - r, y1)
    expect(recognizeShape(pts)?.shape).toBe('rect')
  })

  it('leaves alone what is not a simple shape', () => {
    expect(recognizeShape(polyline([[100, 100], [200, 300], [300, 100], [400, 300]]))).toBeNull() // a zigzag
    expect(recognizeShape(circle(300, 300, 100, 100, { turns: 0.5 }))).toBeNull() // half a circle: an arc
    expect(recognizeShape(polyline([[100, 100], [300, 100], [200, 280], [100, 100]]))).toBeNull() // a triangle
    expect(recognizeShape(circle(300, 300, 100, 100, { turns: 3 }))).toBeNull() // a scribbled-over circle
    expect(recognizeShape(polyline([[100, 100], [300, 100], [300, 300]]))).toBeNull() // an L
  })

  it('leaves tiny marks and single dots alone', () => {
    expect(recognizeShape([5, 5])).toBeNull()
    expect(recognizeShape(circle(50, 50, 5, 5, { jitter: 0 }))).toBeNull()
    expect(recognizeShape(polyline([[10, 10], [18, 12]], { jitter: 0 }))).toBeNull()
  })
})
