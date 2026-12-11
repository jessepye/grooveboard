// A sticky note: drag to move it, tap to write on it. Its text shows for everyone as
// it is typed; finishing an edit makes one undo step. When it's selected, swatches
// under it change its color (one undo step each).

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { LIMITS, type Item, type Sticky } from '@grooveboard/shared'
import type { Pointers } from '../lib/pointers'
import type { BoardSession } from '../realtime/session'
import { Icon } from './Icon'
import { useItemDrag } from './useItemDrag'
import { STICKY_COLORS } from '../drawing/gestures'

interface StickyNoteProps {
  item: Sticky
  page: number
  session: BoardSession
  scale: number
  pointers: Pointers
  selected: boolean
  /** Part of a selection of several items (the move tool's box shows around them all). */
  grouped?: boolean
  /** Whether the move tool's selection takes this press over (shift held, or part of
   * a group): it is then left to reach the page. */
  joinsSelection?(e: PointerEvent<HTMLElement>): boolean
  /** Tapping removes it (whole-stroke eraser). */
  eraseOnTap: boolean
  autoEdit: boolean
  onSelect(id: string | null): void
}

export function StickyNote({ item, page, session, scale, pointers, selected, grouped, joinsSelection, eraseOnTap, autoEdit, onSelect }: StickyNoteProps) {
  const [editing, setEditing] = useState(autoEdit)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const before = useRef<Item | null>(null)
  const { dragging, handlers } = useItemDrag({
    item, page, session, scale, pointers,
    onTap: () => setEditing(true),
  })

  useEffect(() => {
    if (!editing) return
    const el = textRef.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [editing])

  /** Makes the text typed so far one undo step. */
  const commitText = () => {
    const current = session.find(item.id)?.item
    if (current && before.current && current.kind === 'sticky' && current.text !== (before.current as Sticky).text) {
      session.update(page, { ...current, u: session.clock.next() }, { before: before.current })
    }
    before.current = null
  }

  const finishEdit = () => {
    setEditing(false)
    commitText()
  }

  const recolor = (color: string) => {
    // Keep the text and color undo steps apart: commit the typing first.
    const typing = before.current !== null
    commitText()
    const current = session.find(item.id)?.item
    if (!current || current.kind !== 'sticky' || current.color === color) return
    const next = { ...current, color, u: session.clock.next() }
    session.update(page, next, { before: current })
    if (typing) before.current = next
  }

  return (
    <div
      className={`gb-sticky${dragging ? ' dragging' : ''}${selected ? ' selected' : ''}${grouped ? ' grouped' : ''}`}
      style={{ left: item.x, top: item.y, background: item.color, transform: `rotate(${item.rot}deg)` }}
      data-item={item.id}
      tabIndex={0}
      role="group"
      aria-label={item.text ? `Sticky note: ${item.text}` : 'Empty sticky note'}
      {...handlers}
      onPointerDown={e => {
        // A pinch, a hand resting on the screen, or a finger after a stylus: left to the
        // page, which moves the view (or ignores it).
        if (pointers.pans(e)) return
        if (eraseOnTap) {
          e.stopPropagation()
          session.remove(page, [item.id])
          return
        }
        if (joinsSelection?.(e)) return
        onSelect(item.id)
        handlers.onPointerDown(e)
      }}
      onKeyDown={e => {
        if (e.target === e.currentTarget && e.key === 'Enter') {
          e.preventDefault()
          setEditing(true)
        }
      }}
    >
      <textarea
        ref={textRef}
        value={item.text}
        readOnly={!editing}
        tabIndex={editing ? 0 : -1}
        maxLength={LIMITS.maxTextLength}
        placeholder={editing ? 'Type something…' : ''}
        aria-label="Sticky note text"
        style={{ pointerEvents: editing ? 'auto' : 'none' }}
        onPointerDown={e => e.stopPropagation()}
        onFocus={() => {
          before.current ??= session.find(item.id)?.item ?? item
        }}
        onChange={e => session.update(page, { ...item, text: e.target.value.slice(0, LIMITS.maxTextLength), u: session.clock.next() })}
        onBlur={finishEdit}
        onKeyDown={e => {
          if (e.key === 'Escape') e.currentTarget.blur()
        }}
      />
      {selected && !editing && (
        <button
          className="gb-delete-btn"
          aria-label="Delete sticky note"
          onPointerDown={e => e.stopPropagation()}
          onClick={() => {
            session.remove(page, [item.id])
            onSelect(null)
          }}
        >
          <Icon name="x" size={16} />
        </button>
      )}
      {selected && (
        <div className="gb-sticky-colors" role="toolbar" aria-label="Sticky note color" onPointerDown={e => {
          // Don't start a drag, and keep the keyboard focus in the text being typed.
          e.stopPropagation()
          e.preventDefault()
        }}>
          {STICKY_COLORS.map(c => (
            <button
              key={c.value}
              className="gb-sticky-swatch"
              aria-label={`Note color: ${c.name}`}
              title={c.name}
              aria-pressed={item.color === c.value}
              style={{ background: c.value }}
              onClick={() => recolor(c.value)}
            />
          ))}
        </div>
      )}
    </div>
  )
}
