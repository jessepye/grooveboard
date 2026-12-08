// Stamps: ready-made marks put down with one tap. Each kind is an outline (closed
// rings, filled even-odd) in a unit box around (0, 0); a stamp on the page is that
// outline scaled to its size, turned and moved to its middle. Because a stamp is an
// outline, it is drawn, hit, erased and cut exactly like a fill.

import type { Stamp, StampKind } from '@grooveboard/shared'

type Pt = [number, number]

/** Tenths, like every coordinate on the page (geometry.ts's roundCoord, which imports this file). */
const roundCoord = (v: number) => Math.round(v * 10) / 10

const circle = (r: number, n: number): Pt[] =>
  Array.from({ length: n }, (_, i) => [r * Math.cos((i / n) * Math.PI * 2), r * Math.sin((i / n) * Math.PI * 2)])

function star(): Pt[] {
  const pts: Pt[] = []
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 0.2 : 0.5
    const a = -Math.PI / 2 + (i * Math.PI) / 5
    pts.push([r * Math.cos(a), r * Math.sin(a)])
  }
  return pts
}

function heart(): Pt[] {
  const n = 48
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2
    return [16 * Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))]
  })
}

/** A plus sign with arms `w` thick, turned 45° into an ×. */
function cross(w: number): Pt[] {
  const h = w / 2
  const L = 0.5
  const plus: Pt[] = [[-h, -L], [h, -L], [h, -h], [L, -h], [L, h], [h, h], [h, L], [-h, L], [-h, h], [-L, h], [-L, -h], [-h, -h]]
  const c = Math.SQRT1_2
  return plus.map(([x, y]) => [c * x - c * y, c * x + c * y])
}

/** An open line of points made `w` thick, with mitred corners and square ends. */
function thickLine(pts: Pt[], w: number): Pt[] {
  const h = w / 2
  const normal = (a: Pt, b: Pt): Pt => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    return [-(b[1] - a[1]) / len, (b[0] - a[0]) / len]
  }
  const left: Pt[] = []
  const right: Pt[] = []
  pts.forEach((p, i) => {
    const n1 = normal(pts[Math.max(0, i - 1)], pts[Math.max(1, i)])
    const n2 = normal(pts[Math.min(i, pts.length - 2)], pts[Math.min(i + 1, pts.length - 1)])
    // The mitre: along the average normal, long enough to keep both edges `h` away.
    const mx = n1[0] + n2[0]
    const my = n1[1] + n2[1]
    const k = h / ((mx * n1[0] + my * n1[1]) || 1)
    left.push([p[0] + mx * k, p[1] + my * k])
    right.push([p[0] - mx * k, p[1] - my * k])
  })
  return [...left, ...right.reverse()]
}

const arrow = (): Pt[] => [[-0.5, -0.11], [0.05, -0.11], [0.05, -0.32], [0.5, 0], [0.05, 0.32], [0.05, 0.11], [-0.5, 0.11]]

/** Centers the rings and scales them so their longer side is 1. */
function fit(rings: Pt[][]): Pt[][] {
  const all = rings.flat()
  const xs = all.map(p => p[0])
  const ys = all.map(p => p[1])
  const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const k = 1 / Math.max(x2 - x1, y2 - y1)
  const cx = (x1 + x2) / 2
  const cy = (y1 + y2) / 2
  return rings.map(r => r.map(([x, y]) => [(x - cx) * k, (y - cy) * k]))
}

const SHAPES: Record<StampKind, number[][]> = Object.fromEntries(
  (
    [
      ['check', [thickLine([[-0.42, 0.02], [-0.14, 0.3], [0.42, -0.3]], 0.17)]],
      ['x', [cross(0.17)]],
      ['star', [star()]],
      ['heart', [heart()]],
      ['dot', [circle(0.5, 40)]],
      ['arrow', [arrow()]],
    ] as [StampKind, Pt[][]][]
  ).map(([kind, rings]) => [kind, fit(rings).map(r => r.flat())]),
) as Record<StampKind, number[][]>

/** A stamp kind's outline in a unit box around (0, 0): rings of flat points. */
export function stampShape(kind: StampKind): number[][] {
  return SHAPES[kind]
}

/** A stamp's outline on the page. */
export function stampRings(s: Pick<Stamp, 'stamp' | 'x' | 'y' | 'size' | 'rot'>): number[][] {
  const a = (s.rot * Math.PI) / 180
  const cos = Math.cos(a) * s.size
  const sin = Math.sin(a) * s.size
  return stampShape(s.stamp).map(r => {
    const out: number[] = []
    for (let i = 0; i + 1 < r.length; i += 2) {
      out.push(roundCoord(s.x + r[i] * cos - r[i + 1] * sin), roundCoord(s.y + r[i] * sin + r[i + 1] * cos))
    }
    return out
  })
}

/** A stamp kind as an SVG path in a 24 × 24 icon box. */
export function stampSvgPath(kind: StampKind): string {
  const v = (n: number) => +(12 + n * 20).toFixed(1)
  return stampShape(kind)
    .map(r => {
      const pts: string[] = []
      for (let i = 0; i + 1 < r.length; i += 2) pts.push(`${v(r[i])} ${v(r[i + 1])}`)
      return `M${pts.join(' L')} Z`
    })
    .join(' ')
}
