// One page of the board: the paper, two canvases (saved ink below, ink being drawn
// above), sticky notes and text on top, other people's cursors, and a note while the
// board is on its way (when this device has no copy of it to show meanwhile).
//
// Pointer input becomes gestures (drawing/gestures.ts). Touch: one finger draws, two
// fingers pinch-zoom and pan (useZoom); once a pen (stylus) has been used, fingers
// only scroll, so a hand resting on the screen doesn't draw, and while the pen is down
// they do nothing at all (lib/pointers.ts tells which is which).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react'
import {
  PAGE_HEIGHT, PAGE_WIDTH, pageItems,
  type Background, type Item, type Peer, type Sticky, type TextBox,
} from '@grooveboard/shared'
import { drawItems, drawLaser, drawShape, drawStamp, drawStroke, LASER_FADE_MS } from '../drawing/render'
import { newSticky, newText, startGesture, type Gesture, type GestureTarget, type Handle, type SelectContext, type ToolSettings } from '../drawing/gestures'
import { groupBounds } from '../drawing/transform'
import type { Pointers } from '../lib/pointers'
import type { BoardSession, SessionSnapshot } from '../realtime/session'
import { Icon } from './Icon'
import { BoardLoading } from './Notices'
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
  /** The ids of what's selected (on this page). */
  selection: string[]
  onSelect(ids: string[]): void
  scrollRef: RefObject<HTMLDivElement | null>
  pointers: Pointers
}

const LIVE_SEND_MS = 80
const MAX_BACKING_SCALE = 3
/** How near a line a fingertip still picks it with the move tool (screen px). */
const FINGER_REACH = 16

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
  const { session, snapshot, page, scale, settings, background, showCursors, selection, onSelect, scrollRef, pointers } = props
  const baseRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)
  /** The pointer making the gesture. */
  const gesturePointer = useRef<{ id: number; type: string } | null>(null)
  const fadingLasers = useRef<{ pts: number[]; times: number[] }[]>([])
  /** Fingers on the page that move the view, and where they were last. */
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const frame = useRef<number | null>(null)
  const [newStickyId, setNewStickyId] = useState<string | null>(null)
  const [draftText, setDraftText] = useState<TextBox | null>(null)
  /** The selection's box while it is being turned (it turns with it). */
  const [turning, setTurning] = useState<Gesture['box']>(null)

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
      else if (p?.kind === 'marquee') drawMarquee(ctx, p, scale)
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
  }, [backing, page, session, requestOverlay, scale])

  useEffect(() => {
    requestOverlay()
  }, [snapshot.live, requestOverlay])

  useEffect(() => () => {
    if (frame.current) cancelAnimationFrame(frame.current)
    frame.current = null
  }, [])

  // Safari: a double tap or a long press with an Apple Pencil brings up a magnifier or
  // starts selecting text, even here. Cancelling the Pencil's touch events (its pointer
  // events, which draw, still come) stops that. Buttons, notes and text boxes keep
  // theirs, so tapping and typing work as usual.
  useEffect(() => {
    const el = pageRef.current
    if (!el) return
    const onTouch = (e: TouchEvent) => {
      const stylus = Array.from(e.changedTouches).some(t => (t as Touch & { touchType?: string }).touchType === 'stylus')
      const keep = e.target instanceof Element && !!e.target.closest('button, input, textarea, .gb-sticky, .gb-text')
      if (stylus && !keep && e.cancelable) e.preventDefault()
    }
    el.addEventListener('touchstart', onTouch, { passive: false })
    el.addEventListener('touchend', onTouch, { passive: false })
    return () => {
      el.removeEventListener('touchstart', onTouch)
      el.removeEventListener('touchend', onTouch)
    }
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

  // Share ink while it is drawn, and snap a pen stroke held still to a shape.
  useEffect(() => {
    const id = setInterval(() => {
      const g = gesture.current
      const ink = g?.takeLive()
      if (ink) session.live(page, ink)
      if (g?.hold?.(Date.now())) requestOverlay()
    }, LIVE_SEND_MS)
    return () => clearInterval(id)
  }, [page, session, requestOverlay])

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
      if (g.kind === 'marquee' || g.kind === 'select') onSelect(g.selection)
    }
    setTurning(null)
    if (g.kind === 'erase-pixel') drawBase()
    requestOverlay()
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (e.pointerType === 'touch') {
      // A hand resting on the screen while the pen draws: leave the pen to it.
      if (pointers.penDown) return
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.pans(e)) {
        // A second finger pinches (useZoom); after a stylus, a finger scrolls. Either
        // way, a stroke a finger started is dropped.
        if (gesturePointer.current?.type === 'touch') endGesture(true)
        e.currentTarget.setPointerCapture?.(e.pointerId)
        return
      }
    }
    // A pen put down while a finger (or the side of a hand) is drawing takes over.
    if (e.pointerType === 'pen' && gesturePointer.current?.type === 'touch') endGesture(true)
    if (gesture.current) return
    const { x, y } = toPage(e)
    // The eraser end of a pen (or its eraser button) erases, whatever the tool.
    const s: ToolSettings = e.pointerType === 'pen' && e.buttons & 32 ? { ...settings, tool: 'eraser' } : settings
    if (s.tool === 'sticky') {
      // Keep the keyboard focus in the new note (no mousedown focus change).
      e.preventDefault()
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      const sticky = newSticky(x, y, s.stickyColor, session.clock.next())
      session.add(page, [sticky])
      setNewStickyId(sticky.id)
      onSelect([sticky.id])
      return
    }
    if (s.tool === 'text') {
      // Keep the keyboard focus in the new text box (no mousedown focus change), and
      // finish the one being typed first.
      e.preventDefault()
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      const size = s.sizes.text
      setDraftText(newText(Math.max(0, x - 4), Math.max(0, y - size * 0.65), s.colors.text, size, 0))
      onSelect([])
      return
    }
    // A press on a handle of the selection box, or on a note or text box the selection
    // took over (joinsSelection).
    const el = e.target as HTMLElement
    const handle = el.closest?.('[data-handle]')?.getAttribute('data-handle') as Handle | null
    const on = el.closest?.('[data-item]')?.getAttribute('data-item') ?? undefined
    const reach = e.pointerType === 'touch' ? FINGER_REACH / scale : undefined
    const ctx: SelectContext = { selection, shift: e.shiftKey, handle: handle ?? undefined, on, reach }
    const g = startGesture(target, s, x, y, Date.now(), ctx)
    onSelect(g?.selection ?? [])
    if (!g) return
    gesture.current = g
    gesturePointer.current = { id: e.pointerId, type: e.pointerType }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    if (g.kind === 'erase-pixel') drawBase()
    requestOverlay()
  }

  /** Whether the move tool's selection takes over a press on a sticky note or text box
   * (which then reaches the page): shift-clicking adds it or takes it out, and pressing
   * one that is part of a group drags the whole group. */
  const joinsSelection = (id: string, e: PointerEvent<HTMLElement>) =>
    settings.tool === 'select' && e.button === 0 && (e.shiftKey || (selection.length > 1 && selection.includes(id)))

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) {
      const prev = touches.current.get(e.pointerId)!
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.pans(e)) {
        // Two fingers pinch and pan (useZoom, on the board); one finger after a stylus
        // scrolls here, unless the pen is down (the page stays put under it).
        if (pointers.touches === 1 && !pointers.penDown && scrollRef.current) {
          scrollRef.current.scrollLeft -= e.clientX - prev.x
          scrollRef.current.scrollTop -= e.clientY - prev.y
        }
        return
      }
    }
    const { x, y } = toPage(e)
    if (e.pointerType !== 'touch' && x >= 0 && y >= 0 && x <= PAGE_WIDTH && y <= PAGE_HEIGHT) session.cursor(page, x, y)
    const g = gesture.current
    if (!g || gesturePointer.current?.id !== e.pointerId) return
    const events = e.nativeEvent.getCoalescedEvents?.() ?? []
    const now = Date.now()
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const p = toPage(ev)
      g.move(p.x, p.y, now, e.shiftKey)
    }
    if (g.kind === 'rotate') setTurning(g.box ?? null)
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
    if (gesturePointer.current?.id === e.pointerId) endGesture(false)
  }

  const onPointerCancel = (e: PointerEvent<HTMLDivElement>) => {
    touches.current.delete(e.pointerId)
    if (gesturePointer.current?.id === e.pointerId) endGesture(true)
  }

  // ─── what's on the page ───────────────────────────────────────────────────

  const stickies = items.filter((i): i is Sticky => i.kind === 'sticky')
  const texts = items.filter((i): i is TextBox => i.kind === 'text')
  const selectedItems = selection.map(id => pageRecord?.[id]).filter((i): i is Item => !!i)
  const single = selectedItems.length === 1 ? selectedItems[0].id : null
  const multi = selectedItems.length > 1
  // A lone sticky note or text box has its own controls; anything else gets the box.
  const showBox = multi || (selectedItems.length === 1 && selectedItems[0].kind !== 'sticky' && selectedItems[0].kind !== 'text')
  const selectOne = (id: string | null) => onSelect(id ? [id] : [])
  const eraseOnTap = settings.tool === 'eraser' && settings.eraserMode === 'stroke'
  const passThrough = settings.tool === 'laser' || (settings.tool === 'eraser' && settings.eraserMode === 'pixel')
  const peers = new Map<string, Peer>(snapshot.peers.map(p => [p.id, p]))
  // Nothing to show yet: the board is on its way (or waits for the connection).
  const loading = snapshot.copy === 'none' && (snapshot.status === 'connecting' || snapshot.status === 'offline')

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

        {stickies.map(s => (
          <StickyNote
            key={s.id} item={s} page={page} session={session} scale={scale} pointers={pointers}
            selected={single === s.id} grouped={multi && selection.includes(s.id)} joinsSelection={e => joinsSelection(s.id, e)}
            eraseOnTap={eraseOnTap} autoEdit={s.id === newStickyId} onSelect={selectOne}
          />
        ))}
        {texts.map(t => (
          <TextItem key={t.id} item={t} page={page} session={session} scale={scale} pointers={pointers}
            selected={single === t.id} grouped={multi && selection.includes(t.id)} joinsSelection={e => joinsSelection(t.id, e)}
            eraseOnTap={eraseOnTap} onSelect={selectOne} />
        ))}

        {showBox && (
          <SelectionBox
            box={turning ?? { ...groupBounds(selectedItems)!, angle: 0 }}
            scale={scale}
            count={selectedItems.length}
            onDelete={() => {
              session.remove(page, selectedItems.map(i => i.id))
              onSelect([])
            }}
          />
        )}
        {draftText && (
          <TextItem
            key={`draft-${draftText.id}`} item={draftText} page={page} session={session} scale={scale} pointers={pointers} selected={false} eraseOnTap={false} draft
            onSelect={selectOne}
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
      {loading && <BoardLoading offline={snapshot.status === 'offline'} />}
    </div>
  )
}

interface SelectionBoxProps {
  /** Where the selection is, and how far it is being turned. */
  box: { x: number; y: number; w: number; h: number; angle: number }
  scale: number
  count: number
  onDelete(): void
}

const CORNERS: { handle: Handle; label: string; x: 0 | 1; y: 0 | 1 }[] = [
  { handle: 'nw', label: 'Resize from the top left corner', x: 0, y: 0 },
  { handle: 'ne', label: 'Resize from the top right corner', x: 1, y: 0 },
  { handle: 'sw', label: 'Resize from the bottom left corner', x: 0, y: 1 },
  { handle: 'se', label: 'Resize from the bottom right corner', x: 1, y: 1 },
]

/** The box around the selection, with handles to resize it (corners) and turn it (the
 * round one above). Pressing a handle is handled by the page (data-handle). The handles
 * keep the same size on screen whatever the zoom. */
function SelectionBox({ box, scale, count, onDelete }: SelectionBoxProps) {
  const pad = 6 / scale
  const k = 1 / scale
  const left = box.x - pad
  const top = box.y - pad
  const w = box.w + 2 * pad
  const h = box.h + 2 * pad
  // Near the top of the page the turn handle and delete button go below the box, where
  // they can still be reached.
  const below = top < 40 * k && !box.angle
  const reach = 28 * k
  return (
    <div
      className="gb-selection-frame"
      style={{ left, top, width: w, height: h, transform: box.angle ? `rotate(${box.angle}rad)` : undefined }}
      data-testid="selection"
    >
      <div className="gb-selection" style={{ borderWidth: 2 * k }} />
      {CORNERS.map(c => (
        <div
          key={c.handle}
          className={`gb-handle gb-handle-${c.handle}`}
          data-handle={c.handle}
          role="button"
          aria-label={c.label}
          style={{ left: c.x * w, top: c.y * h, transform: `translate(-50%, -50%) scale(${k})` }}
        />
      ))}
      <div className="gb-rotate-stem" style={{ left: w / 2, top: below ? h : -reach, height: reach, width: 2 * k }} />
      <div
        className="gb-handle gb-handle-rotate"
        data-handle="rotate"
        role="button"
        aria-label="Turn"
        title="Drag to turn (hold Shift for steps)"
        style={{ left: w / 2, top: below ? h + reach : -reach, transform: `translate(-50%, -50%) scale(${k})` }}
      />
      <button
        className="gb-delete-btn gb-selection-delete"
        style={below
          ? { left: w, top: h + 2 * k, transform: `scale(${k})`, transformOrigin: '0 0' }
          : { left: w, top: -30 * k, transform: `scale(${k})`, transformOrigin: '0 100%' }}
        aria-label={count > 1 ? `Delete ${count} items` : 'Delete'}
        title="Delete"
        onPointerDown={e => e.stopPropagation()}
        onClick={onDelete}
      >
        <Icon name="trash" size={15} />
      </button>
    </div>
  )
}

/** The selection box being dragged out with the move tool. */
function drawMarquee(ctx: CanvasRenderingContext2D, m: { x1: number; y1: number; x2: number; y2: number }, scale: number) {
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  const x = Math.min(m.x1, m.x2)
  const y = Math.min(m.y1, m.y2)
  const w = Math.abs(m.x2 - m.x1)
  const h = Math.abs(m.y2 - m.y1)
  ctx.fillStyle = 'rgba(79, 179, 232, 0.12)'
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = '#4FB3E8'
  ctx.lineWidth = 1.5 / scale
  ctx.setLineDash([6 / scale, 4 / scale])
  ctx.strokeRect(x, y, w, h)
  ctx.setLineDash([])
}
