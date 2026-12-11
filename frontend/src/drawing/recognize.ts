// Shape recognition: a pen stroke that is roughly a line, a circle or a box, held still
// at the end, snaps to a clean shape (gestures.ts). Kept free of React and canvas so it
// is testable.
//
// How it decides:
//   line       the points all stay close to the straight line from the first to the last
//   closed     the stroke ends near where it began and goes round about once
//   circle     the points sit near the ellipse that fits the stroke's box
//   rectangle  the stroke keeps to two square-on directions, a little off level at most,
//              the points along each of four sides fitted through them sit near it, its
//              corners are near square (not a parallelogram or a trapezoid), and a box
//              fits it better than an oval leaning the same way
// Anything else (a zigzag, an arc, a triangle, a scribble) is left as it was drawn.
//
// Boxes are drawn sloppily: a few degrees off level, sides bowed, lines run on past the
// corners, long and thin. So a box's sides are fitted through the middle of the points
// along them, square to the way the stroke leans, and it snaps level.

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
/** How far, on average, points may stray from a circle, as a share of its radius. */
const MAX_FIT_ERROR = 0.1
/** How far, on average, the points along any one side may stray from it: a share of its half-size
 * (the geometric mean of its half-width and half-height, so a long thin box gets as much
 * room as its size suggests), but never less than a steady hand's wobble (logical px). */
const MAX_BOX_ERROR = 0.1
const MIN_BOX_WOBBLE = 4
/** A box drawn up to this far off level still snaps (level); further, it's a diamond. */
const MAX_BOX_TILT = (15 * Math.PI) / 180
/** How far from square a box's corners may be; further, it's a parallelogram or a trapezoid. */
const MAX_BOX_SKEW = (20 * Math.PI) / 180
/** How much of the stroke keeps to two square-on directions for it to be a box (0 to 1):
 * a circle, a triangle or a star keeps to none. */
const MIN_SQUARENESS = 0.4
/** How long the stroke may be compared with the shape's outline (drawn a little past the
 * start is fine; a box's corners may be overshot too). */
const MIN_LAPS = 0.8
const MAX_LAPS = 1.4
const MAX_BOX_LAPS = 1.5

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
  for (let i = 0; i < pts.length; i += 2) ellipseError += Math.abs(Math.hypot((pts[i] - cx) / rx, (pts[i + 1] - cy) / ry) - 1)
  ellipseError /= n
  // Ramanujan's approximation of an ellipse's perimeter.
  const perimeter = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)))
  const laps = length / perimeter
  // How far each fit is from failing: below 1 passes, and the lower wins.
  const ellipseScore = laps >= MIN_LAPS && laps <= MAX_LAPS ? ellipseError / MAX_FIT_ERROR : Infinity

  const box = fitBox(pts, length, cx, cy)
  let boxScore = Infinity
  if (box && box.squareness >= MIN_SQUARENESS && Math.abs(box.tilt) <= MAX_BOX_TILT && box.skew <= MAX_BOX_SKEW) {
    const boxLaps = length / (2 * (box.w + box.h))
    const allowed = Math.max(MIN_BOX_WOBBLE, MAX_BOX_ERROR * Math.sqrt((box.w / 2) * (box.h / 2)))
    if (boxLaps >= MIN_LAPS && boxLaps <= MAX_BOX_LAPS) boxScore = box.error / allowed
  }

  if (box && boxScore <= 1 && boxScore < ellipseScore && boxScore < box.ovalError / MAX_FIT_ERROR) {
    return {
      shape: 'rect',
      x1: roundCoord(box.cx - box.w / 2), y1: roundCoord(box.cy - box.h / 2),
      x2: roundCoord(box.cx + box.w / 2), y2: roundCoord(box.cy + box.h / 2),
    }
  }
  if (ellipseScore <= 1) return { shape: 'ellipse', x1: roundCoord(x1), y1: roundCoord(y1), x2: roundCoord(x2), y2: roundCoord(y2) }
  return null
}

interface BoxFit {
  /** The middle of the fitted box, on the page. */
  cx: number
  cy: number
  /** Its size, square to the way the stroke leans. */
  w: number
  h: number
  /** How far the stroke leans (radians, within ±45°). */
  tilt: number
  /** How much of the stroke keeps to two square-on directions (0 to 1). */
  squareness: number
  /** How far, on average, the points along its worst side are from it (logical px). */
  error: number
  /** How far its worst corner is from square (radians). */
  skew: number
  /** How far, on average, they are from an oval leaning the same way (a share of its radius). */
  ovalError: number
}

/** Fits a box to a closed stroke around (cx, cy), allowing for a lean, bowed sides and
 * lines drawn on past the corners. */
function fitBox(pts: number[], length: number, cx: number, cy: number): BoxFit | null {
  // Which way it leans. Directions are taken along chords long enough that wobble doesn't
  // count, and four times over, so that a box's two square-on directions (and their
  // opposites) all point the same way; their average is the lean, and how well they agree
  // is how square the stroke is.
  const chordLength = Math.max(8, length / 32)
  let sum = 0, sumX = 0, sumY = 0
  let ax = pts[0], ay = pts[1], along = 0
  for (let i = 2; i < pts.length; i += 2) {
    along += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1])
    if (along < chordLength && i < pts.length - 2) continue
    const dx = pts[i] - ax, dy = pts[i + 1] - ay
    const d = Math.hypot(dx, dy)
    const a = 4 * Math.atan2(dy, dx)
    sumX += d * Math.cos(a)
    sumY += d * Math.sin(a)
    sum += d
    ax = pts[i]; ay = pts[i + 1]; along = 0
  }
  if (!sum) return null
  const tilt = Math.atan2(sumY, sumX) / 4
  const squareness = Math.hypot(sumX, sumY) / sum

  // The points turned level, around the middle.
  const cos = Math.cos(tilt), sin = Math.sin(tilt)
  const m = pts.length / 2
  const u = new Float64Array(m), v = new Float64Array(m)
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (let k = 0; k < m; k++) {
    const x = pts[2 * k] - cx, y = pts[2 * k + 1] - cy
    u[k] = x * cos + y * sin
    v[k] = -x * sin + y * cos
    left = Math.min(left, u[k]); right = Math.max(right, u[k]); top = Math.min(top, v[k]); bottom = Math.max(bottom, v[k])
  }

  // An oval leaning the same way, to compare with: a flat oval drawn at a slant keeps to
  // its long direction much as a box does.
  const ou = (left + right) / 2, ov = (top + bottom) / 2, orx = (right - left) / 2, ory = (bottom - top) / 2
  let ovalError = 0
  for (let k = 0; k < m; k++) ovalError += Math.abs(Math.hypot((u[k] - ou) / orx, (v[k] - ov) / ory) - 1)

  // Each side through the middle (median) of the points nearest it, starting from the
  // box around them all, so a corner drawn past or a bowed side doesn't push it out.
  for (let pass = 0; pass < 2; pass++) {
    const near: number[][] = [[], [], [], []]
    for (let k = 0; k < m; k++) {
      const d = [Math.abs(u[k] - left), Math.abs(right - u[k]), Math.abs(v[k] - top), Math.abs(bottom - v[k])]
      const side = d.indexOf(Math.min(...d))
      near[side].push(side < 2 ? u[k] : v[k])
    }
    if (near.some(s => s.length < 2)) return null // not four sides
    ;[left, right, top, bottom] = near.map(median)
  }
  if (right - left < MIN_SIZE / 2 || bottom - top < MIN_SIZE / 2) return null

  // The worst side: one slanted side (a trapezoid) shouldn't hide behind three good ones.
  const sideError = [0, 0, 0, 0], sideCount = [0, 0, 0, 0]
  for (let k = 0; k < m; k++) {
    const d = [Math.abs(u[k] - left), Math.abs(right - u[k]), Math.abs(v[k] - top), Math.abs(bottom - v[k])]
    const side = d.indexOf(Math.min(...d))
    sideError[side] += d[side]
    sideCount[side]++
  }
  const error = Math.max(...sideError.map((e, i) => (sideCount[i] ? e / sideCount[i] : 0)))

  // How far its worst corner is from square. Each side's slant is taken along the middle of
  // it (away from the corners, where lines run on or round off); a box turned a little
  // has every side slanted the same way, so its corners stay square.
  const slant = [left, right, top, bottom].map((at, side) => {
    const across = side < 2 ? u : v, along = side < 2 ? v : u
    const [from, to] = side < 2 ? [top, bottom] : [left, right]
    const inset = (to - from) * 0.2
    let n = 0, sa = 0, sc = 0, saa = 0, sac = 0
    for (let k = 0; k < m; k++) {
      if (Math.abs(across[k] - at) > (to - from) * 0.25 || along[k] < from + inset || along[k] > to - inset) continue
      n++; sa += along[k]; sc += across[k]; saa += along[k] * along[k]; sac += along[k] * across[k]
    }
    const spread = n * saa - sa * sa
    return n >= 3 && spread > 0 ? Math.atan((n * sac - sa * sc) / spread) : 0
  })
  // A corner between a level side (slant a) and an upright one (slant b) is square when a = -b.
  const skew = Math.max(...[slant[2], slant[3]].flatMap(a => [slant[0], slant[1]].map(b => Math.abs(a + b))))

  const mu = (left + right) / 2, mv = (top + bottom) / 2
  return {
    cx: cx + mu * cos - mv * sin,
    cy: cy + mu * sin + mv * cos,
    w: right - left,
    h: bottom - top,
    tilt,
    squareness,
    error,
    skew,
    ovalError: ovalError / m,
  }
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}
