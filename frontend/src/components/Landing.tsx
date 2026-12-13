// The landing page at /. Two versions, chosen by whether this device has opened boards:
// - new here: what GrooveBoard is, a big button to start a board, and how it works;
// - coming back: a greeting with your made-up name, the same button, and your boards.
// Starting a board is one press in both.

import { useEffect, useState, type MouseEvent } from 'react'
import { LIMITS, boardTitle, initials } from '@grooveboard/shared'
import { STICKY_COLORS } from '../drawing/gestures'
import type { BoardList, RecentBoard } from '../lib/prefs'
import { NEW_BOARD_PATH, boardPath } from '../lib/route'
import { Icon } from './Icon'
import { LandingArt } from './LandingArt'
import { timeAgo } from './constants'

/** The same as index.html's title, for coming back here from a board. */
const HOME_TITLE = 'GrooveBoard: a free, simple online whiteboard'

/** Boards shown before "Show all", and the list length from which a search box helps. */
const FIRST_BOARDS = 12
const SEARCH_FROM = 7
const DAY_MS = 24 * 60 * 60 * 1000

interface LandingProps {
  boards: BoardList
  /** Your made-up name and color. */
  me: { name: string; color: string }
  onOpenBoard(id: string): void
  onNewBoard(): void
}

/** Plain clicks stay in the page; Ctrl/Cmd/Shift-clicks open the link as the browser would. */
const inPage = (go: () => void) => (e: MouseEvent) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  e.preventDefault()
  go()
}

export function Landing({ boards, me, onOpenBoard, onNewBoard }: LandingProps) {
  const [list, setList] = useState<RecentBoard[]>(() => boards.list())

  useEffect(() => {
    document.title = HOME_TITLE
  }, [])

  // Boards opened in another tab show up here too.
  useEffect(() => {
    const refresh = () => setList(boards.list())
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [boards])

  const start = (
    <a className="gb-btn gb-btn-primary gb-btn-big" href={NEW_BOARD_PATH} onClick={inPage(onNewBoard)}>
      <Icon name="plus" size={20} />
      Start a new board
    </a>
  )
  const returning = list.length > 0

  return (
    <div className="gb-landing">
      <header className="gb-landing-head">
        <span className="gb-logo gb-landing-logo"><span className="gb-logo-mark" />GrooveBoard</span>
        <nav aria-label="GrooveBoard">
          <a href="/about">About</a>
        </nav>
      </header>

      <main className="gb-landing-main">
        {returning ? (
          <>
            <section className="gb-welcome">
              <div className="gb-welcome-text">
                <h1>
                  <span className="gb-avatar gb-welcome-avatar" style={{ background: me.color }} aria-hidden="true">{initials(me.name)}</span>
                  <span>Welcome back, {me.name}.</span>
                </h1>
                <p className="gb-landing-lede">Pick up where you left off, or start something new.</p>
              </div>
              {start}
            </section>
            <YourBoards
              list={list}
              onOpen={onOpenBoard}
              onForget={id => {
                boards.forget(id)
                setList(boards.list())
              }}
            />
          </>
        ) : (
          <>
            <section className="gb-hero">
              <div className="gb-hero-text">
                <h1>A simple whiteboard to draw on together</h1>
                <p className="gb-landing-lede">
                  Start a board, share the link, and everyone can draw, write and add sticky notes at the same time.
                  No sign-in, nothing to install.
                </p>
                {start}
                <p className="gb-hero-note">Free. Works on computers, Chromebooks, tablets and phones.</p>
              </div>
              <div className="gb-landing-art">
                <LandingArt />
              </div>
            </section>
            <HowItWorks />
          </>
        )}

        <p className="gb-landing-fine">
          Anyone with a board’s link can open and change it, so share it only with people you trust.
          Boards are deleted {LIMITS.retentionDays} days after anyone last opens or changes them.
        </p>
      </main>

      <footer className="gb-landing-foot">
        <div className="gb-landing-foot-inner">
          <nav aria-label="More about GrooveBoard">
            <a href="/about">About GrooveBoard</a>
            <a href="/jamboard-alternative">Jamboard alternative</a>
          </nav>
          <p>GrooveBoard is free to use, with no accounts.</p>
        </div>
      </footer>
    </div>
  )
}

function HowItWorks() {
  return (
    <section className="gb-steps" aria-labelledby="gb-steps-title">
      <h2 id="gb-steps-title">How it works</h2>
      <ol>
        <li>
          <span className="gb-step-num" aria-hidden="true">1</span>
          <h3>Start a board</h3>
          <p>Press <b>Start a new board</b>. It opens right away.</p>
        </li>
        <li>
          <span className="gb-step-num" aria-hidden="true">2</span>
          <h3>Share the link</h3>
          <p>Press <b>Share</b> on the board and send the link to anyone you want to draw with.</p>
        </li>
        <li>
          <span className="gb-step-num" aria-hidden="true">3</span>
          <h3>Draw together</h3>
          <p>Everyone’s drawings and notes show up as they happen. Everything is saved as you go.</p>
        </li>
      </ol>
    </section>
  )
}

interface YourBoardsProps {
  list: RecentBoard[]
  onOpen(id: string): void
  onForget(id: string): void
}

function YourBoards({ list, onOpen, onForget }: YourBoardsProps) {
  const [search, setSearch] = useState('')
  const [all, setAll] = useState(false)
  const [now] = useState(Date.now)
  const query = search.trim().toLowerCase()
  const matching = list.filter(b => boardTitle(b.title, b.id).toLowerCase().includes(query))
  const shown = all || query ? matching : matching.slice(0, FIRST_BOARDS)

  return (
    <section className="gb-your-boards" aria-labelledby="gb-your-boards-title">
      <div className="gb-section-head">
        <div>
          <h2 id="gb-your-boards-title">Your boards</h2>
          <p className="gb-section-sub">The boards you’ve opened on this device.</p>
        </div>
        {list.length >= SEARCH_FROM && (
          <div className="gb-search gb-landing-search">
            <Icon name="search" size={14} />
            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search your boards…" aria-label="Search your boards" />
          </div>
        )}
      </div>

      {matching.length === 0 && <p className="gb-empty">No boards match “{search}”.</p>}
      <ul className="gb-board-grid">
        {shown.map(b => {
          const title = boardTitle(b.title, b.id)
          const old = now - b.openedAt > LIMITS.retentionDays * DAY_MS
          return (
            <li key={b.id} className="gb-board-card">
              <a href={boardPath(b.id)} onClick={inPage(() => onOpen(b.id))}>
                <span className="gb-board-glyph" style={{ background: boardColor(b.id) }} aria-hidden="true" />
                <span className="gb-board-card-text">
                  <span className="gb-board-card-title">{title}</span>
                  <span className="gb-board-card-when">
                    Opened {timeAgo(b.openedAt, now)}
                    {old && ' · may have been deleted'}
                  </span>
                </span>
              </a>
              <button
                className="gb-icon-btn"
                aria-label={`Remove ${title} from this list`}
                title="Remove from this list (the board itself stays)"
                onClick={() => onForget(b.id)}
              >
                <Icon name="x" size={14} />
              </button>
            </li>
          )
        })}
      </ul>
      {shown.length < matching.length && (
        <button className="gb-btn gb-landing-more" onClick={() => setAll(true)}>
          Show all {matching.length} boards
        </button>
      )}
    </section>
  )
}

/** A sticky-note color for a board, the same every time, so boards are easier to tell apart. */
function boardColor(id: string): string {
  let h = 0x811c9dc5 // FNV-1a
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0
  return STICKY_COLORS[h % STICKY_COLORS.length].value
}
