// Drawing ink, shapes and stamps on a canvas 2D context. Stickies and text boxes are HTML on
// top of the canvas, so they are not drawn here.

import { byDrawingOrder, type Fill, type Item, type Shape, type Stamp, type Stroke } from '@grooveboard/shared'
import { stampRings } from './stamps'

export const HIGHLIGHTER_ALPHA = 0.35
export const LASER_FADE_MS = 5000
/** How long a laser point stays solid before it starts to fade. */
export const LASER_HOLD_MS = 1000
export const LASER_COLOR = '#F25B3A'

export function drawItems(ctx: CanvasRenderingContext2D, items: Item[]) {
  for (const item of [...items].sort(byDrawingOrder)) drawItem(ctx, item)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
}

export function drawItem(ctx: CanvasRenderingContext2D, item: Item) {
  if (item.kind === 'stroke') drawStroke(ctx, item)
  else if (item.kind === 'shape') drawShape(ctx, item)
  else if (item.kind === 'fill') drawFill(ctx, item)
  else if (item.kind === 'stamp') drawStamp(ctx, item)
}

export function drawStamp(ctx: CanvasRenderingContext2D, s: Pick<Stamp, 'stamp' | 'color' | 'x' | 'y' | 'size'>) {
  drawFill(ctx, { tool: 'pen', color: s.color, rings: stampRings(s) })
}

/** A stroke, or a pixel-eraser rub in progress (which cuts through what is beneath it). */
type Ink = Pick<Stroke, 'color' | 'size' | 'pts'> & { tool: Stroke['tool'] | 'eraser' }

export function drawStroke(ctx: CanvasRenderingContext2D, s: Ink) {
  const p = s.pts
  if (p.length < 2) return
  ctx.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over'
  ctx.globalAlpha = s.tool === 'highlighter' ? HIGHLIGHTER_ALPHA : 1
  if (p.length === 2) {
    ctx.fillStyle = s.color
    ctx.beginPath()
    ctx.arc(p[0], p[1], s.size / 2, 0, Math.PI * 2)
    ctx.fill()
    return
  }
  ctx.strokeStyle = s.color
  ctx.lineWidth = s.size
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(p[0], p[1])
  // Smooth through the midpoints of the recorded points.
  for (let i = 2; i + 3 < p.length; i += 2) {
    ctx.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2)
  }
  ctx.lineTo(p[p.length - 2], p[p.length - 1])
  ctx.stroke()
}

/** What is left of rubbed-out ink: its outline, filled. */
export function drawFill(ctx: CanvasRenderingContext2D, f: Pick<Fill, 'tool' | 'color' | 'rings'>) {
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = f.tool === 'highlighter' ? HIGHLIGHTER_ALPHA : 1
  ctx.fillStyle = f.color
  ctx.beginPath()
  for (const r of f.rings) {
    ctx.moveTo(r[0], r[1])
    for (let i = 2; i + 1 < r.length; i += 2) ctx.lineTo(r[i], r[i + 1])
    ctx.closePath()
  }
  ctx.fill('evenodd')
}

export function drawShape(ctx: CanvasRenderingContext2D, s: Pick<Shape, 'shape' | 'color' | 'size' | 'x1' | 'y1' | 'x2' | 'y2' | 'filled'>) {
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.strokeStyle = s.color
  ctx.lineWidth = s.size
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const x = Math.min(s.x1, s.x2)
  const y = Math.min(s.y1, s.y2)
  const w = Math.abs(s.x2 - s.x1)
  const h = Math.abs(s.y2 - s.y1)
  switch (s.shape) {
    case 'rect':
      if (s.filled) {
        ctx.fillStyle = s.color
        ctx.fillRect(x, y, w, h)
      }
      ctx.strokeRect(x, y, w, h)
      return
    case 'ellipse':
      ctx.beginPath()
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
      if (s.filled) {
        ctx.fillStyle = s.color
        ctx.fill()
      }
      ctx.stroke()
      return
    case 'line':
    case 'arrow':
      ctx.beginPath()
      ctx.moveTo(s.x1, s.y1)
      ctx.lineTo(s.x2, s.y2)
      if (s.shape === 'arrow' && (w || h)) {
        const [l, r] = arrowHead(s.x1, s.y1, s.x2, s.y2, s.size)
        ctx.moveTo(l[0], l[1])
        ctx.lineTo(s.x2, s.y2)
        ctx.lineTo(r[0], r[1])
      }
      ctx.stroke()
  }
}

/** The two back corners of an arrow's head at (x2, y2). */
export function arrowHead(x1: number, y1: number, x2: number, y2: number, size: number): [number, number][] {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const len = Math.min(Math.hypot(x2 - x1, y2 - y1) * 0.4, 12 + size * 3)
  const spread = Math.PI / 7
  return [
    [x2 - len * Math.cos(angle - spread), y2 - len * Math.sin(angle - spread)],
    [x2 - len * Math.cos(angle + spread), y2 - len * Math.sin(angle + spread)],
  ]
}

/** How visible a laser point is `age` ms after it was drawn: solid for
 * LASER_HOLD_MS, then fading slowly at first and quickly at the end (1 − p³). */
export function laserAlpha(age: number) {
  if (age <= LASER_HOLD_MS) return 1
  const p = (age - LASER_HOLD_MS) / (LASER_FADE_MS - LASER_HOLD_MS)
  return p >= 1 ? 0 : 1 - p ** 3
}

/** A laser trail that fades point by point. Each point gets its own piece of the
 * line, running from halfway back to the previous point to halfway on to the next,
 * with flat ends: pieces meet edge to edge, so see-through pieces never overlap
 * (overlapping round ends showed as bright dots at every point). */
export function drawLaser(ctx: CanvasRenderingContext2D, pts: number[], times: number[], now: number, color = LASER_COLOR, size = 6) {
  ctx.globalCompositeOperation = 'source-over'
  ctx.lineCap = 'butt'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.shadowColor = color
  ctx.shadowBlur = 8
  ctx.lineWidth = size
  const n = Math.min(times.length, pts.length / 2)
  const mid = (a: number, b: number): [number, number] => [(pts[a * 2] + pts[b * 2]) / 2, (pts[a * 2 + 1] + pts[b * 2 + 1]) / 2]
  for (let k = 0; n > 1 && k < n; k++) {
    const a = laserAlpha(now - times[k])
    if (a <= 0) continue
    ctx.globalAlpha = a
    const [sx, sy] = k > 0 ? mid(k - 1, k) : [pts[0], pts[1]]
    const [ex, ey] = k < n - 1 ? mid(k, k + 1) : [pts[k * 2], pts[k * 2 + 1]]
    ctx.beginPath()
    ctx.moveTo(sx, sy)
    ctx.lineTo(pts[k * 2], pts[k * 2 + 1])
    ctx.lineTo(ex, ey)
    ctx.stroke()
  }
  const last = times.length - 1
  if (last >= 0 && laserAlpha(now - times[last]) > 0) {
    ctx.globalAlpha = laserAlpha(now - times[last])
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(pts[last * 2], pts[last * 2 + 1], size * 0.8, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.shadowBlur = 0
  ctx.globalAlpha = 1
}
