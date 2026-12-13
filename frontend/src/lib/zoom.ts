// Zoom: how big the page is drawn. "Fit" fits the page in the part of the board the
// floating toolbar and bars leave free; from there you can zoom in to 200%, but never
// out past fit (children kept zooming out until the page was a stamp).

import { PAGE_HEIGHT, PAGE_WIDTH } from '@grooveboard/shared'
import type { ToolbarPosition } from './prefs'

export const MAX_ZOOM = 2
const MIN_FIT = 0.05
/** Space left between the floating controls and the page. */
export const GAP = 12

export interface Box { left: number; top: number; right: number; bottom: number }
export interface Insets { left: number; top: number; right: number; bottom: number }

export interface Floating {
  /** The tool dock, and the side of the board it sits on. */
  toolbar?: Box | null
  position: ToolbarPosition
  /** The bar across the top. */
  topbar?: Box | null
  /** Controls along the bottom (page tabs, zoom). */
  bottom: Box[]
  /** Space to leave between them and the page. */
  gap: number
}

/** How much of each edge of the board (`wrap`) the floating controls cover. */
export function floatingInsets(wrap: Box, f: Floating): Insets {
  const { gap } = f
  const insets = { left: gap, top: gap, right: gap, bottom: gap }
  if (f.topbar) insets.top = Math.max(insets.top, f.topbar.bottom - wrap.top + gap)
  if (f.bottom.length) insets.bottom = Math.max(insets.bottom, wrap.bottom - Math.min(...f.bottom.map(b => b.top)) + gap)
  const t = f.toolbar
  if (t) {
    if (f.position === 'left') insets.left = Math.max(insets.left, t.right - wrap.left + gap)
    else if (f.position === 'right') insets.right = Math.max(insets.right, wrap.right - t.left + gap)
    else if (f.position === 'top') insets.top = Math.max(insets.top, t.bottom - wrap.top + gap)
    else insets.bottom = Math.max(insets.bottom, wrap.bottom - t.top + gap)
  }
  return insets
}

/** The scale that fits the whole page in a `width`×`height` board, inside `insets`. */
export function fitScale(width: number, height: number, insets: Insets): number {
  const s = Math.min(
    (width - insets.left - insets.right) / PAGE_WIDTH,
    (height - insets.top - insets.bottom) / PAGE_HEIGHT,
  )
  return Math.max(MIN_FIT, Math.min(MAX_ZOOM, s))
}

/** What the board leaves for the tool dock, in screen pixels. */
export interface DockRoom {
  /** The board. */
  width: number
  height: number
  /** How far the top bar reaches down into the board, and the page controls up into it. */
  top: number
  bottom: number
  /** The dock: all its tools in a row, and how thick it is. */
  length: number
  thickness: number
}

/** Where app.css puts the dock: this far in from the left edge, or up from the bottom
 * (just above the page controls). */
const DOCK_LEFT = 16
const DOCK_BOTTOM = 64
/** How much bigger the page must get before the dock moves to the other side, so it
 * doesn't flip back and forth while a window is resized near the tipping point. */
const DOCK_STICKINESS = 1.03

/** The side for the dock that leaves the page the most room: down the left, or along
 * the bottom (right and top give the same room, so they're only picked by hand). A side
 * the whole dock fits along beats one it doesn't: a slightly bigger page isn't worth
 * tools out of reach. If it fits along neither, the side where more of it shows. */
export function roomiestSide(room: DockRoom, current: 'left' | 'bottom' = 'left'): 'left' | 'bottom' {
  const { width, height, top, bottom, length, thickness } = room
  const along = { left: height - top - bottom, bottom: width - 2 * DOCK_LEFT }
  const fits = { left: length <= along.left, bottom: length <= along.bottom }
  if (fits.left !== fits.bottom) return fits.left ? 'left' : 'bottom'
  if (!fits.left) return along.left >= along.bottom ? 'left' : 'bottom'
  const page = {
    left: fitScale(width, height, { left: DOCK_LEFT + thickness + GAP, right: GAP, top: top + GAP, bottom: bottom + GAP }),
    bottom: fitScale(width, height, { left: GAP, right: GAP, top: top + GAP, bottom: Math.max(bottom, DOCK_BOTTOM + thickness) + GAP }),
  }
  const other = current === 'left' ? 'bottom' : 'left'
  return page[other] > page[current] * DOCK_STICKINESS ? other : current
}

/** Keeps a zoom between fit and 200%. */
export function clampZoom(scale: number, fit: number): number {
  return Math.max(fit, Math.min(Math.max(fit, MAX_ZOOM), scale))
}

/** The zoom after a pinch that started `startDist` apart at `startScale` and is now `dist` apart. */
export function pinchZoom(startScale: number, startDist: number, dist: number, fit: number): number {
  return clampZoom(startScale * (dist / (startDist || 1)), fit)
}

/** The scroll position that puts page coordinate `pagePt` (drawn at `scale`, page edge
 * at `pageEdge` on screen with scroll `scroll`) under screen position `client`. */
export function anchorScroll(scroll: number, pageEdge: number, pagePt: number, scale: number, client: number): number {
  return scroll + pageEdge + pagePt * scale - client
}

/** How much of the board may be margin when a zoomed-in page is panned to an edge. */
export const PAN_MARGIN = 0.25

/** The space around the page: at fit, just room for the floating controls; zoomed in,
 * enough that the page can be panned until a quarter of the board (`width`×`height`) is
 * margin, so its edges don't feel pinned to the screen's. */
export function panPadding(insets: Insets, width: number, height: number, zoomed: boolean): Insets {
  if (!zoomed) return insets
  const x = width * PAN_MARGIN
  const y = height * PAN_MARGIN
  return {
    left: Math.max(insets.left, x),
    right: Math.max(insets.right, x),
    top: Math.max(insets.top, y),
    bottom: Math.max(insets.bottom, y),
  }
}
