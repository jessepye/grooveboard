// The trash: boards you made and deleted. Nobody can open them while they're here; each
// is deleted for good LIMITS.trashDays after it came, or now with "Delete forever".

import { useState } from 'react'
import { LIMITS, boardTitle, trashEndsAt, type TrashedBoard } from '@grooveboard/shared'
import type { BoardList } from '../lib/prefs'
import { useTrash } from '../account/useAccount'
import { Modal } from './Modal'
import { longDate, timeAgo } from './constants'

const OFFLINE = 'Couldn’t do that just now. Check your internet connection and try again.'

export function TrashModal({ boards, onClose }: { boards: BoardList; onClose(): void }) {
  const trash = useTrash(boards)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const act = async (b: TrashedBoard, what: 'restore' | 'forever') => {
    setBusy(b.id)
    setError('')
    setDone('')
    try {
      if (what === 'restore') await boards.restoreBoard(b.id)
      else await boards.deleteForever(b.id)
      setDone(what === 'restore' ? `“${boardTitle(b.title, b.id)}” is back in your boards.` : `“${boardTitle(b.title, b.id)}” is deleted for good.`)
      setConfirming(null)
    } catch {
      setError(OFFLINE)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal title="Trash" subtitle={`Boards you deleted. Nobody can open them while they’re here, and each is deleted for good ${LIMITS.trashDays} days after you deleted it.`} onClose={onClose}>
      <div className="gb-trash">
        {trash.length === 0 && <p className="gb-empty">The trash is empty.</p>}
        <ul className="gb-trash-list">
          {trash.map(b => {
            const title = boardTitle(b.title, b.id)
            return (
              <li key={b.id} className="gb-trash-item">
                <div className="gb-trash-text">
                  <span className="gb-trash-title">{title}</span>
                  <span className="gb-trash-when">Deleted {timeAgo(b.trashedAt)} · gone for good on {longDate(trashEndsAt(b))}</span>
                </div>
                {confirming === b.id ? (
                  <div className="gb-trash-confirm" role="group" aria-label={`Delete ${title} for good?`}>
                    <span>Delete it for good? This can’t be undone.</span>
                    <div className="gb-trash-actions">
                      <button className="gb-btn" onClick={() => setConfirming(null)} disabled={busy === b.id}>Keep it</button>
                      <button className="gb-btn gb-btn-danger" onClick={() => void act(b, 'forever')} disabled={busy === b.id}>
                        {busy === b.id ? 'Deleting…' : 'Delete forever'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="gb-trash-actions">
                    <button className="gb-btn" onClick={() => void act(b, 'restore')} disabled={busy !== null} aria-label={`Restore ${title}`}>
                      {busy === b.id ? 'Restoring…' : 'Restore'}
                    </button>
                    <button className="gb-link-btn gb-danger-link" onClick={() => setConfirming(b.id)} disabled={busy !== null} aria-label={`Delete ${title} forever`}>
                      Delete forever
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        {error && <p className="gb-form-error" role="alert">{error}</p>}
        {done && <p className="gb-form-info" role="status">{done}</p>}
      </div>
      <div className="gb-modal-foot">
        <button className="gb-btn gb-btn-primary" onClick={onClose}>Done</button>
      </div>
    </Modal>
  )
}
