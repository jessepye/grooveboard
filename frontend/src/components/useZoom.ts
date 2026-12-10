// The board's zoom: fits the page in the space the floating toolbar and bars leave
// free, zooms from there up to 200% with the slider, a pinch, or Ctrl+wheel (a
// trackpad pinch; Safari's own gesture events for one), and pans with two fingers, or
// one finger off the page. With a mouse or pen it pans by dragging with Space held, with
// the middle button, or off the page. Zoomed in, the page can be panned until a quarter
// of the board is margin. A hand resting on the screen while a pen draws moves nothing.
//
// The same spot on the page stays under the fingers (or the pointer) while zooming.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Pointers } from '../lib/pointers'
import type { ToolbarPosition } from '../lib/prefs'
import { anchorScroll, clampZoom, fitScale, floatingInsets, panPadding, pinchZoom, type Insets } from '../lib/zoom'

const GAP = 12
const SNAP = 0.005

interface Point { x: number; y: number }

/** Safari's event for a trackpad pinch (it sends no Ctrl+wheel for one). */
interface SafariGestureEvent extends UIEvent { scale: number; clientX: number; clientY: number }

/** Over these, Ctrl+wheel and pinches are left to the browser (they don't zoom the board). */
const PANELS = '.gb-modal-back, .gb-drawer, .gb-scrim'

export interface ZoomState {
  scale: number
  fit: number
  /** Whether the page is at fit (and stays fitted as the window changes). */
  fitted: boolean
  /** How much of each edge the floating controls cover. */
  insets: Insets
  /** The space around the page: room for the controls, and once zoomed in, room to
   * pan the page until a quarter of the board is margin. */
  padding: Insets
  /** Zooms to `scale`, keeping the middle of the board (or `at`, on screen) in place. */
  zoomTo(scale: number, at?: Point): void
  toFit(): void
}

const sameInsets = (a: Insets, b: Insets) => a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom

export function useZoom(wrapRef: RefObject<HTMLDivElement | null>, position: ToolbarPosition, pointers: Pointers): ZoomState {
  const [zoom, setZoom] = useState<number | null>(null)
  const [fit, setFit] = useState(1)
  const [insets, setInsets] = useState<Insets>({ left: GAP, top: GAP, right: GAP, bottom: GAP })
  const [size, setSize] = useState({ width: 0, height: 0 })
  const scale = zoom === null ? fit : clampZoom(zoom, fit)

  // What's on screen, for the event handlers (kept current before the effects below).
  const view = useRef({ scale, fit })
  useLayoutEffect(() => {
    view.current = { scale, fit }
  }, [scale, fit])
  const pending = useRef<{ pagePt: Point; client: Point } | null>(null)

  // Measure what floats over the board, and fit the page in the rest, before paint.
  useLayoutEffect(() => {
    const wrap = wrapRef.current
    const board = wrap?.parentElement
    if (!wrap || !board) return
    const box = (sel: string) => board.querySelector(sel)?.getBoundingClientRect() ?? null
    const compute = () => {
      const r = wrap.getBoundingClientRect()
      if (!r.width || !r.height) return
      const next = floatingInsets(r, {
        toolbar: box('.gb-toolbar'),
        position,
        topbar: box('.gb-topbar'),
        bottom: ['.gb-pagenav', '.gb-zoom'].map(box).filter(b => b !== null),
        gap: GAP,
      })
      setInsets(prev => (sameInsets(prev, next) ? prev : next))
      setSize(prev => (prev.width === r.width && prev.height === r.height ? prev : { width: r.width, height: r.height }))
      setFit(fitScale(r.width, r.height, next))
    }
    compute()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(compute) : null
    if (ro) {
      ro.observe(wrap)
      for (const sel of ['.gb-toolbar', '.gb-topbar', '.gb-pagenav', '.gb-zoom']) {
        const el = board.querySelector(sel)
        if (el) ro.observe(el)
      }
    }
    window.addEventListener('resize', compute)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', compute)
    }
  }, [wrapRef, position])

  const pageRect = useCallback(() => wrapRef.current?.querySelector('.gb-page')?.getBoundingClientRect() ?? null, [wrapRef])

  /** The page coordinates under a point on screen. */
  const pageAt = useCallback((client: Point): Point => {
    const r = pageRect()
    const s = view.current.scale
    return r ? { x: (client.x - r.left) / s, y: (client.y - r.top) / s } : { x: 0, y: 0 }
  }, [pageRect])

  const scrollTo = useCallback((pagePt: Point, client: Point) => {
    const wrap = wrapRef.current
    const r = pageRect()
    if (!wrap || !r) return
    const s = view.current.scale
    wrap.scrollLeft = anchorScroll(wrap.scrollLeft, r.left, pagePt.x, s, client.x)
    wrap.scrollTop = anchorScroll(wrap.scrollTop, r.top, pagePt.y, s, client.y)
  }, [wrapRef, pageRect])

  /** Zooms to `next`, with page point `pagePt` ending up at `client` on screen. */
  const viewTo = useCallback((next: number, pagePt: Point, client: Point) => {
    const { scale: now, fit: f } = view.current
    const clamped = clampZoom(next, f)
    const target = clamped - f < SNAP ? null : clamped
    if (Math.abs((target ?? f) - now) < 1e-4) {
      scrollTo(pagePt, client)
      return
    }
    pending.current = { pagePt, client }
    setZoom(target)
  }, [scrollTo])

  // After the page is drawn at a new size, scroll to keep the anchor in place.
  useLayoutEffect(() => {
    const p = pending.current
    pending.current = null
    if (p) scrollTo(p.pagePt, p.client)
  }, [scale, scrollTo])

  const middle = useCallback((): Point => {
    const r = wrapRef.current?.getBoundingClientRect()
    if (!r) return { x: 0, y: 0 }
    return { x: (r.left + insets.left + r.right - insets.right) / 2, y: (r.top + insets.top + r.bottom - insets.bottom) / 2 }
  }, [wrapRef, insets])

  const zoomTo = useCallback((next: number, at?: Point) => {
    const client = at ?? middle()
    viewTo(next, pageAt(client), client)
  }, [middle, pageAt, viewTo])

  const toFit = useCallback(() => {
    pending.current = null
    setZoom(null)
  }, [])

  // Touch: two fingers pinch and pan anywhere on the board; one finger pans when it
  // starts off the page (on the page it draws; PageSurface handles that).
  useEffect(() => {
    const wrap = wrapRef.current
    const board = wrap?.parentElement
    if (!wrap || !board) return
    const touches = new Map<number, Point & { onPage: boolean }>()
    let pinch: { startDist: number; startScale: number; pagePt: Point } | null = null

    const two = () => {
      const [a, b] = [...touches.values()]
      return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.hypot(a.x - b.x, a.y - b.y) }
    }
    const startPinch = () => {
      if (touches.size !== 2) {
        pinch = null
        return
      }
      const { mid, dist } = two()
      pinch = { startDist: dist, startScale: view.current.scale, pagePt: pageAt(mid) }
    }

    const onDown = (e: PointerEvent) => {
      // A finger that lands while a pen draws is a resting hand: leave it be.
      if (e.pointerType !== 'touch' || pointers.penDown) return
      const onPage = e.target instanceof Element && !!e.target.closest('.gb-page')
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY, onPage })
      startPinch()
    }
    const onMove = (e: PointerEvent) => {
      const t = touches.get(e.pointerId)
      if (!t) return
      const prev = { x: t.x, y: t.y }
      t.x = e.clientX
      t.y = e.clientY
      if (pointers.penDown) {
        // A pen came down: the hand resting on the screen doesn't zoom or pan.
        pinch = null
        return
      }
      if (pinch && touches.size === 2) {
        const { mid, dist } = two()
        viewTo(pinchZoom(pinch.startScale, pinch.startDist, dist, view.current.fit), pinch.pagePt, mid)
      } else if (touches.size === 1 && !t.onPage) {
        wrap.scrollLeft -= e.clientX - prev.x
        wrap.scrollTop -= e.clientY - prev.y
      }
    }
    const onUp = (e: PointerEvent) => {
      if (!touches.delete(e.pointerId)) return
      startPinch()
    }
    // A trackpad pinch arrives as a wheel with Ctrl held, anywhere over the board (over
    // the toolbar too: left to the browser, it would zoom the whole site, and Chrome
    // keeps that zoom for the next visit).
    const inPanel = (e: Event) => e.target instanceof Element && !!e.target.closest(PANELS)
    let safariPinch: { scale: number; pagePt: Point } | null = null
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || inPanel(e)) return
      e.preventDefault()
      if (safariPinch) return
      const client = { x: e.clientX, y: e.clientY }
      viewTo(view.current.scale * Math.exp(-e.deltaY * 0.01), pageAt(client), client)
    }
    // Safari (Mac, and iPad with a trackpad) tells of a trackpad pinch with gesture
    // events instead. A pinch on a touch screen comes as touches (above), so it's left
    // to those.
    const onGestureStart = (e: Event) => {
      if (inPanel(e)) return
      e.preventDefault()
      const g = e as SafariGestureEvent
      safariPinch = pointers.touches ? null : { scale: view.current.scale, pagePt: pageAt({ x: g.clientX, y: g.clientY }) }
    }
    const onGestureChange = (e: Event) => {
      if (!safariPinch) return
      e.preventDefault()
      const g = e as SafariGestureEvent
      viewTo(safariPinch.scale * g.scale, safariPinch.pagePt, { x: g.clientX, y: g.clientY })
    }
    const onGestureEnd = (e: Event) => {
      if (!safariPinch) return
      e.preventDefault()
      safariPinch = null
    }

    // Mouse and pen: drag with Space held or the middle button anywhere, or with the
    // main button off the page, to pan. Listened for while capturing, so a pan never
    // also draws or drags what's under the pointer.
    let space = false
    let drag: { id: number; x: number; y: number } | null = null
    const typing = (el: EventTarget | null) =>
      el instanceof HTMLElement && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== ' ' || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      e.preventDefault() // no page scroll, no pressing the focused button
      space = true
      wrap.classList.add('gb-pan-ready')
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== ' ') return
      if (!typing(e.target)) e.preventDefault()
      space = false
      wrap.classList.remove('gb-pan-ready')
    }
    const onBlur = () => {
      space = false
      wrap.classList.remove('gb-pan-ready')
    }
    const onPanDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || drag) return
      const offPage = e.button === 0 && e.target instanceof Element && (e.target === wrap || e.target.classList.contains('gb-canvas-mat'))
      if (!(e.button === 1 || (e.button === 0 && space) || offPage)) return
      e.preventDefault() // no middle-click autoscroll
      if (!offPage) e.stopPropagation()
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
      wrap.setPointerCapture?.(e.pointerId)
      wrap.classList.add('gb-panning')
    }
    const onPanMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      e.stopPropagation()
      wrap.scrollLeft -= e.clientX - drag.x
      wrap.scrollTop -= e.clientY - drag.y
      drag.x = e.clientX
      drag.y = e.clientY
    }
    const onPanUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      e.stopPropagation()
      drag = null
      wrap.classList.remove('gb-panning')
    }

    wrap.addEventListener('pointerdown', onDown)
    wrap.addEventListener('pointermove', onMove)
    wrap.addEventListener('pointerup', onUp)
    wrap.addEventListener('pointercancel', onUp)
    board.addEventListener('wheel', onWheel, { passive: false })
    board.addEventListener('gesturestart', onGestureStart)
    board.addEventListener('gesturechange', onGestureChange)
    board.addEventListener('gestureend', onGestureEnd)
    wrap.addEventListener('pointerdown', onPanDown, true)
    wrap.addEventListener('pointermove', onPanMove, true)
    wrap.addEventListener('pointerup', onPanUp, true)
    wrap.addEventListener('pointercancel', onPanUp, true)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      wrap.removeEventListener('pointerdown', onDown)
      wrap.removeEventListener('pointermove', onMove)
      wrap.removeEventListener('pointerup', onUp)
      wrap.removeEventListener('pointercancel', onUp)
      board.removeEventListener('wheel', onWheel)
      board.removeEventListener('gesturestart', onGestureStart)
      board.removeEventListener('gesturechange', onGestureChange)
      board.removeEventListener('gestureend', onGestureEnd)
      wrap.removeEventListener('pointerdown', onPanDown, true)
      wrap.removeEventListener('pointermove', onPanMove, true)
      wrap.removeEventListener('pointerup', onPanUp, true)
      wrap.removeEventListener('pointercancel', onPanUp, true)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [wrapRef, pageAt, viewTo, pointers])

  const fitted = zoom === null || scale - fit < SNAP
  const padding = useMemo(() => panPadding(insets, size.width, size.height, !fitted), [insets, size, fitted])

  return { scale, fit, fitted, insets, padding, zoomTo, toFit }
}
