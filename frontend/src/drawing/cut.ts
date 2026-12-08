// The pixel eraser: cutting what a rub covers out of strokes, shapes, stamps and fills.
//
// An item the rub touches is turned into its outline (the area the pen covered), the
// rub's area is taken out of it, and what is left becomes one fill per separate piece.
// The pieces are ordinary items, so they move with the move tool like anything else,
// and a rub can take a bite out of the edge of a thick stroke.
//
// Clipper2 does the geometry in whole numbers: coordinates are scaled by 10, which is
// exact for the tenths that coordinates are rounded to.

import {
  ClipType, EndType, FillRule, JoinType, PolyTree64,
  areaPaths, booleanOpWithPolyTree, getBoundsPaths, inflatePaths, simplifyPaths,
  type Path64, type Paths64, type PolyPath64, type Rect64,
} from 'clipper2-ts'
import { LIMITS, type Fill, type InkTool, type Item, type Shape, type Stamp, type Stroke } from '@grooveboard/shared'
import { shapeSegments } from '../lib/geometry'
import { arrowHead } from './render'
import { stampRings } from './stamps'

const SCALE = 10
/** How far a curve may stray from a true arc or curve: a fifth of a logical pixel. */
const ARC_TOLERANCE = 0.2 * SCALE
/** Pieces smaller than this (in square logical px) are crumbs nobody would see. */
const MIN_PIECE_AREA = 2

export interface Rub {
  area: Paths64
  bounds: Rect64
}

/** The area a rub covers: its path widened by the eraser's size, with round ends. */
export function prepareRub(pts: number[], size: number): Rub {
  const area = widen([centerline(pts, false)], size, EndType.Round)
  return { area, bounds: getBoundsPaths(area) }
}

/** What is left of `item` after `rub`: null if the rub missed it (or it can't be cut),
 * otherwise the pieces, which take its place (none if it was rubbed out completely). */
export function cutItem(item: Item, rub: Rub, newId: () => string, u: number): Fill[] | null {
  if (item.kind !== 'stroke' && item.kind !== 'shape' && item.kind !== 'fill' && item.kind !== 'stamp') return null
  const shape = outlineOf(item)
  if (!overlaps(getBoundsPaths(shape), rub.bounds)) return null
  const tree = new PolyTree64()
  booleanOpWithPolyTree(ClipType.Difference, shape, rub.area, tree, FillRule.EvenOdd)
  const left = treePieces(tree)
  const before = Math.abs(areaPaths(shape))
  const after = left.reduce((sum, p) => sum + Math.abs(areaPaths(p)), 0)
  if (before - after < MIN_PIECE_AREA * SCALE * SCALE * 0.01) return null

  const tool: InkTool = item.kind === 'shape' || item.kind === 'stamp' ? 'pen' : item.tool
  const pieces: Fill[] = []
  for (const piece of left) {
    if (Math.abs(areaPaths(piece)) < MIN_PIECE_AREA * SCALE * SCALE) continue
    const rings = fitLimits(piece)
    if (rings.length) pieces.push({ kind: 'fill', id: newId(), t: item.t, u, tool, color: item.color, rings })
  }
  return pieces
}

/** A shape or stamp as a fill of the same look, in its place (same id and times): for
 * turning it at an angle a shape or stamp can't hold (transform.ts). */
export function asFill(item: Shape | Stamp): Fill {
  const tree = new PolyTree64()
  booleanOpWithPolyTree(ClipType.Union, outlineOf(item), [], tree, FillRule.NonZero)
  return { kind: 'fill', id: item.id, t: item.t, u: item.u, tool: 'pen', color: item.color, rings: fitLimits(treePieces(tree).flat()) }
}

// ─── outlines ────────────────────────────────────────────────────────────────

/** The area an item covers, as Clipper paths. */
export function outlineOf(item: Stroke | Shape | Fill | Stamp): Paths64 {
  switch (item.kind) {
    case 'fill':
      return item.rings.map(r => toPath(r))
    case 'stamp':
      return stampRings(item).map(r => toPath(r))
    case 'stroke':
      return widen([centerline(item.pts, true)], item.size, EndType.Round)
    case 'shape':
      return shapeOutline(item)
  }
}

function shapeOutline(s: Shape): Paths64 {
  const { x1, y1, x2, y2 } = s
  switch (s.shape) {
    // A filled shape covers its inside as well as its outline: the polygon grown by
    // half the outline's width.
    case 'rect':
      return widen([toPath([x1, y1, x2, y1, x2, y2, x1, y2])], s.size, s.filled ? EndType.Polygon : EndType.Joined)
    case 'ellipse': {
      // shapeSegments gives the ellipse as a closed polygon.
      const ring = shapeSegments(s).flatMap(([ax, ay]) => [ax, ay])
      return widen([toPath(ring)], s.size, s.filled ? EndType.Polygon : EndType.Joined)
    }
    case 'line':
      return widen([toPath([x1, y1, x2, y2])], s.size, EndType.Round)
    case 'arrow': {
      const paths = [toPath([x1, y1, x2, y2])]
      if (x1 !== x2 || y1 !== y2) {
        const [l, r] = arrowHead(x1, y1, x2, y2, s.size)
        paths.push(toPath([l[0], l[1], x2, y2, r[0], r[1]]))
      }
      return widen(paths, s.size, EndType.Round)
    }
  }
}

/** Open or closed paths widened to `size`, with round joins (as the canvas draws them). */
function widen(paths: Paths64, size: number, end: EndType): Paths64 {
  return inflatePaths(paths, (size / 2) * SCALE, JoinType.Round, end, 2, ARC_TOLERANCE)
}

/** The path a stroke is drawn along. Strokes are drawn as quadratic curves through the
 * midpoints of their points (render.ts); `smooth` follows those curves. */
function centerline(p: number[], smooth: boolean): Path64 {
  if (p.length <= 4 || !smooth) return toPath(p)
  const out: number[] = [p[0], p[1]]
  let sx = p[0]
  let sy = p[1]
  for (let i = 2; i + 3 < p.length; i += 2) {
    const cx = p[i], cy = p[i + 1]
    const ex = (p[i] + p[i + 2]) / 2, ey = (p[i + 1] + p[i + 3]) / 2
    const steps = Math.min(16, Math.max(1, Math.ceil((Math.hypot(cx - sx, cy - sy) + Math.hypot(ex - cx, ey - cy)) / 4)))
    for (let k = 1; k <= steps; k++) {
      const t = k / steps
      const a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t
      out.push(a * sx + b * cx + c * ex, a * sy + b * cy + c * ey)
    }
    sx = ex
    sy = ey
  }
  out.push(p[p.length - 2], p[p.length - 1])
  return toPath(out)
}

// ─── pieces ──────────────────────────────────────────────────────────────────

/** Each outer ring with its holes. An island inside a hole is a piece of its own. */
function treePieces(tree: PolyPath64): Paths64[] {
  const pieces: Paths64[] = []
  const visit = (outer: PolyPath64) => {
    const piece: Paths64 = [outer.poly!]
    for (let i = 0; i < outer.count; i++) {
      const hole = outer.child(i)
      piece.push(hole.poly!)
      for (let j = 0; j < hole.count; j++) visit(hole.child(j))
    }
    pieces.push(piece)
  }
  for (let i = 0; i < tree.count; i++) visit(tree.child(i))
  return pieces
}

/** A piece as flat rings in logical units, simplified until it fits the limits. Holes
 * too small to see are dropped first. */
function fitLimits(piece: Paths64): number[][] {
  let paths = piece.filter((p, i) => i === 0 || Math.abs(areaPaths([p])) >= MIN_PIECE_AREA * SCALE * SCALE)
  for (let epsilon = 0.25 * SCALE; ; epsilon *= 2) {
    const simple = simplifyPaths(paths, epsilon, true).filter(p => p.length >= 3)
    if (!simple.length) return []
    const rings = simple.slice(0, LIMITS.maxFillRings).map(fromPath)
    if (rings.reduce((sum, r) => sum + r.length, 0) <= LIMITS.maxFillPoints * 2) return rings
    paths = simple
  }
}

const toPath = (flat: number[]): Path64 => {
  const path: Path64 = []
  for (let i = 0; i + 1 < flat.length; i += 2) path.push({ x: Math.round(flat[i] * SCALE), y: Math.round(flat[i + 1] * SCALE) })
  return path
}

const fromPath = (path: Path64): number[] => path.flatMap(pt => [pt.x / SCALE, pt.y / SCALE])

const overlaps = (a: Rect64, b: Rect64) => a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom
