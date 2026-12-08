import { LIMITS } from '@grooveboard/shared'
import type { Notice } from '../realtime/session'
import { Icon } from './Icon'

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
