// Moving, resizing and turning a group of items together (the move tool's selection),
// kept free of React and the DOM so it is testable.
//
// Every change is one similarity transform: points move to c + d + R(angle)·scale·(p − c),
// turning and resizing around c and then moving by d. Each kind of item takes it as
// far as it can:
//   strokes, fills, lines, arrows   every point; line widths scale too
//   rectangles, circles             stay shapes when upright or a quarter turn round;
//                                   at any other angle they become a fill of the same look
//   stamps                          stay stamps when upright and within the stamp sizes,
//                                   otherwise they become a fill
//   text                            moves and resizes (by its font size), stays upright
//   sticky notes                    move with the group, keeping their size and tilt
// A fill keeps the item's id and times, so it takes the item's place everywhere.

import { LIMITS, PAGE_HEIGHT, PAGE_WIDTH, STICKY_SIZE, type Item, type Shape } from '@grooveboard/shared'
import { distToSegment, hitItem, roundCoord, shapeSegments } from '../lib/geometry'
import { asFill } from './cut'
import { itemBounds } from './gestures'
import { stampRings } from './stamps'

export interface Transform {
  /** The point it turns and resizes around. */
  cx: number
  cy: number
  scale: number
  /** Radians, clockwise on screen. */
  angle: number
  /** Then moved by this much. */
  dx: number
  dy: number
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const TURN = Math.PI * 2

/** How many quarter turns `angle` is, or null if it isn't a whole number of them. */
function quarterTurns(angle: number): number | null {
  const q = (((angle % TURN) + TURN) % TURN) / (Math.PI / 2)
  const whole = Math.round(q)
  return Math.abs(q - whole) < 1e-6 ? whole % 4 : null
}

export function transformItem(item: Item, t: Transform): Item {
  const cos = Math.cos(t.angle) * t.scale
  const sin = Math.sin(t.angle) * t.scale
  const mapX = (x: number, y: number) => t.cx + t.dx + cos * (x - t.cx) - sin * (y - t.cy)
  const mapY = (x: number, y: number) => t.cy + t.dy + sin * (x - t.cx) + cos * (y - t.cy)
  const mapFlat = (p: number[]) => {
    const out = new Array<number>(p.length)
    for (let i = 0; i + 1 < p.length; i += 2) {
      out[i] = roundCoord(mapX(p[i], p[i + 1]))
      out[i + 1] = roundCoord(mapY(p[i], p[i + 1]))
    }
    return out
  }
  const width = (size: number) => roundCoord(clamp(size * t.scale, 0.5, LIMITS.maxSize))
  const quarters = quarterTurns(t.angle)

  switch (item.kind) {
    case 'stroke':
      return { ...item, pts: mapFlat(item.pts), size: width(item.size) }
    case 'fill':
      return { ...item, rings: item.rings.map(mapFlat) }
    case 'shape': {
      if (item.shape === 'line' || item.shape === 'arrow') {
        const [x1, y1, x2, y2] = mapFlat([item.x1, item.y1, item.x2, item.y2])
        return { ...item, x1, y1, x2, y2, size: width(item.size) }
      }
      if (quarters === null) return transformItem(asFill(item), t)
      const mx = mapX((item.x1 + item.x2) / 2, (item.y1 + item.y2) / 2)
      const my = mapY((item.x1 + item.x2) / 2, (item.y1 + item.y2) / 2)
      let rx = (Math.abs(item.x2 - item.x1) / 2) * t.scale
      let ry = (Math.abs(item.y2 - item.y1) / 2) * t.scale
      if (quarters % 2) [rx, ry] = [ry, rx]
      const next: Shape = { ...item, x1: roundCoord(mx - rx), y1: roundCoord(my - ry), x2: roundCoord(mx + rx), y2: roundCoord(my + ry), size: width(item.size) }
      return next
    }
    case 'stamp': {
      const size = item.size * t.scale
      if (quarters !== 0 || size < LIMITS.minStampSize || size > LIMITS.maxStampSize) return transformItem(asFill(item), t)
      return { ...item, x: roundCoord(mapX(item.x, item.y)), y: roundCoord(mapY(item.x, item.y)), size: roundCoord(size) }
    }
    case 'sticky': {
      const half = STICKY_SIZE / 2
      const mx = mapX(item.x + half, item.y + half)
      const my = mapY(item.x + half, item.y + half)
      return { ...item, x: roundCoord(clamp(mx - half, 0, PAGE_WIDTH - STICKY_SIZE)), y: roundCoord(clamp(my - half, 0, PAGE_HEIGHT - STICKY_SIZE)) }
    }
    case 'text': {
      // Keep its middle where the transform takes it, at the new font size.
      const b = itemBounds(item)
      const size = roundCoord(clamp(item.size * t.scale, LIMITS.minFontSize, LIMITS.maxFontSize))
      const k = size / item.size
      const mx = mapX(b.x + b.w / 2, b.y + b.h / 2)
      const my = mapY(b.x + b.w / 2, b.y + b.h / 2)
      return { ...item, size, x: roundCoord(clamp(mx - (b.w * k) / 2, 0, PAGE_WIDTH)), y: roundCoord(clamp(my - (b.h * k) / 2, 0, PAGE_HEIGHT)) }
    }
  }
}

/** The box around all the items, or null for none. */
export function groupBounds(items: Item[]): Rect | null {
  if (!items.length) return null
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
  for (const item of items) {
    const b = itemBounds(item)
    x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y)
    x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h)
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

/** The ids of the items a selection box touches: some of their ink is inside it.
 * An outline that only goes round the box doesn't count; a filled shape under it does. */
export function itemsInRect(items: Item[], r: Rect): string[] {
  return items.filter(item => touchesRect(item, r)).map(i => i.id)
}

function touchesRect(item: Item, r: Rect): boolean {
  const b = itemBounds(item)
  if (b.x > r.x + r.w || b.x + b.w < r.x || b.y > r.y + r.h || b.y + b.h < r.y) return false
  if (b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h) return true
  // Ink under the box's middle (a filled shape, a fill, a stamp) counts.
  if (hitItem(item, r.x + r.w / 2, r.y + r.h / 2, 0)) return true
  const pad = item.kind === 'stroke' || item.kind === 'shape' ? item.size / 2 : 0
  const crosses = (segs: number[][]) => segs.some(([ax, ay, bx, by]) => segmentNearRect(ax, ay, bx, by, r, pad))
  switch (item.kind) {
    case 'stroke': {
      const p = item.pts
      if (p.length === 2) return segmentNearRect(p[0], p[1], p[0], p[1], r, pad)
      const segs: number[][] = []
      for (let i = 0; i + 3 < p.length; i += 2) segs.push([p[i], p[i + 1], p[i + 2], p[i + 3]])
      return crosses(segs)
    }
    case 'shape':
      return crosses(shapeSegments(item))
    case 'fill':
    case 'stamp':
      return crosses((item.kind === 'fill' ? item.rings : stampRings(item)).flatMap(ringSegments))
    case 'sticky':
    case 'text':
      return true // their bounds overlap the box
  }
}

function ringSegments(r: number[]): number[][] {
  const segs: number[][] = []
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) segs.push([r[j], r[j + 1], r[i], r[i + 1]])
  return segs
}

/** Whether the segment passes within `pad` of the rectangle (or through it). */
function segmentNearRect(ax: number, ay: number, bx: number, by: number, r: Rect, pad: number): boolean {
  const x1 = r.x - pad, y1 = r.y - pad, x2 = r.x + r.w + pad, y2 = r.y + r.h + pad
  const inside = (x: number, y: number) => x >= x1 && x <= x2 && y >= y1 && y <= y2
  if (inside(ax, ay) || inside(bx, by)) return true
  // Crossing: the segment meets one of the rectangle's sides.
  const sides = [[x1, y1, x2, y1], [x2, y1, x2, y2], [x2, y2, x1, y2], [x1, y2, x1, y1]]
  return sides.some(([cx, cy, dx, dy]) => segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) || distToSegment(cx, cy, ax, ay, bx, by) === 0)
}

function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx)
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
  return d1 * d2 < 0 && d3 * d4 < 0
}
