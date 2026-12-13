// The landing page at /. Two versions, chosen by whether you have boards (or an account):
// - new here: what GrooveBoard is, a big button to start a board, and how it works;
// - coming back: "Welcome back", the same button, and your boards: those opened on this
//   device, or, signed in, your account's, the same on every device.
// Starting a board is one press in both. Sign in and Create account are in the header
// (AccountModal); signed in, the header has your account instead, and the boards you made
// can be deleted, into your trash (TrashModal), with a moment to undo.

import { useEffect, useState } from 'react'
import { LIMITS, boardTitle, initials } from '@grooveboard/shared'
import type { Account } from '../account/account'
import { useAccount, useBoards, useTrash } from '../account/useAccount'
import { STICKY_COLORS } from '../drawing/gestures'
import type { BoardList, RecentBoard } from '../lib/prefs'
import { NEW_BOARD_PATH, boardPath, inPageClick, isSignInReturn } from '../lib/route'
import { AccountModal, type AccountAction } from './AccountModal'
import { Icon } from './Icon'
import { LandingArt } from './LandingArt'
import { TrashModal } from './TrashModal'
import { timeAgo } from './constants'

/** The same as index.html's title, for coming back here from a board. */
const HOME_TITLE = 'GrooveBoard: a free, simple online whiteboard'

/** Boards shown before "Show all", and the list length from which a search box helps. */
const FIRST_BOARDS = 12
const SEARCH_FROM = 7
const DAY_MS = 24 * 60 * 60 * 1000

interface LandingProps {
  account: Account
  /** Your made-up name and color. */
  me: { name: string; color: string }
  onOpenBoard(id: string): void
  onNewBoard(): void
}

export function Landing({ account, me, onOpenBoard, onNewBoard }: LandingProps) {
  const { user, loaded, unsaved } = useAccount(account)
  const list = useBoards(account.boards)
  // Back from Google (/signed-in): the account dialog finishes signing in.
  const [modal, setModal] = useState<AccountAction | null>(() => (isSignInReturn() ? 'google' : null))
  const signedIn = user !== null

  useEffect(() => {
    document.title = HOME_TITLE
  }, [])

  // Coming back to the page shows the list as the account has it now.
  useEffect(() => {
    void account.sync()
  }, [account])

  const start = (
    <a className="gb-btn gb-btn-primary gb-btn-big" href={NEW_BOARD_PATH} onClick={inPageClick(onNewBoard)}>
      <Icon name="plus" size={20} />
      Start a new board
    </a>
  )
  const returning = signedIn || list.length > 0

  return (
    <div className="gb-landing">
      <header className="gb-landing-head">
        <span className="gb-logo gb-landing-logo"><span className="gb-logo-mark" />GrooveBoard</span>
        <nav className="gb-landing-nav" aria-label="GrooveBoard">
          <a className="gb-landing-about" href="/about">About</a>
          {signedIn ? (
            <button className="gb-btn gb-btn-ghost gb-landing-me" onClick={() => setModal('account')} aria-label="Your account" title={user.email}>
              <span className="gb-avatar" style={{ background: me.color }} aria-hidden="true">{initials(me.name)}</span>
              <span className="gb-landing-me-label">Account</span>
            </button>
          ) : (
            <>
              <button className="gb-btn gb-btn-ghost" onClick={() => setModal('sign-in')}>Sign in</button>
              <button className="gb-btn gb-landing-create" onClick={() => setModal('create')}>Create account</button>
            </>
          )}
        </nav>
      </header>

      <main className="gb-landing-main">
        {returning ? (
          <>
            <section className="gb-welcome">
              <div className="gb-welcome-text">
                <h1>
                  {signedIn ? (
                    <span className="gb-avatar gb-welcome-avatar gb-welcome-me" style={{ background: me.color }} aria-hidden="true">{initials(me.name)}</span>
                  ) : (
                    <span className="gb-avatar gb-welcome-avatar" aria-hidden="true"><Icon name="user" size={24} /></span>
                  )}
                  <span>Welcome back, {signedIn ? `${me.name}.` : 'anonymous user.'}</span>
                </h1>
                <p className="gb-landing-lede">Pick up where you left off, or start something new.</p>
              </div>
              {start}
            </section>
            <YourBoards
              boards={account.boards}
              list={list}
              where={signedIn ? 'account' : 'device'}
              loading={signedIn && !loaded}
              unsaved={unsaved}
              onOpen={onOpenBoard}
            />
            {!signedIn && (
              <aside className="gb-account-callout" aria-labelledby="gb-account-callout-title">
                <span className="gb-account-callout-icon" aria-hidden="true"><Icon name="user" size={22} /></span>
                <div className="gb-account-callout-text">
                  <h2 id="gb-account-callout-title">Keep your boards on every device</h2>
                  <p>You’re not signed in, so this list is only on this device. With an account, your boards are with you on any computer, tablet or phone.</p>
                </div>
                <div className="gb-account-callout-actions">
                  <button className="gb-btn gb-btn-primary" onClick={() => setModal('create')}>Create an account</button>
                  <button className="gb-btn gb-btn-ghost" onClick={() => setModal('sign-in')}>Sign in</button>
                </div>
              </aside>
            )}
          </>
        ) : (
          <>
            <section className="gb-hero">
              <div className="gb-hero-text">
                <h1>A simple whiteboard to draw on together</h1>
                <p className="gb-landing-lede">
                  Start a board, share the link, and everyone can draw, write and add sticky notes at the same time.
                  No account needed, nothing to install.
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
          <p>GrooveBoard is free to use. You don’t need an account.</p>
        </div>
      </footer>

      {modal && <AccountModal action={modal} account={account} me={me} onClose={() => setModal(null)} />}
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
  boards: BoardList
  list: RecentBoard[]
  /** Where the list is kept: this device, or your account (every device). */
  where: 'device' | 'account'
  /** Signed in on this device for the first time: the list is on its way. */
  loading: boolean
  /** Some changes aren't saved to the account yet. */
  unsaved: boolean
  onOpen(id: string): void
}

type ListNotice = { kind: 'trashed'; id: string; title: string } | { kind: 'error'; text: string }

function YourBoards({ boards, list, where, loading, unsaved, onOpen }: YourBoardsProps) {
  const [search, setSearch] = useState('')
  const [all, setAll] = useState(false)
  const [now] = useState(Date.now)
  const trash = useTrash(boards)
  const [trashOpen, setTrashOpen] = useState(false)
  const [notice, setNotice] = useState<ListNotice | null>(null)

  const remove = async (b: RecentBoard, title: string) => {
    if (!b.owned) {
      boards.forget(b.id)
      return
    }
    setNotice(null)
    try {
      await boards.deleteBoard(b.id)
      setNotice({ kind: 'trashed', id: b.id, title })
    } catch {
      setNotice({ kind: 'error', text: `Couldn’t delete “${title}”. Check your internet connection and try again.` })
    }
  }
  const undo = async (id: string, title: string) => {
    setNotice(null)
    try {
      await boards.restoreBoard(id)
    } catch {
      setNotice({ kind: 'error', text: `Couldn’t bring “${title}” back. It’s in your trash: try again from there.` })
    }
  }
  const query = search.trim().toLowerCase()
  const matching = list.filter(b => boardTitle(b.title, b.id).toLowerCase().includes(query))
  const shown = all || query ? matching : matching.slice(0, FIRST_BOARDS)

  return (
    <section className="gb-your-boards" aria-labelledby="gb-your-boards-title">
      <div className="gb-section-head">
        <div>
          <h2 id="gb-your-boards-title">Your boards</h2>
          <p className="gb-section-sub">
            {where === 'account' ? 'The boards you’ve opened, on every device you sign in on.' : 'The boards you’ve opened on this device.'}
          </p>
        </div>
        {list.length >= SEARCH_FROM && (
          <div className="gb-search gb-landing-search">
            <Icon name="search" size={14} />
            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search your boards…" aria-label="Search your boards" />
          </div>
        )}
      </div>

      {list.length === 0 && (
        <p className="gb-empty">
          {loading ? 'Getting your boards…' : 'No boards yet. Boards you open are listed here, on every device you sign in on.'}
        </p>
      )}
      {list.length > 0 && matching.length === 0 && <p className="gb-empty">No boards match “{search}”.</p>}
      <ul className="gb-board-grid">
        {shown.map(b => {
          const title = boardTitle(b.title, b.id)
          const old = now - b.openedAt > LIMITS.retentionDays * DAY_MS
          return (
            <li key={b.id} className="gb-board-card">
              <a href={boardPath(b.id)} onClick={inPageClick(() => onOpen(b.id))}>
                <span className="gb-board-glyph" style={{ background: boardColor(b.id) }} aria-hidden="true" />
                <span className="gb-board-card-text">
                  <span className="gb-board-card-title">{title}</span>
                  <span className="gb-board-card-when">
                    Opened {timeAgo(b.openedAt, now)}
                    {old && ' · may have been deleted'}
                  </span>
                </span>
              </a>
              {b.owned ? (
                <button
                  className="gb-icon-btn gb-board-delete"
                  aria-label={`Delete ${title}`}
                  title="Delete this board (it goes to your trash, and you can restore it)"
                  onClick={() => void remove(b, title)}
                >
                  <Icon name="trash" size={15} />
                </button>
              ) : (
                <button
                  className="gb-icon-btn"
                  aria-label={`Remove ${title} from this list`}
                  title={`Remove from ${where === 'account' ? 'your' : 'this'} list (the board itself stays)`}
                  onClick={() => void remove(b, title)}
                >
                  <Icon name="x" size={14} />
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {notice?.kind === 'trashed' && (
        <p className="gb-landing-notice" role="status">
          “{notice.title}” is in your trash.{' '}
          <button className="gb-link-btn" onClick={() => void undo(notice.id, notice.title)}>Undo</button>
        </p>
      )}
      {notice?.kind === 'error' && <p className="gb-form-error" role="alert">{notice.text}</p>}
      {(shown.length < matching.length || trash.length > 0) && (
        <div className="gb-landing-list-foot">
          {shown.length < matching.length && (
            <button className="gb-btn gb-landing-more" onClick={() => setAll(true)}>
              Show all {matching.length} boards
            </button>
          )}
          {trash.length > 0 && (
            <button className="gb-btn gb-btn-ghost gb-trash-open" onClick={() => setTrashOpen(true)}>
              <Icon name="trash" size={16} />
              Trash ({trash.length})
            </button>
          )}
        </div>
      )}
      {trashOpen && <TrashModal boards={boards} onClose={() => setTrashOpen(false)} />}
      {unsaved && <p className="gb-landing-unsaved" role="status">Some changes aren’t saved to your account yet. They will be when you’re back online.</p>}
    </section>
  )
}

/** A sticky-note color for a board, the same every time, so boards are easier to tell apart. */
function boardColor(id: string): string {
  let h = 0x811c9dc5 // FNV-1a
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0
  return STICKY_COLORS[h % STICKY_COLORS.length].value
}
