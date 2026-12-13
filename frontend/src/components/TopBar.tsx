// The bar across the top: home, boards drawer, board title, connection status, undo/redo,
// who's here (tap to follow someone), share, help and settings. On a phone it takes two
// rows: the title gets one, the tools the other (styles/app.css).

import { useEffect, useRef, useState } from 'react'
import { initials, LIMITS, type Peer } from '@grooveboard/shared'
import { HOME_PATH, inPageClick } from '../lib/route'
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
  /** The id of the person you're following, if any. */
  following: string | null
  /** Start (or stop) following someone. */
  onFollow(id: string): void
  /** Back to the landing page. */
  onHome(): void
  onBoards(): void
  onShare(): void
  onSettings(): void
  onHelp(): void
}

const MAX_AVATARS = 5

export function TopBar(props: TopBarProps) {
  const { title, defaultTitle, onTitle, status, pending, canUndo, canRedo, onUndo, onRedo, me, peers, following, onFollow, onHome, onBoards, onShare, onSettings, onHelp } = props
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(title)
  const [people, setPeople] = useState(false)
  const peopleRef = useRef<HTMLDivElement>(null)

  // Close the list of people when tapping elsewhere.
  useEffect(() => {
    if (!people) return
    const onDown = (e: PointerEvent) => {
      if (!peopleRef.current?.contains(e.target as Node)) setPeople(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPeople(false)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [people])

  const commit = () => {
    setEditing(false)
    const next = draft.trim().slice(0, LIMITS.maxTitleLength)
    if (next !== title) onTitle(next)
  }

  // Offline, changes wait in this tab until GrooveBoard is back: leaving the board (or
  // closing the tab) loses them. Say so, briefly, once there's something to lose.
  const unsaved = status === 'offline' && pending > 0
  const statusText =
    status === 'live' ? 'Live'
      : status === 'connecting' ? 'Connecting…'
        : unsaved ? 'Offline · not saved yet' : 'Offline'
  const statusHint =
    status === 'live' ? 'Changes are shared as you make them'
      : unsaved ? "Can't reach GrooveBoard. Your changes are saved when it's back, if you stay on this board until then."
        : status === 'offline' ? "Can't reach GrooveBoard. Keep drawing: your changes are saved when it's back."
          : 'Joining the board…'
  const shown = peers.slice(0, MAX_AVATARS - 1)
  const more = peers.length - shown.length

  return (
    <header className="gb-topbar">
      <div className="gb-topbar-group">
        <a className="gb-btn gb-btn-icon" href={HOME_PATH} onClick={inPageClick(onHome)} title="Home" aria-label="Home">
          <Icon name="home" size={17} />
        </a>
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
          <span className={`gb-chip${unsaved ? ' gb-chip-warn' : ''}`} title={statusHint} role="status">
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

        <div className="gb-people" ref={peopleRef}>
          <button
            className="gb-avatars"
            aria-label={`${peers.length + 1} here${peers.length ? ': tap to follow someone' : ''}`}
            title={peers.length ? 'Who’s here: tap to follow someone' : 'Just you so far'}
            aria-haspopup="true"
            aria-expanded={people}
            onClick={() => setPeople(o => !o)}
          >
            <span className="gb-avatar" style={{ background: me.color }} title={`${me.name} (you)`}>{initials(me.name)}</span>
            {shown.map(p => (
              <span key={p.id} className={`gb-avatar${p.id === following ? ' following' : ''}`} style={{ background: p.color }} title={p.name}>{initials(p.name)}</span>
            ))}
            {more > 0 && <span className="gb-avatar gb-avatar-more" title={`${more} more`}>+{more}</span>}
          </button>
          {people && (
            <div className="gb-popover gb-people-list" role="dialog" aria-label="Who’s here">
              <div className="gb-people-row">
                <span className="gb-avatar" style={{ background: me.color }}>{initials(me.name)}</span>
                <span className="gb-people-name">{me.name} (you)</span>
              </div>
              {peers.map(p => (
                <div className="gb-people-row" key={p.id}>
                  <span className="gb-avatar" style={{ background: p.color }}>{initials(p.name)}</span>
                  <span className="gb-people-name">
                    {p.name}
                    {p.page !== undefined && <span className="gb-people-page">Page {p.page + 1}</span>}
                  </span>
                  <button
                    className={`gb-btn gb-btn-small${p.id === following ? ' active' : ''}`}
                    aria-pressed={p.id === following}
                    aria-label={p.id === following ? `Stop following ${p.name}` : `Follow ${p.name}`}
                    onClick={() => {
                      onFollow(p.id)
                      setPeople(false)
                    }}
                  >
                    {p.id === following ? 'Following' : 'Follow'}
                  </button>
                </div>
              ))}
              {!peers.length && <p className="gb-people-hint">Share the link to draw together. You can follow anyone here to see the page they’re on.</p>}
            </div>
          )}
        </div>

        <button className="gb-btn" onClick={onShare} aria-label="Share" title="Share">
          <Icon name="share" size={14} />
          <span className="gb-hide-small">Share</span>
        </button>
        <button className="gb-btn gb-btn-icon" onClick={onHelp} aria-label="Help" title="Help (?)">
          <span className="gb-help-mark" aria-hidden="true">?</span>
        </button>
        <button className="gb-btn gb-btn-icon" onClick={onSettings} aria-label="Settings" title="Settings">
          <Icon name="settings" size={16} />
        </button>
      </div>
    </header>
  )
}
