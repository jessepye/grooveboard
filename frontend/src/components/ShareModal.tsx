// Share: the board's link. There are no accounts: anyone with the link can draw.

import { useState } from 'react'
import { LIMITS } from '@grooveboard/shared'
import { Icon } from './Icon'
import { Modal } from './Modal'

interface ShareModalProps {
  title: string
  url: string
  onClose(): void
}

export function ShareModal({ title, url, onClose }: ShareModalProps) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      const input = document.getElementById('gb-share-link') as HTMLInputElement | null
      input?.select()
      document.execCommand?.('copy')
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const { host, pathname } = new URL(url)
  const typeable = !pathname.startsWith('/b/') // older boards' links are too long to type

  return (
    <Modal title="Share board" subtitle={title} onClose={onClose}>
      {typeable && <p className="gb-link-typed" aria-label="Link to type">{host}/<wbr /><span>{pathname.slice(1)}</span></p>}
      <div className="gb-link-row">
        <div className="gb-link-box">
          <Icon name="globe" size={14} />
          <input id="gb-share-link" readOnly value={url} aria-label="Board link" onFocus={e => e.currentTarget.select()} />
        </div>
        <button className="gb-btn gb-btn-primary" onClick={copy}>
          <Icon name={copied ? 'check' : 'copy'} size={14} />
          {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
      <div className="gb-note">
        <Icon name="people" size={16} />
        <span>
          Anyone with this link can see and draw on this board — no sign-in needed. Share it only with people you
          want here. Boards are kept for {LIMITS.retentionDays} days after the last visit.
        </span>
      </div>
      <div className="gb-modal-foot">
        {'share' in navigator && (
          <button className="gb-btn" onClick={() => navigator.share({ title: title || 'GrooveBoard', url }).catch(() => {})}>
            <Icon name="share" size={14} />
            Send…
          </button>
        )}
        <button className="gb-btn gb-btn-ghost" onClick={onClose}>Done</button>
      </div>
    </Modal>
  )
}
