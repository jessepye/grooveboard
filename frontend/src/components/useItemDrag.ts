// Dragging a sticky note or text box: moves show for everyone as they happen, and
// letting go makes one undo step. A press that hardly moves is a tap. A second finger
// turns a finger's drag into a pinch: the item goes back where it was.

import { useRef, useState, type PointerEvent } from 'react'
import { PAGE_HEIGHT, PAGE_WIDTH, type Item } from '@grooveboard/shared'
import { itemBounds } from '../drawing/gestures'
import { roundCoord } from '../lib/geometry'
import type { Pointers } from '../lib/pointers'
import type { BoardSession } from '../realtime/session'

interface DragOptions {
  item: Item & { x: number; y: number }
  page: number
  session: BoardSession
  scale: number
  pointers: Pointers
  onTap(): void
}

/** How far (screen px) a press may wander and still be a tap: fingers wobble more than
 * a pen, and a pen more than a mouse. */
const TAP_SLOP: Record<string, number> = { mouse: 4, pen: 6, touch: 10 }

const clamp = (v: number, lo: number, hi: number) => (lo > hi ? 0 : Math.min(hi, Math.max(lo, v)))

export function useItemDrag({ item, page, session, scale, pointers, onTap }: DragOptions) {
  const drag = useRef<{ sx: number; sy: number; original: Item & { x: number; y: number }; moved: boolean; pointer: number; type: string } | null>(null)
  const [dragging, setDragging] = useState(false)

  const moveTo = (dx: number, dy: number, before?: Item) => {
    const d = drag.current!
    const b = itemBounds(d.original)
    const current = session.find(d.original.id)?.item
    if (!current || (current.kind !== 'sticky' && current.kind !== 'text')) return
    const x = roundCoord(d.original.x + clamp(dx, -b.x, PAGE_WIDTH - b.x - b.w))
    const y = roundCoord(d.original.y + clamp(dy, -b.y, PAGE_HEIGHT - b.y - b.h))
    session.update(page, { ...current, x, y, u: session.clock.next() }, before ? { before } : {})
  }

  /** Puts the item back where it was (no undo step: nothing changed). */
  const cancel = () => {
    if (drag.current?.moved) moveTo(0, 0)
    drag.current = null
    setDragging(false)
  }

  return {
    dragging,
    handlers: {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        if (e.button !== 0) return
        e.stopPropagation()
        e.currentTarget.setPointerCapture?.(e.pointerId)
        drag.current = { sx: e.clientX, sy: e.clientY, original: item, moved: false, pointer: e.pointerId, type: e.pointerType }
      },
      onPointerMove(e: PointerEvent<HTMLElement>) {
        const d = drag.current
        if (!d || d.pointer !== e.pointerId) return
        if (d.type === 'touch' && pointers.touches >= 2) return cancel() // a pinch
        const dx = (e.clientX - d.sx) / scale
        const dy = (e.clientY - d.sy) / scale
        if (!d.moved && Math.hypot(dx * scale, dy * scale) < (TAP_SLOP[d.type] ?? 4)) return
        if (!d.moved) setDragging(true)
        d.moved = true
        moveTo(dx, dy)
      },
      onPointerUp(e: PointerEvent<HTMLElement>) {
        const d = drag.current
        if (!d || d.pointer !== e.pointerId) return
        // Lifted while another finger is still down: that was a pinch.
        if (d.type === 'touch' && pointers.touches > 0) return cancel()
        if (d.moved) moveTo((e.clientX - d.sx) / scale, (e.clientY - d.sy) / scale, d.original)
        drag.current = null
        setDragging(false)
        if (!d.moved) onTap()
      },
      onPointerCancel: cancel,
    },
  }
}
