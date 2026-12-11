// A text box: drag to move it, tap to edit it. A new one is a draft until it has text:
// others see it once you finish typing, and an empty one disappears.

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { LIMITS, type Item, type TextBox } from '@grooveboard/shared'
import type { Pointers } from '../lib/pointers'
import type { BoardSession } from '../realtime/session'
import { Icon } from './Icon'
import { useItemDrag } from './useItemDrag'

interface TextItemProps {
  item: TextBox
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
  eraseOnTap: boolean
  /** A new text box not yet on the board. */
  draft?: boolean
  onDraftDone?(text: string): void
  onSelect(id: string | null): void
}

export function TextItem({ item, page, session, scale, pointers, selected, grouped, joinsSelection, eraseOnTap, draft, onDraftDone, onSelect }: TextItemProps) {
  const [editing, setEditing] = useState(!!draft)
  const [draftText, setDraftText] = useState('')
  const textRef = useRef<HTMLTextAreaElement>(null)
  const before = useRef<Item | null>(null)
  const { dragging, handlers } = useItemDrag({ item, page, session, scale, pointers, onTap: () => setEditing(true) })
  const text = draft ? draftText : item.text
  const lines = text.split('\n')

  useEffect(() => {
    if (!editing) return
    const el = textRef.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [editing])

  const finishEdit = () => {
    setEditing(false)
    if (draft) {
      onDraftDone?.(draftText.trim() ? draftText : '')
      return
    }
    const current = session.find(item.id)?.item
    const original = before.current
    before.current = null
    if (!current || current.kind !== 'text' || !original) return
    if (!current.text.trim()) {
      // Emptied: remove it, so undo brings back what it said.
      session.update(page, { ...original, u: session.clock.next() })
      session.remove(page, [item.id])
      onSelect(null)
    } else if (current.text !== (original as TextBox).text) {
      session.update(page, { ...current, u: session.clock.next() }, { before: original })
    }
  }

  return (
    <div
      className={`gb-text${selected ? ' selected' : ''}${grouped ? ' grouped' : ''}`}
      style={{ left: item.x, top: item.y, color: item.color, fontSize: item.size, zIndex: dragging || editing ? 3 : undefined }}
      data-item={draft ? undefined : item.id}
      tabIndex={draft ? -1 : 0}
      aria-label={`Text: ${text}`}
      {...handlers}
      onPointerDown={e => {
        if (draft) return e.stopPropagation()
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
        value={text}
        readOnly={!editing}
        tabIndex={editing ? 0 : -1}
        rows={lines.length}
        cols={Math.max(2, ...lines.map(l => l.length + 1))}
        maxLength={LIMITS.maxTextLength}
        placeholder={editing ? 'Type…' : ''}
        aria-label="Text"
        spellCheck={editing}
        style={{ pointerEvents: editing ? 'auto' : 'none' }}
        onPointerDown={e => e.stopPropagation()}
        onFocus={() => {
          if (!draft) before.current ??= session.find(item.id)?.item ?? item
        }}
        onChange={e => {
          const value = e.target.value.slice(0, LIMITS.maxTextLength)
          if (draft) setDraftText(value)
          else session.update(page, { ...item, text: value, u: session.clock.next() })
        }}
        onBlur={finishEdit}
        onKeyDown={e => {
          if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) e.currentTarget.blur()
        }}
      />
      {selected && !editing && !draft && (
        <button
          className="gb-delete-btn"
          aria-label="Delete text"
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
