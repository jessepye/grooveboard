// Geometry for drawing and erasing, kept free of React and canvas so it is testable.

import type { Fill, Item, Shape } from '@grooveboard/shared'
import { stampRings } from '../drawing/stamps'

/** Shortest distance from (px, py) to the segment (ax, ay)–(bx, by). */
export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return Math.hypot(px - ax, py - ay)
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** A tenth of a logical pixel is finer than any screen shows, and keeps JSON short. */
export const roundCoord = (v: number) => Math.round(v * 10) / 10

/** Adds (x, y) to a flat point list if it moved at least `minDist` from the last
 * point. Returns whether it was added. */
export function appendPoint(pts: number[], x: number, y: number, minDist: number): boolean {
  const n = pts.length
  if (n >= 2 && Math.hypot(x - pts[n - 2], y - pts[n - 1]) < minDist) return false
  pts.push(roundCoord(x), roundCoord(y))
  return true
}

/** The outline of a shape as segments [ax, ay, bx, by][]. */
export function shapeSegments(s: Shape): number[][] {
  const { x1, y1, x2, y2 } = s
  switch (s.shape) {
    case 'line':
    case 'arrow':
      return [[x1, y1, x2, y2]]
    case 'rect':
      return [[x1, y1, x2, y1], [x2, y1, x2, y2], [x2, y2, x1, y2], [x1, y2, x1, y1]]
    case 'ellipse': {
      const cx = (x1 + x2) / 2
      const cy = (y1 + y2) / 2
      const rx = Math.abs(x2 - x1) / 2
      const ry = Math.abs(y2 - y1) / 2
      const n = 48
      const segs: number[][] = []
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2
        const b = ((i + 1) / n) * Math.PI * 2
        segs.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a), cx + rx * Math.cos(b), cy + ry * Math.sin(b)])
      }
      return segs
    }
  }
}

/** Whether (x, y) is inside a fill's ink, or within `radius` of its edge. */
function hitFill(item: Pick<Fill, 'rings'>, x: number, y: number, radius: number): boolean {
  let odd = false
  for (const r of item.rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      if (distToSegment(x, y, r[j], r[j + 1], r[i], r[i + 1]) <= radius) return true
      if ((r[i + 1] > y) !== (r[j + 1] > y) && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) odd = !odd
    }
  }
  return odd
}

/** Whether (x, y) is inside a rectangle or circle (not counting its outline's width). */
function insideShape(s: Shape, x: number, y: number): boolean {
  const cx = (s.x1 + s.x2) / 2
  const cy = (s.y1 + s.y2) / 2
  const rx = Math.abs(s.x2 - s.x1) / 2
  const ry = Math.abs(s.y2 - s.y1) / 2
  if (s.shape === 'rect') return Math.abs(x - cx) <= rx && Math.abs(y - cy) <= ry
  if (s.shape === 'ellipse') return rx > 0 && ry > 0 && ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1
  return false
}

/** Whether the whole-stroke eraser (or the move tool) at (x, y) with `radius` touches
 * this item. */
export function hitItem(item: Item, x: number, y: number, radius: number): boolean {
  if (item.kind === 'fill') return hitFill(item, x, y, radius)
  if (item.kind === 'stamp') return hitFill({ rings: stampRings(item) }, x, y, radius)
  if (item.kind === 'stroke') {
    const reach = radius + item.size / 2
    const p = item.pts
    if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) <= reach
    for (let i = 0; i + 3 < p.length; i += 2) {
      if (distToSegment(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= reach) return true
    }
    return false
  }
  if (item.kind === 'shape') {
    if (item.filled && insideShape(item, x, y)) return true
    const reach = radius + item.size / 2
    return shapeSegments(item).some(([ax, ay, bx, by]) => distToSegment(x, y, ax, ay, bx, by) <= reach)
  }
  return false
}
