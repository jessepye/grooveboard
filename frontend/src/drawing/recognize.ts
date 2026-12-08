// Shape recognition: a pen stroke that is roughly a line, a circle or a box, held still
// at the end, snaps to a clean shape (gestures.ts). Kept free of React and canvas so it
// is testable.
//
// How it decides:
//   line       the points all stay close to the straight line from the first to the last
//   closed     the stroke ends near where it began and goes round about once
//   circle     the points sit near the ellipse that fits the stroke's box
//   rectangle  the points sit near the sides of the stroke's box
// Anything else (a zigzag, an arc, a triangle, a scribble) is left as it was drawn.

import type { ShapeKind } from '@grooveboard/shared'
import { distToSegment, roundCoord } from '../lib/geometry'

export interface Recognized {
  shape: Extract<ShapeKind, 'line' | 'rect' | 'ellipse'>
  x1: number
  y1: number
  x2: number
  y2: number
}

/** Shapes smaller than this across (logical px) are left alone: a tick, a dot. */
const MIN_SIZE = 30
/** How far, on average, points may stray from a circle or box, as a share of its half-size. */
const MAX_FIT_ERROR = 0.1
/** How long the stroke may be compared with the shape's outline (drawn a little past the start is fine). */
const MIN_LAPS = 0.8
const MAX_LAPS = 1.4

export function recognizeShape(pts: number[]): Recognized | null {
  const n = pts.length / 2
  if (n < 3) return null
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, length = 0
  for (let i = 0; i < pts.length; i += 2) {
    x1 = Math.min(x1, pts[i]); x2 = Math.max(x2, pts[i])
    y1 = Math.min(y1, pts[i + 1]); y2 = Math.max(y2, pts[i + 1])
    if (i >= 2) length += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1])
  }
  const w = x2 - x1
  const h = y2 - y1
  if (Math.max(w, h) < MIN_SIZE) return null

  const [sx, sy, ex, ey] = [pts[0], pts[1], pts[pts.length - 2], pts[pts.length - 1]]
  const chord = Math.hypot(ex - sx, ey - sy)

  // A line: nothing strays far from the straight line between the ends.
  if (chord >= MIN_SIZE && length <= chord * 1.3) {
    const allowed = Math.max(8, chord * 0.08)
    let worst = 0
    for (let i = 0; i < pts.length; i += 2) worst = Math.max(worst, distToSegment(pts[i], pts[i + 1], sx, sy, ex, ey))
    if (worst <= allowed) return { shape: 'line', x1: roundCoord(sx), y1: roundCoord(sy), x2: roundCoord(ex), y2: roundCoord(ey) }
  }

  // A closed shape ends near where it began.
  if (chord > length * 0.25 || Math.min(w, h) < MIN_SIZE / 2) return null
  const cx = (x1 + x2) / 2
  const cy = (y1 + y2) / 2
  const rx = w / 2
  const ry = h / 2
  let ellipseError = 0
  let rectError = 0
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i], y = pts[i + 1]
    ellipseError += Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1)
    rectError += Math.min(x - x1, x2 - x, y - y1, y2 - y) / Math.min(rx, ry)
  }
  ellipseError /= n
  rectError /= n

  const box = { x1: roundCoord(x1), y1: roundCoord(y1), x2: roundCoord(x2), y2: roundCoord(y2) }
  const laps = (perimeter: number) => length / perimeter >= MIN_LAPS && length / perimeter <= MAX_LAPS
  if (ellipseError <= rectError) {
    // Ramanujan's approximation of an ellipse's perimeter.
    const perimeter = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)))
    return ellipseError <= MAX_FIT_ERROR && laps(perimeter) ? { shape: 'ellipse', ...box } : null
  }
  return rectError <= MAX_FIT_ERROR && laps(2 * (w + h)) ? { shape: 'rect', ...box } : null
}
