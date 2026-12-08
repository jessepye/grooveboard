// One page of the board: the paper, two canvases (saved ink below, ink being drawn
// above), sticky notes and text on top, and other people's cursors.
//
// Pointer input becomes gestures (drawing/gestures.ts). Touch: one finger draws, two
// fingers pinch-zoom and pan (useZoom); once a pen (stylus) has been used, fingers
// only scroll, so a palm resting on the screen doesn't draw.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react'
import {
  PAGE_HEIGHT, PAGE_WIDTH, pageItems,
  type Background, type Item, type Peer, type Sticky, type TextBox,
} from '@grooveboard/shared'
import { drawItems, drawLaser, drawShape, drawStamp, drawStroke, LASER_FADE_MS } from '../drawing/render'
import { itemBounds, newSticky, newText, startGesture, type Gesture, type GestureTarget, type ToolSettings } from '../drawing/gestures'
import type { BoardSession, SessionSnapshot } from '../realtime/session'
import { Icon } from './Icon'
import { StickyNote } from './StickyNote'
import { TextItem } from './TextItem'

interface PageSurfaceProps {
  session: BoardSession
  snapshot: SessionSnapshot
  page: number
  scale: number
  settings: ToolSettings
  background: Background
  showCursors: boolean
  selected: string | null
  onSelect(id: string | null): void
  scrollRef: RefObject<HTMLDivElement | null>
}

const LIVE_SEND_MS = 80
const MAX_BACKING_SCALE = 3

/** Sizes the canvas's pixels to the zoom and screen, and draws in page units. */
function setupCanvas(cv: HTMLCanvasElement | null, backing: number) {
  if (!cv) return null
  const w = Math.round(PAGE_WIDTH * backing)
  const h = Math.round(PAGE_HEIGHT * backing)
  if (cv.width !== w || cv.height !== h) {
    cv.width = w
    cv.height = h
  }
  const ctx = cv.getContext('2d')
  ctx?.setTransform(backing, 0, 0, backing, 0, 0)
  return ctx
}

export function PageSurface(props: PageSurfaceProps) {
  const { session, snapshot, page, scale, settings, background, showCursors, selected, onSelect, scrollRef } = props
  const baseRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const gesturePointer = useRef<number | null>(null)
  const fadingLasers = useRef<{ pts: number[]; times: number[] }[]>([])
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const penSeen = useRef(false)
  const frame = useRef<number | null>(null)
  const [newStickyId, setNewStickyId] = useState<string | null>(null)
  const [draftText, setDraftText] = useState<TextBox | null>(null)

  const pageRecord = snapshot.board.pages[page]
  const items = useMemo(() => (pageRecord ? pageItems(snapshot.board, page) : []), [pageRecord]) // eslint-disable-line react-hooks/exhaustive-deps
  const backing = Math.min(MAX_BACKING_SCALE, scale * (window.devicePixelRatio || 1))

  // ─── drawing ──────────────────────────────────────────────────────────────

  const drawBase = useCallback(() => {
    const ctx = setupCanvas(baseRef.current, backing)
    if (!ctx) return
    ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT)
    drawItems(ctx, items)
    // A pixel-eraser rub in progress is drawn straight onto this canvas.
    const g = gesture.current
    if (g?.kind === 'erase-pixel' && g.preview?.kind === 'ink') drawStroke(ctx, g.preview)
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
  }, [items, backing])

  useLayoutEffect(drawBase, [drawBase])

  // The overlay is redrawn on the next animation frame when something on it changed,
  // and every frame while a laser trail fades.
  const overlayDraw = useRef<() => void>(() => {})
  const requestOverlay = useCallback(() => {
    frame.current ??= requestAnimationFrame(() => {
      frame.current = null
      overlayDraw.current()
    })
  }, [])

  useLayoutEffect(() => {
    overlayDraw.current = () => {
      const ctx = setupCanvas(overlayRef.current, backing)
      if (!ctx) return
      const now = Date.now()
      ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT)
      let animating = false
      for (const l of Object.values(session.getSnapshot().live)) {
        if (l.page !== page) continue
        if (l.tool === 'laser') {
          drawLaser(ctx, l.pts, l.times, now, l.color, l.size)
          animating ||= now - l.at < LASER_FADE_MS
        } else drawStroke(ctx, { ...l, tool: l.tool })
      }
      fadingLasers.current = fadingLasers.current.filter(l => now - l.times[l.times.length - 1] < LASER_FADE_MS)
      for (const l of fadingLasers.current) {
        drawLaser(ctx, l.pts, l.times, now)
        animating = true
      }
      const g = gesture.current
      const p = g?.preview
      if (p?.kind === 'ink' && g?.kind === 'ink') drawStroke(ctx, p)
      else if (p?.kind === 'shape') drawShape(ctx, p)
      else if (p?.kind === 'stamp') drawStamp(ctx, p)
      else if (p?.kind === 'laser') {
        drawLaser(ctx, p.pts, p.times, now)
        animating = true
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
      if (animating) requestOverlay()
    }
    requestOverlay()
  }, [backing, page, session, requestOverlay])

  useEffect(() => {
    requestOverlay()
  }, [snapshot.live, requestOverlay])

  useEffect(() => () => {
    if (frame.current) cancelAnimationFrame(frame.current)
    frame.current = null
  }, [])

  // ─── gestures ─────────────────────────────────────────────────────────────

  const target = useMemo<GestureTarget>(() => ({
    page,
    items: () => pageItems(session.getSnapshot().board, page),
    add: (p, list, o) => session.add(p, list, o),
    update: (p, item, o) => session.update(p, item, o),
    remove: (p, ids, o) => session.remove(p, ids, o),
    live: (p, ink) => session.live(p, ink),
    nextTime: () => session.clock.next(),
  }), [page, session])

  // Share ink while it is drawn.
  useEffect(() => {
    const id = setInterval(() => {
      const ink = gesture.current?.takeLive()
      if (ink) session.live(page, ink)
    }, LIVE_SEND_MS)
    return () => clearInterval(id)
  }, [page, session])

  const toPage = (e: { clientX: number; clientY: number }) => {
    const r = pageRef.current!.getBoundingClientRect()
    const k = r.width / PAGE_WIDTH || 1
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }
  }

  const endGesture = (cancel: boolean) => {
    const g = gesture.current
    gesture.current = null
    gesturePointer.current = null
    if (!g) return
    if (cancel) g.cancel()
    else {
      if (g.kind === 'laser') {
        const ink = g.takeLive()
        if (ink) session.live(page, ink)
        if (g.preview?.kind === 'laser') fadingLasers.current.push(g.preview)
      }
      g.end(Date.now())
    }
    if (g.kind === 'erase-pixel') drawBase()
    requestOverlay()
  }

  const panning = () => touches.current.size >= 2 || (penSeen.current && touches.current.size >= 1)

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (e.pointerType === 'pen') penSeen.current = true
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (panning()) {
        // Two fingers (or a finger after a stylus): scroll, and drop the half-drawn stroke.
        endGesture(true)
        e.currentTarget.setPointerCapture?.(e.pointerId)
        return
      }
    }
    if (gesture.current) return
    const { x, y } = toPage(e)
    const s = settings
    if (s.tool === 'sticky') {
      // Keep the keyboard focus in the new note (no mousedown focus change).
      e.preventDefault()
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      const sticky = newSticky(x, y, s.stickyColor, session.clock.next())
      session.add(page, [sticky])
      setNewStickyId(sticky.id)
      onSelect(sticky.id)
      return
    }
    if (s.tool === 'text') {
      // Keep the keyboard focus in the new text box (no mousedown focus change), and
      // finish the one being typed first.
      e.preventDefault()
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      const size = s.sizes.text
      setDraftText(newText(Math.max(0, x - 4), Math.max(0, y - size * 0.65), s.colors.text, size, 0))
      onSelect(null)
      return
    }
    const g = startGesture(target, s, x, y, Date.now())
    onSelect(g?.selected ?? null)
    if (!g) return
    gesture.current = g
    gesturePointer.current = e.pointerId
    e.currentTarget.setPointerCapture?.(e.pointerId)
    if (g.kind === 'erase-pixel') drawBase()
    requestOverlay()
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) {
      const prev = touches.current.get(e.pointerId)!
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (panning()) {
        // Two fingers pinch and pan (useZoom, on the board); one finger after a stylus
        // scrolls here.
        if (touches.current.size === 1 && scrollRef.current) {
          scrollRef.current.scrollLeft -= e.clientX - prev.x
          scrollRef.current.scrollTop -= e.clientY - prev.y
        }
        return
      }
    }
    const { x, y } = toPage(e)
    if (e.pointerType !== 'touch' && x >= 0 && y >= 0 && x <= PAGE_WIDTH && y <= PAGE_HEIGHT) session.cursor(page, x, y)
    const g = gesture.current
    if (!g || gesturePointer.current !== e.pointerId) return
    const events = e.nativeEvent.getCoalescedEvents?.() ?? []
    const now = Date.now()
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const p = toPage(ev)
      g.move(p.x, p.y, now, e.shiftKey)
    }
    if (g.kind === 'erase-pixel' && g.preview?.kind === 'ink') {
      // Rub out just the newest bit, without redrawing the page.
      const ctx = baseRef.current?.getContext('2d')
      const pts = g.preview.pts
      if (ctx && pts.length >= 4) {
        drawStroke(ctx, { ...g.preview, pts: pts.slice(-(2 + 2 * Math.max(1, events.length))) })
        ctx.globalCompositeOperation = 'source-over'
      }
    } else requestOverlay()
  }

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    touches.current.delete(e.pointerId)
    if (gesturePointer.current === e.pointerId) endGesture(false)
  }

  const onPointerCancel = (e: PointerEvent<HTMLDivElement>) => {
    touches.current.delete(e.pointerId)
    if (gesturePointer.current === e.pointerId) endGesture(true)
  }

  // ─── what's on the page ───────────────────────────────────────────────────

  const stickies = items.filter((i): i is Sticky => i.kind === 'sticky')
  const texts = items.filter((i): i is TextBox => i.kind === 'text')
  const selectedItem: Item | undefined = selected ? pageRecord?.[selected] : undefined
  const eraseOnTap = settings.tool === 'eraser' && settings.eraserMode === 'stroke'
  const passThrough = settings.tool === 'laser' || (settings.tool === 'eraser' && settings.eraserMode === 'pixel')
  const peers = new Map<string, Peer>(snapshot.peers.map(p => [p.id, p]))

  return (
    <div className="gb-page-sizer" style={{ width: PAGE_WIDTH * scale, height: PAGE_HEIGHT * scale }}>
      <div
        ref={pageRef}
        className={`gb-page bg-${background} tool-${settings.tool}${passThrough ? ' pass-through' : ''}`}
        style={{ width: PAGE_WIDTH, height: PAGE_HEIGHT, transform: `scale(${scale})` }}
        data-testid="page"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={e => {
          if (e.pointerType !== 'touch' && !gesture.current) session.cursorGone()
        }}
      >
        <canvas ref={baseRef} style={{ width: PAGE_WIDTH, height: PAGE_HEIGHT }} aria-hidden="true" />
        <canvas ref={overlayRef} className="gb-overlay" style={{ width: PAGE_WIDTH, height: PAGE_HEIGHT }} aria-hidden="true" />

        {selectedItem && (selectedItem.kind === 'stroke' || selectedItem.kind === 'shape' || selectedItem.kind === 'fill' || selectedItem.kind === 'stamp') && (
          <SelectionBox item={selectedItem} onDelete={() => {
            session.remove(page, [selectedItem.id])
            onSelect(null)
          }} />
        )}

        {stickies.map(s => (
          <StickyNote
            key={s.id} item={s} page={page} session={session} scale={scale}
            selected={selected === s.id} eraseOnTap={eraseOnTap} autoEdit={s.id === newStickyId} onSelect={onSelect}
          />
        ))}
        {texts.map(t => (
          <TextItem key={t.id} item={t} page={page} session={session} scale={scale}
            selected={selected === t.id} eraseOnTap={eraseOnTap} onSelect={onSelect} />
        ))}
        {draftText && (
          <TextItem
            key={`draft-${draftText.id}`} item={draftText} page={page} session={session} scale={scale} selected={false} eraseOnTap={false} draft
            onSelect={onSelect}
            onDraftDone={text => {
              setDraftText(null)
              if (!text) return
              const t = session.clock.next()
              session.add(page, [{ ...draftText, text, t, u: t }])
            }}
          />
        )}

        {showCursors && Object.entries(snapshot.cursors).map(([id, c]) => {
          const peer = peers.get(id)
          if (!peer || c.page !== page) return null
          return (
            <div key={id} className="gb-cursor" style={{ transform: `translate(${c.x}px, ${c.y}px) scale(${1 / scale})`, transformOrigin: '0 0' }}>
              <svg viewBox="0 0 22 22" aria-hidden="true">
                <path d="M3 2l3 16 3.5-7 7-3z" fill={peer.color} stroke="#2A2118" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
              <span className="gb-cursor-name" style={{ background: peer.color }}>{peer.name}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function SelectionBox({ item, onDelete }: { item: Item; onDelete(): void }) {
  const b = itemBounds(item)
  const pad = 6
  return (
    <>
      <div className="gb-selection" style={{ left: b.x - pad, top: b.y - pad, width: b.w + 2 * pad, height: b.h + 2 * pad }} />
      <button
        className="gb-delete-btn"
        style={{ left: b.x + b.w + pad - 14, top: b.y - pad - 14 }}
        aria-label="Delete"
        onPointerDown={e => e.stopPropagation()}
        onClick={onDelete}
      >
        <Icon name="trash" size={15} />
      </button>
    </>
  )
}
