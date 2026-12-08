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
import { stampRings } from './stamps'

export type Tool = 'select' | 'pen' | 'highlighter' | 'eraser' | 'sticky' | 'text' | 'shape' | 'stamp' | 'laser'
export type ColorTool = 'pen' | 'highlighter' | 'shape' | 'text' | 'stamp'
export type SizeTool = 'pen' | 'highlighter' | 'eraser' | 'shape' | 'text' | 'stamp'
export type EraserMode = 'pixel' | 'stroke'

export interface ToolSettings {
  tool: Tool
  eraserMode: EraserMode
  shape: ShapeKind
  stamp: StampKind
  colors: Record<ColorTool, string>
  /** The color of new sticky notes. */
  stickyColor: string
  sizes: Record<SizeTool, number>
}

export const DEFAULT_SETTINGS: ToolSettings = {
  tool: 'pen',
  eraserMode: 'pixel',
  shape: 'rect',
  stamp: 'star',
  colors: { pen: '#2A2118', highlighter: '#F8E16C', shape: '#2A2118', text: '#2A2118', stamp: '#FFB23F' },
  stickyColor: '#FFE066',
  sizes: { pen: 4, highlighter: 5, eraser: 8, shape: 4, text: 28, stamp: 48 },
}

/** What a gesture needs from the board: BoardSession plus the current page. */
export interface GestureTarget {
  page: number
  items(): Item[]
  add(page: number, items: Item[], opts?: { group?: string }): void
  update(page: number, item: Item, opts?: { before?: Item }): void
  remove(page: number, ids: string[], opts?: { group?: string }): void
  live(page: number, ink: LiveInk): void
  nextTime(): number
}

export type Preview =
  | { kind: 'ink'; tool: Stroke['tool'] | 'eraser'; color: string; size: number; pts: number[] }
  | { kind: 'shape'; shape: ShapeKind; color: string; size: number; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'laser'; pts: number[]; times: number[] }
  | { kind: 'stamp'; stamp: StampKind; color: string; size: number; x: number; y: number; rot: number }

export interface Gesture {
  kind: 'ink' | 'erase-pixel' | 'erase-stroke' | 'shape' | 'stamp' | 'laser' | 'move'
  /** What to draw on the overlay while the gesture lasts. */
  preview: Preview | null
  /** The item the move tool picked up. */
  selected: string | null
  move(x: number, y: number, now: number, shift?: boolean): void
  end(now: number): void
  cancel(): void
  /** Points drawn since the last call, to show others while drawing. */
  takeLive(): LiveInk | null
}

const MIN_POINT_DISTANCE = 1.5
const MOVE_HIT_RADIUS = 8
/** How far the pointer must go before a stamp turns to follow it. */
const STAMP_TURN_DISTANCE = 12

export function startGesture(target: GestureTarget, s: ToolSettings, x: number, y: number, now: number): Gesture | null {
  switch (s.tool) {
    case 'pen':
    case 'highlighter':
      return inkGesture(target, s.tool, s.colors[s.tool], s.tool === 'highlighter' ? s.sizes.highlighter * 4 : s.sizes.pen, x, y)
    case 'eraser':
      return s.eraserMode === 'pixel'
        ? pixelEraser(target, s.sizes.eraser * 3, x, y)
        : strokeEraser(target, s.sizes.eraser, x, y)
    case 'shape':
      return shapeGesture(target, s.shape, s.colors.shape, s.sizes.shape, x, y)
    case 'stamp':
      return stampGesture(target, s.stamp, s.colors.stamp, s.sizes.stamp, x, y)
    case 'laser':
      return laserGesture(x, y, now)
    case 'select':
      return moveGesture(target, x, y)
    default:
      return null
  }
}

function inkGesture(target: GestureTarget, tool: Stroke['tool'], color: string, size: number, x: number, y: number): Gesture {
  const group = newItemId()
  let id = newItemId()
  let pts: number[] = []
  appendPoint(pts, x, y, 0)
  let liveSent = 0
  const preview: Preview = { kind: 'ink', tool, color, size, pts }

  const commit = (points: number[]) => {
    const t = target.nextTime()
    target.add(target.page, [{ id, t, u: t, kind: 'stroke', tool, color, size, pts: points }], { group })
  }

  return {
    kind: 'ink',
    preview,
    selected: null,
    move(mx, my) {
      appendPoint(pts, mx, my, MIN_POINT_DISTANCE)
      if (pts.length >= LIMITS.maxStrokePoints * 2) {
        // Long scribble: save this piece and carry on from its last point.
        commit(pts)
        id = newItemId()
        pts = pts.slice(-2)
        liveSent = 0
        preview.pts = pts
      }
    },
    end() {
      commit(pts)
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
    selected: null,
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
    selected: null,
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

function shapeGesture(target: GestureTarget, shape: ShapeKind, color: string, size: number, x: number, y: number): Gesture {
  const preview = { kind: 'shape' as const, shape, color, size, x1: roundCoord(x), y1: roundCoord(y), x2: roundCoord(x), y2: roundCoord(y) }
  return {
    kind: 'shape',
    preview,
    selected: null,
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
      target.add(target.page, [{ id: newItemId(), t, u: t, kind: 'shape', shape, color, size, x1, y1, x2, y2 }])
    },
    cancel() {},
    takeLive: () => null,
  }
}

/** A tap puts the stamp down upright; pressing and dragging turns it to face the
 * pointer (an arrow points where you drag), in 45° steps with shift held. */
function stampGesture(target: GestureTarget, stamp: StampKind, color: string, size: number, x: number, y: number): Gesture {
  const preview = { kind: 'stamp' as const, stamp, color, size, x: roundCoord(x), y: roundCoord(y), rot: 0 }
  return {
    kind: 'stamp',
    preview,
    selected: null,
    move(mx, my, _now, shift) {
      const dx = mx - preview.x
      const dy = my - preview.y
      if (Math.hypot(dx, dy) < STAMP_TURN_DISTANCE) return
      const step = shift ? 45 : 1
      const deg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI / step) * step
      preview.rot = deg === -180 ? 180 : deg + 0
    },
    end() {
      const t = target.nextTime()
      const { x: px, y: py, rot } = preview
      target.add(target.page, [{ id: newItemId(), t, u: t, kind: 'stamp', stamp, color, size, x: px, y: py, rot }])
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
    selected: null,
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

function moveGesture(target: GestureTarget, x: number, y: number): Gesture | null {
  const original = [...target.items()].reverse().find(i => hitItem(i, x, y, MOVE_HIT_RADIUS))
  if (!original) return null
  const b = itemBounds(original)
  let current: Item = original
  let moved = false
  return {
    kind: 'move',
    preview: null,
    selected: original.id,
    move(mx, my) {
      // Keep the item on the page (if it fits).
      const dx = clamp(mx - x, -b.x, PAGE_WIDTH - b.x - b.w)
      const dy = clamp(my - y, -b.y, PAGE_HEIGHT - b.y - b.h)
      if (!dx && !dy && !moved) return
      moved = true
      current = { ...translateItem(original, dx, dy), u: target.nextTime() }
      target.update(target.page, current)
    },
    end() {
      if (moved) target.update(target.page, { ...current, u: target.nextTime() }, { before: original })
    },
    cancel() {
      if (moved) target.update(target.page, { ...original, u: target.nextTime() })
    },
    takeLive: () => null,
  }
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

export const STICKY_COLORS = [
  { name: 'Lemon', value: '#FFE066' },
  { name: 'Mango', value: '#FFB23F' },
  { name: 'Bubblegum', value: '#F08AB8' },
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
