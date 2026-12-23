import { useEffect, useState } from 'react'
import { LIMITS, trashEndsAt, type TrashedBoard } from '@grooveboard/shared'
import type { Notice } from '../realtime/session'
import { Icon } from './Icon'
import { longDate } from './constants'

const TEXT: Record<Notice['kind'], string> = {
  'board-full': 'This board is full, so the last change wasn’t saved. Clear a page or start a new board to keep going.',
  unavailable: 'GrooveBoard is taking a short break. Keep drawing: your changes will be shared when it’s back.',
}

export function Toast({ notice, onDismiss }: { notice: Notice; onDismiss(): void }) {
  return (
    <div className="gb-toasts">
      <div className="gb-toast" role="alert">
        <span>{TEXT[notice.kind]}</span>
        <button className="gb-icon-btn" onClick={onDismiss} aria-label="Dismiss">
          <Icon name="x" size={14} />
        </button>
      </div>
    </div>
  )
}

/** A board that loads quickly never shows the note below. */
export const LOADING_NOTE_MS = 500

/** Over the page while the board is on its way and this device has no copy of it, so an
 * empty page isn't taken for an empty board. */
export function BoardLoading({ offline }: { offline: boolean }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setShown(true), LOADING_NOTE_MS)
    return () => clearTimeout(t)
  }, [])
  if (!shown) return null
  return (
    <div className="gb-page-loading" role="status">
      <span className="gb-spinner" aria-hidden="true" />
      {offline ? 'Can’t connect. Trying again…' : 'Loading the board…'}
    </div>
  )
}

export function RoomFull({ onRetry, onNewBoard }: { onRetry(): void; onNewBoard(): void }) {
  return (
    <div className="gb-fullscreen-msg">
      <div className="gb-modal" role="dialog" aria-labelledby="gb-room-full">
        <h2 id="gb-room-full">Lots of people are here already</h2>
        <p className="gb-modal-sub" style={{ lineHeight: 1.5, marginTop: 10 }}>
          A board fits {LIMITS.maxPeersPerBoard} people at once. Try again in a little while, or start a board of your own.
        </p>
        <div className="gb-modal-foot">
          <button className="gb-btn" onClick={onNewBoard}>New board</button>
          <button className="gb-btn gb-btn-primary" onClick={onRetry}>Try again</button>
        </div>
      </div>
    </div>
  )
}

interface NoBoardProps {
  /** Takes it off your boards list, if it is on it: then it was a board, and has expired. */
  onForget?(): void
  onHome(): void
  onNewBoard(): void
}

/** The address isn't a board's: a link typed wrong, or a board that expired. */
export function NoBoard({ onForget, onHome, onNewBoard }: NoBoardProps) {
  useEffect(() => {
    document.title = 'No board here · GrooveBoard'
  }, [])
  return (
    <div className="gb-fullscreen-msg">
      <div className="gb-modal" role="dialog" aria-labelledby="gb-no-board">
        <h2 id="gb-no-board">No board here</h2>
        <p className="gb-modal-sub" style={{ lineHeight: 1.5, marginTop: 10 }}>
          {onForget
            ? `This board is gone. Boards are kept for ${LIMITS.retentionDays} days after the last visit.`
            : `Check the link for a typo. If it’s right, the board may be gone: boards are kept for ${LIMITS.retentionDays} days after the last visit.`}
        </p>
        {onForget && (
          <p style={{ marginTop: 12 }}>
            <button className="gb-link-btn" onClick={onForget}>Take it off my list of boards</button>
          </p>
        )}
        <div className="gb-modal-foot">
          <button className="gb-btn" onClick={onHome}>Home</button>
          <button className="gb-btn gb-btn-primary" onClick={onNewBoard}>New board</button>
        </div>
      </div>
    </div>
  )
}

interface BoardDeletedProps {
  /** The board as it is in your trash, if it is in yours. */
  inYourTrash?: TrashedBoard
  onRestore(): Promise<void>
  /** Takes it off your boards list. */
  onForget(): void
  onHome(): void
  onNewBoard(): void
}

/** The board is in someone's trash, or deleted for good. Yours: restore it from here. */
export function BoardDeleted({ inYourTrash, onRestore, onForget, onHome, onNewBoard }: BoardDeletedProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const restore = async () => {
    setBusy(true)
    setError('')
    try {
      await onRestore()
    } catch {
      setError('Couldn’t restore it. Check your internet connection and try again.')
      setBusy(false)
    }
  }
  return (
    <div className="gb-fullscreen-msg">
      <div className="gb-modal" role="dialog" aria-labelledby="gb-board-deleted">
        {inYourTrash ? (
          <>
            <h2 id="gb-board-deleted">This board is in your trash</h2>
            <p className="gb-modal-sub" style={{ lineHeight: 1.5, marginTop: 10 }}>
              Nobody can open it while it’s there. It will be deleted for good on {longDate(trashEndsAt(inYourTrash))}, unless you restore it.
            </p>
            {error && <p className="gb-form-error" role="alert">{error}</p>}
            <div className="gb-modal-foot">
              <button className="gb-btn" onClick={onHome}>Home</button>
              <button className="gb-btn gb-btn-primary" onClick={() => void restore()} disabled={busy}>
                {busy ? 'Restoring…' : 'Restore it'}
              </button>
            </div>
          </>
        ) : (
          <>
            <h2 id="gb-board-deleted">This board was deleted</h2>
            <p className="gb-modal-sub" style={{ lineHeight: 1.5, marginTop: 10 }}>
              The person who made it deleted it, so it can’t be opened any more.
            </p>
            <p style={{ marginTop: 12 }}>
              <button className="gb-link-btn" onClick={onForget}>Take it off my list of boards</button>
            </p>
            <div className="gb-modal-foot">
              <button className="gb-btn" onClick={onHome}>Home</button>
              <button className="gb-btn gb-btn-primary" onClick={onNewBoard}>New board</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

