// A sticky note: drag to move it, tap to write on it. Its text shows for everyone as
// it is typed; finishing an edit makes one undo step.

import { useEffect, useRef, useState } from 'react'
import { LIMITS, type Item, type Sticky } from '@grooveboard/shared'
import type { BoardSession } from '../realtime/session'
import { Icon } from './Icon'
import { useItemDrag } from './useItemDrag'

interface StickyNoteProps {
  item: Sticky
  page: number
  session: BoardSession
  scale: number
  selected: boolean
  /** Tapping removes it (whole-stroke eraser). */
  eraseOnTap: boolean
  autoEdit: boolean
  onSelect(id: string | null): void
}

export function StickyNote({ item, page, session, scale, selected, eraseOnTap, autoEdit, onSelect }: StickyNoteProps) {
  const [editing, setEditing] = useState(autoEdit)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const before = useRef<Item | null>(null)
  const { dragging, handlers } = useItemDrag({
    item, page, session, scale,
    onTap: () => setEditing(true),
  })

  useEffect(() => {
    if (!editing) return
    const el = textRef.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [editing])

  const finishEdit = () => {
    setEditing(false)
    const current = session.find(item.id)?.item
    if (current && before.current && current.kind === 'sticky' && current.text !== (before.current as Sticky).text) {
      session.update(page, { ...current, u: session.clock.next() }, { before: before.current })
    }
    before.current = null
  }

  return (
    <div
      className={`gb-sticky${dragging ? ' dragging' : ''}${selected ? ' selected' : ''}`}
      style={{ left: item.x, top: item.y, background: item.color, transform: `rotate(${item.rot}deg)` }}
      data-item={item.id}
      tabIndex={0}
      aria-label={item.text ? `Sticky note: ${item.text}` : 'Empty sticky note'}
      {...handlers}
      onPointerDown={e => {
        if (eraseOnTap) {
          e.stopPropagation()
          session.remove(page, [item.id])
          return
        }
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
    </div>
  )
}
