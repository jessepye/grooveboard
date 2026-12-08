// Zoom: how big the page is drawn. "Fit" fits the page in the part of the board the
// floating toolbar and bars leave free; from there you can zoom in to 200%, but never
// out past fit (children kept zooming out until the page was a stamp).

import { PAGE_HEIGHT, PAGE_WIDTH } from '@grooveboard/shared'
import type { ToolbarPosition } from './prefs'

export const MAX_ZOOM = 2
const MIN_FIT = 0.05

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
