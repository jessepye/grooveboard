// What a press-drag-release on the page does with each tool, kept free of React and the
// DOM so it is testable. The page component turns pointer events into calls here
// (startGesture, move, end) and draws `preview` on the overlay canvas.
//
// Stickies and text boxes are HTML elements: placing, dragging and typing in them is
// handled by their components, with newSticky/newText/translateItem from here.

import {
  LIMITS, PAGE_HEIGHT, PAGE_WIDTH, STICKY_SIZE, newItemId,
  type Item, type LiveInk, type ShapeKind, type StampKind, type Sticky, type Stroke, type TextBox,
} from '@grooveboard/shared'
import { appendPoint, hitItem, roundCoord } from '../lib/geometry'
import { cutItem, prepareRub } from './cut'
import { recognizeShape } from './recognize'
import { stampRings } from './stamps'
import { groupBounds, itemsInRect, transformItem, type Rect, type Transform } from './transform'

export type Tool = 'select' | 'pen' | 'highlighter' | 'eraser' | 'sticky' | 'text' | 'shape' | 'stamp' | 'laser'
export type ColorTool = 'pen' | 'highlighter' | 'shape' | 'text' | 'stamp'
export type SizeTool = 'pen' | 'highlighter' | 'eraser' | 'shape' | 'text' | 'stamp'
export type EraserMode = 'pixel' | 'stroke'

export interface ToolSettings {
  tool: Tool
  eraserMode: EraserMode
  shape: ShapeKind
  /** New rectangles and circles are filled in. */
  shapeFill: boolean
  /** A pen stroke held still at the end snaps to a line, circle or box. Off unless
   * turned on in Settings (it comes from Prefs, not the toolbar). */
  snapShapes: boolean
  stamp: StampKind
  colors: Record<ColorTool, string>
  /** The color of new sticky notes. */
  stickyColor: string
  sizes: Record<SizeTool, number>
}

export const DEFAULT_SETTINGS: ToolSettings = {
  tool: 'pen',
  eraserMode: 'stroke',
  shape: 'rect',
  shapeFill: false,
  snapShapes: false,
  stamp: 'star',
  colors: { pen: '#2A2118', highlighter: '#F8E16C', shape: '#2A2118', text: '#2A2118', stamp: '#FFB23F' },
  stickyColor: '#FFE066',
  sizes: { pen: 4, highlighter: 5, eraser: 8, shape: 4, text: 28, stamp: 24 },
}

/** What a gesture needs from the board: BoardSession plus the current page. */
export interface GestureTarget {
  page: number
  items(): Item[]
  add(page: number, items: Item[], opts?: { group?: string }): void
  update(page: number, item: Item, opts?: { before?: Item; group?: string }): void
  remove(page: number, ids: string[], opts?: { group?: string }): void
  live(page: number, ink: LiveInk): void
  nextTime(): number
}

export type Preview =
  | { kind: 'ink'; tool: Stroke['tool'] | 'eraser'; color: string; size: number; pts: number[] }
  | { kind: 'shape'; shape: ShapeKind; color: string; size: number; x1: number; y1: number; x2: number; y2: number; filled?: true }
  | { kind: 'marquee'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'laser'; pts: number[]; times: number[] }
  | { kind: 'stamp'; stamp: StampKind; color: string; size: number; x: number; y: number }

/** The handles on the selection box: a corner resizes, `rotate` turns. */
export type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'rotate'

/** What the move tool needs to know when a press starts. */
export interface SelectContext {
  /** What's selected now. */
  selection: string[]
  /** Shift held: add to the selection (or take out of it). */
  shift?: boolean
  /** The press is on one of the selection box's handles. */
  handle?: Handle
  /** The press is on this item (a sticky note or text box, which are not on the canvas). */
  on?: string
  /** How near a line a press still picks it (page units) when nothing is closer: a
   * fingertip covers more of the page than a mouse pointer. */
  reach?: number
}

export interface Gesture {
  kind: 'ink' | 'erase-pixel' | 'erase-stroke' | 'shape' | 'stamp' | 'laser' | 'move' | 'scale' | 'rotate' | 'marquee' | 'select'
  /** What to draw on the overlay while the gesture lasts. */
  preview: Preview | null
  /** What is selected: set when the gesture starts, and (for a selection box) when it ends. */
  selection: string[]
  /** While turning a selection: its box as it was, and how far it has turned. */
  box?: (Rect & { angle: number }) | null
  move(x: number, y: number, now: number, shift?: boolean): void
  /** Called now and then while the pointer is down: the pen snaps a held stroke to a
   * shape. Returns whether the preview changed. */
  hold?(now: number): boolean
  end(now: number): void
  cancel(): void
  /** Points drawn since the last call, to show others while drawing. */
  takeLive(): LiveInk | null
}

const MIN_POINT_DISTANCE = 1.5
const MOVE_HIT_RADIUS = 8
/** Holding the pen this still (logical px) … */
export const HOLD_RADIUS = 5
/** … for this long (ms) at the end of a stroke snaps it to a shape. */
export const HOLD_MS = 600
/** A turned selection snaps upright within this angle (radians, about 5°). */
const UPRIGHT_SNAP = (5 * Math.PI) / 180
/** The smallest a resized selection gets, across (logical px). */
const MIN_GROUP_SIZE = 10

export function startGesture(target: GestureTarget, s: ToolSettings, x: number, y: number, now: number, ctx: SelectContext = { selection: [] }): Gesture | null {
  switch (s.tool) {
    case 'pen':
    case 'highlighter':
      return inkGesture(target, s.tool, s.colors[s.tool], s.tool === 'highlighter' ? s.sizes.highlighter * 4 : s.sizes.pen, x, y, now, s.snapShapes)
    case 'eraser':
      return s.eraserMode === 'pixel'
        ? pixelEraser(target, s.sizes.eraser * 3, x, y)
        : strokeEraser(target, s.sizes.eraser, x, y)
    case 'shape':
      return shapeGesture(target, s.shape, s.colors.shape, s.sizes.shape, s.shapeFill, x, y)
    case 'stamp':
      return stampGesture(target, s.stamp, s.colors.stamp, s.sizes.stamp, x, y)
    case 'laser':
      return laserGesture(x, y, now)
    case 'select':
      return selectGesture(target, ctx, x, y)
    default:
      return null
  }
}

/** Pen and highlighter. With `snap` on, holding the pen still at the end of a stroke that
 * is roughly a line, circle or box snaps it to that shape (recognize.ts); moving on goes
 * back to ink. */
function inkGesture(target: GestureTarget, tool: Stroke['tool'], color: string, size: number, x: number, y: number, now: number, snap: boolean): Gesture {
  const group = newItemId()
  let id = newItemId()
  let pts: number[] = []
  appendPoint(pts, x, y, 0)
  let liveSent = 0
  let split = false
  let still = { x, y, at: now }
  const ink: Preview = { kind: 'ink', tool, color, size, pts }

  const commit = (points: number[]) => {
    const t = target.nextTime()
    target.add(target.page, [{ id, t, u: t, kind: 'stroke', tool, color, size, pts: points }], { group })
  }

  const g: Gesture = {
    kind: 'ink',
    preview: ink,
    selection: [],
    move(mx, my, t) {
      if (Math.hypot(mx - still.x, my - still.y) > HOLD_RADIUS) {
        still = { x: mx, y: my, at: t }
        g.preview = ink // moved on: back to ink
      }
      appendPoint(pts, mx, my, MIN_POINT_DISTANCE)
      if (pts.length >= LIMITS.maxStrokePoints * 2) {
        // Long scribble: save this piece and carry on from its last point.
        commit(pts)
        split = true
        id = newItemId()
        pts = pts.slice(-2)
        liveSent = 0
        ink.pts = pts
      }
    },
    end() {
      const p = g.preview
      if (p?.kind === 'shape') {
        const t = target.nextTime()
        target.add(target.page, [{ id, t, u: t, kind: 'shape', shape: p.shape, color, size, x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2 }], { group })
      } else commit(pts)
    },
    cancel() {},
    takeLive() {
      if (pts.length <= liveSent) return null
      const from = Math.max(0, liveSent)
      const chunk = pts.slice(from, from + LIMITS.maxLivePoints)
      liveSent = from + chunk.length
      return { id, tool, color, size, pts: chunk }
    },
  }
  if (tool === 'pen' && snap) {
    g.hold = t => {
      if (g.preview !== ink || split || t - still.at < HOLD_MS) return false
      const shape = recognizeShape(pts)
      if (!shape) return false
      g.preview = { kind: 'shape', color, size, ...shape }
      return true
    }
  }
  return g
}

/** Rubs out what it passes over. While rubbing, `preview` is drawn over the page to cut
 * through the ink on screen; when the pointer lifts, every item the rub touched is
 * replaced by the pieces left of it (cut.ts). Ink drawn after the rub began is left alone. */
function pixelEraser(target: GestureTarget, size: number, x: number, y: number): Gesture {
  const began = target.nextTime()
  const pts: number[] = []
  appendPoint(pts, x, y, 0)
  return {
    kind: 'erase-pixel',
    preview: { kind: 'ink', tool: 'eraser', color: '#000000', size, pts },
    selection: [],
    move(mx, my) {
      appendPoint(pts, mx, my, MIN_POINT_DISTANCE)
    },
    end() {
      const rub = prepareRub(pts, size)
      const removed: string[] = []
      const added: Item[] = []
      let u = 0
      for (const item of target.items()) {
        if (item.t >= began) continue
        u ||= target.nextTime()
        const pieces = cutItem(item, rub, newItemId, u)
        if (!pieces) continue
        removed.push(item.id)
        added.push(...pieces)
      }
      const group = newItemId()
      if (added.length) target.add(target.page, added, { group })
      if (removed.length) target.remove(target.page, removed, { group })
    },
    cancel() {},
    takeLive: () => null,
  }
}

function strokeEraser(target: GestureTarget, radius: number, x: number, y: number): Gesture {
  const group = newItemId()
  let lastX = x
  let lastY = y
  const eraseAt = (px: number, py: number) => {
    const hits = target.items().filter(i => hitItem(i, px, py, radius)).map(i => i.id)
    if (hits.length) target.remove(target.page, hits, { group })
  }
  eraseAt(x, y)
  return {
    kind: 'erase-stroke',
    preview: null,
    selection: [],
    move(mx, my) {
      // Check along the way too, so a quick swipe doesn't skip over lines.
      const steps = Math.max(1, Math.ceil(Math.hypot(mx - lastX, my - lastY) / (radius / 2)))
      for (let i = 1; i <= steps; i++) eraseAt(lastX + ((mx - lastX) * i) / steps, lastY + ((my - lastY) * i) / steps)
      lastX = mx
      lastY = my
    },
    end() {},
    cancel() {},
    takeLive: () => null,
  }
}

function shapeGesture(target: GestureTarget, shape: ShapeKind, color: string, size: number, fill: boolean, x: number, y: number): Gesture {
  const filled = fill && (shape === 'rect' || shape === 'ellipse') ? { filled: true as const } : {}
  const preview = { kind: 'shape' as const, shape, color, size, x1: roundCoord(x), y1: roundCoord(y), x2: roundCoord(x), y2: roundCoord(y), ...filled }
  return {
    kind: 'shape',
    preview,
    selection: [],
    move(mx, my, _now, shift) {
      let dx = mx - preview.x1
      let dy = my - preview.y1
      if (shift) {
        if (shape === 'line' || shape === 'arrow') {
          // Snap to 45°.
          const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
          const len = Math.hypot(dx, dy)
          dx = Math.cos(angle) * len
          dy = Math.sin(angle) * len
        } else {
          const side = Math.max(Math.abs(dx), Math.abs(dy))
          dx = Math.sign(dx || 1) * side
          dy = Math.sign(dy || 1) * side
        }
      }
      preview.x2 = roundCoord(preview.x1 + dx)
      preview.y2 = roundCoord(preview.y1 + dy)
    },
    end() {
      const { x1, y1, x2, y2 } = preview
      if (Math.hypot(x2 - x1, y2 - y1) < 4) return
      const t = target.nextTime()
      target.add(target.page, [{ id: newItemId(), t, u: t, kind: 'shape', shape, color, size, x1, y1, x2, y2, ...filled }])
    },
    cancel() {},
    takeLive: () => null,
  }
}

/** Puts the stamp down where the pointer was pressed. */
function stampGesture(target: GestureTarget, stamp: StampKind, color: string, size: number, x: number, y: number): Gesture {
  const preview = { kind: 'stamp' as const, stamp, color, size, x: roundCoord(x), y: roundCoord(y) }
  return {
    kind: 'stamp',
    preview,
    selection: [],
    move() {},
    end() {
      const t = target.nextTime()
      target.add(target.page, [{ id: newItemId(), t, u: t, kind: 'stamp', stamp, color, size, x: preview.x, y: preview.y }])
    },
    cancel() {},
    takeLive: () => null,
  }
}

function laserGesture(x: number, y: number, now: number): Gesture {
  const id = newItemId()
  const pts: number[] = []
  const times: number[] = []
  let liveSent = 0
  appendPoint(pts, x, y, 0)
  times.push(now)
  return {
    kind: 'laser',
    preview: { kind: 'laser', pts, times },
    selection: [],
    move(mx, my, t) {
      if (appendPoint(pts, mx, my, MIN_POINT_DISTANCE)) times.push(t)
    },
    end() {},
    cancel() {},
    takeLive() {
      if (pts.length <= liveSent) return null
      const chunk = pts.slice(liveSent, liveSent + LIMITS.maxLivePoints)
      liveSent += chunk.length
      return { id, tool: 'laser', color: '#F25B3A', size: 6, pts: chunk }
    },
  }
}

// ─── the move tool ──────────────────────────────────────────────────────────

/** What a press with the move tool does:
 *   on a handle of the selection box     resize (corners) or turn (`rotate`) the selection
 *   on an item                           select it (shift: add or take it out) and drag
 *                                        the selection
 *   inside the selection's box           drag the selection
 *   on empty paper                       drag out a box to select what it touches */
function selectGesture(target: GestureTarget, ctx: SelectContext, x: number, y: number): Gesture {
  const items = target.items()
  const selected = items.filter(i => ctx.selection.includes(i.id))
  if (ctx.handle && selected.length) return transformGesture(target, selected, ctx.handle, x, y)

  const topFirst = [...items].reverse()
  const near = (radius: number) => topFirst.find(i => hitItem(i, x, y, radius))
  const hit = ctx.on
    ? items.find(i => i.id === ctx.on)
    : near(MOVE_HIT_RADIUS) ?? (ctx.reach && ctx.reach > MOVE_HIT_RADIUS ? near(ctx.reach) : undefined)
  if (hit) {
    const already = ctx.selection.includes(hit.id)
    if (ctx.shift) {
      if (already) return pickGesture(ctx.selection.filter(id => id !== hit.id))
      return transformGesture(target, [...selected, hit], 'move', x, y)
    }
    return transformGesture(target, already ? selected : [hit], 'move', x, y)
  }
  const box = groupBounds(selected)
  if (box && !ctx.shift && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) {
    return transformGesture(target, selected, 'move', x, y)
  }
  return marqueeGesture(target, ctx, x, y)
}

/** Changes the selection and nothing else. */
function pickGesture(selection: string[]): Gesture {
  return { kind: 'select', preview: null, selection, move() {}, end() {}, cancel() {}, takeLive: () => null }
}

function marqueeGesture(target: GestureTarget, ctx: SelectContext, x: number, y: number): Gesture {
  const preview = { kind: 'marquee' as const, x1: roundCoord(x), y1: roundCoord(y), x2: roundCoord(x), y2: roundCoord(y) }
  const kept = ctx.shift ? ctx.selection : []
  const g: Gesture = {
    kind: 'marquee',
    preview,
    selection: kept,
    move(mx, my) {
      preview.x2 = roundCoord(mx)
      preview.y2 = roundCoord(my)
    },
    end() {
      const r = { x: Math.min(preview.x1, preview.x2), y: Math.min(preview.y1, preview.y2), w: Math.abs(preview.x2 - preview.x1), h: Math.abs(preview.y2 - preview.y1) }
      // A tap on empty paper selects nothing.
      const found = Math.max(r.w, r.h) < 3 ? [] : itemsInRect(target.items(), r)
      g.selection = [...new Set([...kept, ...found])]
    },
    cancel() {},
    takeLive: () => null,
  }
  return g
}

/** Moves, resizes or turns `originals` together. Every step shows for everyone as it
 * happens; letting go makes one undo step of the whole change. */
function transformGesture(target: GestureTarget, originals: Item[], mode: 'move' | Handle, x: number, y: number): Gesture {
  const b = groupBounds(originals)!
  const mid = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  // Resizing keeps the opposite corner still.
  const anchor = {
    x: mode === 'nw' || mode === 'sw' ? b.x + b.w : b.x,
    y: mode === 'nw' || mode === 'ne' ? b.y + b.h : b.y,
  }
  const startAngle = Math.atan2(y - mid.y, x - mid.x)
  let current: Transform = { cx: mid.x, cy: mid.y, scale: 1, angle: 0, dx: 0, dy: 0 }
  let moved = false
  const identity = (t: Transform) => t.scale === 1 && t.angle === 0 && t.dx === 0 && t.dy === 0

  const apply = (t: Transform, opts?: (orig: Item) => { before: Item; group: string }) => {
    let next = identity(t) ? originals : originals.map(o => transformItem(o, t))
    if (t.angle) {
      // Turning can swing part of the selection off the page: slide it back on, if it fits.
      const nb = groupBounds(next)!
      const dx = clamp(0, -nb.x, PAGE_WIDTH - nb.x - nb.w)
      const dy = clamp(0, -nb.y, PAGE_HEIGHT - nb.y - nb.h)
      if (dx || dy) next = next.map(i => translateItem(i, dx, dy))
      if (g.box) g.box = { ...b, x: b.x + dx, y: b.y + dy, angle: t.angle }
    }
    next.forEach((item, i) => target.update(target.page, { ...item, u: target.nextTime() }, opts?.(originals[i])))
  }

  const kind = mode === 'move' ? 'move' : mode === 'rotate' ? 'rotate' : 'scale'
  const g: Gesture = {
    kind,
    preview: null,
    selection: originals.map(i => i.id),
    box: null,
    move(mx, my, _now, shift) {
      let t: Transform
      if (mode === 'move') {
        // Keep the selection on the page (if it fits).
        t = { ...current, dx: clamp(mx - x, -b.x, PAGE_WIDTH - b.x - b.w), dy: clamp(my - y, -b.y, PAGE_HEIGHT - b.y - b.h) }
      } else if (mode === 'rotate') {
        let angle = Math.atan2(my - mid.y, mx - mid.x) - startAngle
        const step = shift ? Math.PI / 12 : Math.PI / 2 // shift: steps of 15°
        const snapped = Math.round(angle / step) * step
        if (shift || Math.abs(angle - snapped) < UPRIGHT_SNAP) angle = snapped
        angle = Math.atan2(Math.sin(angle), Math.cos(angle)) // −π…π
        if (Math.abs(angle) < 1e-9) angle = 0
        t = { ...current, angle }
        g.box = { ...b, angle } // apply() slides it with the selection
      } else {
        // Along the diagonal from the still corner, never flipping over, never off the page.
        const hx = x - anchor.x
        const hy = y - anchor.y
        let scale = ((mx - anchor.x) * hx + (my - anchor.y) * hy) / (hx * hx + hy * hy || 1)
        const right = anchor.x === b.x
        const down = anchor.y === b.y
        const room = Math.min(
          (right ? PAGE_WIDTH - b.x : b.x + b.w) / (b.w || 1),
          (down ? PAGE_HEIGHT - b.y : b.y + b.h) / (b.h || 1),
        )
        scale = clamp(scale, Math.min(1, MIN_GROUP_SIZE / Math.max(b.w, b.h, 1)), Math.max(1, room))
        t = { cx: anchor.x, cy: anchor.y, scale, angle: 0, dx: 0, dy: 0 }
      }
      if (!moved && identity(t)) return
      moved = true
      current = t
      apply(t)
    },
    end() {
      g.box = null
      if (!moved) return
      if (identity(current)) {
        apply(current)
        return
      }
      const group = newItemId()
      apply(current, orig => ({ before: orig, group }))
    },
    cancel() {
      g.box = null
      if (moved) apply({ ...current, scale: 1, angle: 0, dx: 0, dy: 0 })
    },
    takeLive: () => null,
  }
  return g
}

const clamp = (v: number, lo: number, hi: number) => (lo > hi ? 0 : Math.min(hi, Math.max(lo, v)))

export function translateItem(item: Item, dx: number, dy: number): Item {
  switch (item.kind) {
    case 'stroke':
      return { ...item, pts: item.pts.map((v, i) => roundCoord(v + (i % 2 ? dy : dx))) }
    case 'fill':
      return { ...item, rings: item.rings.map(r => r.map((v, i) => roundCoord(v + (i % 2 ? dy : dx)))) }
    case 'shape':
      return { ...item, x1: roundCoord(item.x1 + dx), y1: roundCoord(item.y1 + dy), x2: roundCoord(item.x2 + dx), y2: roundCoord(item.y2 + dy) }
    case 'sticky':
    case 'text':
    case 'stamp':
      return { ...item, x: roundCoord(item.x + dx), y: roundCoord(item.y + dy) }
  }
}

/** The box an item covers on the page (for text, an estimate from its length). */
export function itemBounds(item: Item): { x: number; y: number; w: number; h: number } {
  const box = (x1: number, y1: number, x2: number, y2: number, pad: number) => ({ x: x1 - pad, y: y1 - pad, w: x2 - x1 + 2 * pad, h: y2 - y1 + 2 * pad })
  switch (item.kind) {
    case 'stroke':
    case 'fill':
    case 'stamp': {
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity
      for (const p of item.kind === 'stroke' ? [item.pts] : item.kind === 'stamp' ? stampRings(item) : item.rings) {
        for (let i = 0; i + 1 < p.length; i += 2) {
          x1 = Math.min(x1, p[i]); x2 = Math.max(x2, p[i])
          y1 = Math.min(y1, p[i + 1]); y2 = Math.max(y2, p[i + 1])
        }
      }
      return box(x1, y1, x2, y2, item.kind === 'stroke' ? item.size / 2 : 0)
    }
    case 'shape':
      return box(Math.min(item.x1, item.x2), Math.min(item.y1, item.y2), Math.max(item.x1, item.x2), Math.max(item.y1, item.y2), item.size / 2)
    case 'sticky':
      return { x: item.x, y: item.y, w: STICKY_SIZE, h: STICKY_SIZE }
    case 'text': {
      const lines = item.text.split('\n')
      return { x: item.x, y: item.y, w: Math.max(...lines.map(l => l.length), 1) * item.size * 0.6, h: lines.length * item.size * 1.25 }
    }
  }
}

/** Shown in two rows of four, warm colors above and cool ones below. */
export const STICKY_COLORS = [
  { name: 'Lemon', value: '#FFE066' },
  { name: 'Mango', value: '#FFB23F' },
  { name: 'Coral', value: '#FF8F70' },
  { name: 'Bubblegum', value: '#F08AB8' },
  { name: 'Lime', value: '#B8E07A' },
  { name: 'Mint', value: '#5DD0A8' },
  { name: 'Sky', value: '#4FB3E8' },
  { name: 'Lavender', value: '#C9A8F0' },
]

/** A new, empty sticky note centered where you tapped, kept on the page. */
export function newSticky(x: number, y: number, color: string, t: number, random = Math.random): Sticky {
  return {
    id: newItemId(), t, u: t, kind: 'sticky',
    x: roundCoord(clamp(x - STICKY_SIZE / 2, 0, PAGE_WIDTH - STICKY_SIZE)),
    y: roundCoord(clamp(y - STICKY_SIZE / 2, 0, PAGE_HEIGHT - STICKY_SIZE)),
    color,
    rot: Math.round((random() - 0.5) * 40) / 10,
    text: '',
  }
}

export function newText(x: number, y: number, color: string, size: number, t: number): TextBox {
  return { id: newItemId(), t, u: t, kind: 'text', x: roundCoord(x), y: roundCoord(y), color, size, text: '' }
}
