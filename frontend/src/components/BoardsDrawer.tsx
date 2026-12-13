// The boards you opened on this device (there are no accounts), and a new-board button.

import { useEffect, useState } from 'react'
import { boardTitle } from '@grooveboard/shared'
import { HOME_PATH, boardPath } from '../lib/route'
import { deviceBoards, type RecentBoard } from '../lib/prefs'
import { Icon } from './Icon'
import { timeAgo } from './constants'

interface BoardsDrawerProps {
  currentId: string
  onOpen(id: string): void
  onNew(): void
  /** Go to the landing page. */
  onHome(): void
  onClose(): void
}

export function BoardsDrawer({ currentId, onOpen, onNew, onHome, onClose }: BoardsDrawerProps) {
  const [boards, setBoards] = useState<RecentBoard[]>(deviceBoards.list)
  const [search, setSearch] = useState('')
  const shown = boards.filter(b => boardTitle(b.title, b.id).toLowerCase().includes(search.trim().toLowerCase()))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      <div className="gb-scrim" onPointerDown={onClose} />
      <aside className="gb-drawer" aria-label="Your boards">
        <div className="gb-drawer-head">
          <a
            className="gb-logo gb-logo-link"
            href={HOME_PATH}
            title="Home"
            onClick={e => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return
              e.preventDefault()
              onHome()
            }}
          >
            <span className="gb-logo-mark" />GrooveBoard
          </a>
          <button onClick={onClose} className="gb-btn gb-btn-ghost gb-btn-icon" aria-label="Close" title="Close (Esc)">
            <Icon name="x" size={16} />
          </button>
        </div>

        <div style={{ padding: '14px 16px 10px' }}>
          <button className="gb-btn gb-btn-primary" style={{ width: '100%', justifyContent: 'center', height: 42 }} onClick={onNew}>
            <Icon name="plus" size={16} />
            New blank board
          </button>
        </div>

        {boards.length > 0 && (
          <div style={{ padding: '4px 16px 12px' }}>
            <div className="gb-search">
              <Icon name="search" size={14} />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search your boards…" aria-label="Search your boards" />
            </div>
          </div>
        )}

        <div className="gb-board-list">
          <div className="gb-label" style={{ padding: '8px 8px 6px' }}>Recent on this device</div>
          {boards.length === 0 && <div className="gb-empty">Boards you open will be listed here.</div>}
          {boards.length > 0 && shown.length === 0 && <div className="gb-empty">No boards match “{search}”.</div>}
          {shown.map(b => (
            <div key={b.id} className={`gb-board-item${b.id === currentId ? ' current' : ''}`}>
              <a
                href={boardPath(b.id)}
                aria-current={b.id === currentId ? 'page' : undefined}
                onClick={e => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return
                  e.preventDefault()
                  onOpen(b.id)
                }}
              >
                <span className="gb-dot" style={{ width: 10, height: 10, background: 'var(--gb-accent)' }} />
                <span style={{ minWidth: 0 }}>
                  <div className="gb-board-title">{boardTitle(b.title, b.id)}</div>
                  <div className="gb-board-when">{b.id === currentId ? 'Open now' : `Opened ${timeAgo(b.openedAt)}`}</div>
                </span>
              </a>
              {b.id !== currentId && (
                <button
                  className="gb-icon-btn"
                  aria-label={`Remove ${boardTitle(b.title, b.id)} from this list`}
                  title="Remove from this list (the board itself stays)"
                  onClick={() => {
                    deviceBoards.forget(b.id)
                    setBoards(deviceBoards.list())
                  }}
                >
                  <Icon name="x" size={14} />
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="gb-drawer-foot">
          <span className="gb-choice-desc">Boards are kept for 30 days after the last visit.</span>
        </div>
      </aside>
    </>
  )
}
