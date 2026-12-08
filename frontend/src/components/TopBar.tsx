// The bar across the top: boards drawer, board title, connection status, undo/redo,
// who's here, share and settings.

import { useState } from 'react'
import { initials, LIMITS, type Peer } from '@grooveboard/shared'
import type { Status } from '../realtime/session'
import { Icon } from './Icon'

interface TopBarProps {
  title: string
  /** Shown when the board has no title: its made-up name. */
  defaultTitle: string
  onTitle(title: string): void
  status: Status
  pending: number
  canUndo: boolean
  canRedo: boolean
  onUndo(): void
  onRedo(): void
  me: { name: string; color: string }
  peers: Peer[]
  onBoards(): void
  onShare(): void
  onSettings(): void
}

const MAX_AVATARS = 5

export function TopBar(props: TopBarProps) {
  const { title, defaultTitle, onTitle, status, pending, canUndo, canRedo, onUndo, onRedo, me, peers, onBoards, onShare, onSettings } = props
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(title)

  const commit = () => {
    setEditing(false)
    const next = draft.trim().slice(0, LIMITS.maxTitleLength)
    if (next !== title) onTitle(next)
  }

  const statusText =
    status === 'live' ? 'Live'
      : status === 'connecting' ? 'Connecting…'
        : pending ? `Offline · ${pending} to sync` : 'Offline'
  const statusHint =
    status === 'live' ? 'Changes are shared as you make them'
      : status === 'offline' ? "Can't reach GrooveBoard. Keep drawing: your changes will be shared when it's back."
        : 'Joining the board…'
  const shown = peers.slice(0, MAX_AVATARS - 1)
  const more = peers.length - shown.length

  return (
    <header className="gb-topbar">
      <div className="gb-topbar-group">
        <button className="gb-btn" onClick={onBoards} title="Your boards" aria-label="Your boards">
          <Icon name="menu" size={16} />
          <span className="gb-hide-small">Boards</span>
        </button>
        <div className="gb-panel gb-title-box">
          {editing ? (
            <input
              className="gb-title-input"
              autoFocus
              value={draft}
              maxLength={LIMITS.maxTitleLength}
              aria-label="Board title"
              placeholder={defaultTitle}
              onChange={e => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={e => {
                if (e.key === 'Enter') commit()
                if (e.key === 'Escape') {
                  setDraft(title)
                  setEditing(false)
                }
              }}
            />
          ) : (
            <button
              className={`gb-title${title ? '' : ' placeholder'}`}
              title="Rename board"
              onClick={() => {
                setDraft(title)
                setEditing(true)
              }}
            >
              {title || defaultTitle}
            </button>
          )}
          <span className="gb-chip" title={statusHint} role="status">
            <span className={`gb-dot ${status === 'live' ? '' : status}`} />
            {statusText}
          </span>
        </div>
      </div>

      <div className="gb-topbar-group">
        <div className="gb-panel gb-undo-group">
          <button className="gb-icon-btn" onClick={onUndo} disabled={!canUndo} aria-label="Undo" title="Undo (Ctrl+Z)">
            <Icon name="undo" size={16} />
          </button>
          <button className="gb-icon-btn" onClick={onRedo} disabled={!canRedo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)">
            <Icon name="redo" size={16} />
          </button>
        </div>

        <div className="gb-avatars gb-hide-small" aria-label={`${peers.length + 1} here`}>
          <span className="gb-avatar" style={{ background: me.color }} title={`${me.name} (you)`}>{initials(me.name)}</span>
          {shown.map(p => (
            <span key={p.id} className="gb-avatar" style={{ background: p.color }} title={p.name}>{initials(p.name)}</span>
          ))}
          {more > 0 && <span className="gb-avatar gb-avatar-more" title={`${more} more`}>+{more}</span>}
        </div>

        <button className="gb-btn" onClick={onShare} aria-label="Share" title="Share">
          <Icon name="share" size={14} />
          <span className="gb-hide-small">Share</span>
        </button>
        <button className="gb-btn gb-btn-icon" onClick={onSettings} aria-label="Settings" title="Settings">
          <Icon name="settings" size={16} />
        </button>
      </div>
    </header>
  )
}
