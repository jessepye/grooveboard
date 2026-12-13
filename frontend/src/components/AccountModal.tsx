// Sign in / create an account. A stub: accounts come later (Phase 3, docs/roadmap.md).
// Until then it says they're coming and what works without one, and switches between
// signing in and creating an account the way the real screen will. The forms go here.

import { useState } from 'react'
import { Icon } from './Icon'
import { Modal } from './Modal'

export type AccountAction = 'sign-in' | 'create'

interface AccountModalProps {
  action: AccountAction
  onClose(): void
}

export function AccountModal({ action: first, onClose }: AccountModalProps) {
  const [action, setAction] = useState(first)
  const signIn = action === 'sign-in'

  return (
    <Modal title={signIn ? 'Sign in' : 'Create an account'} onClose={onClose}>
      <div className="gb-account">
        <span className="gb-chip gb-account-soon">Coming soon</span>
        <p>
          {signIn ? 'Signing in isn’t ready yet.' : 'Accounts aren’t ready yet.'} With an account, your boards
          will be with you on any computer, tablet or phone, not just this one.
        </p>
        <div className="gb-note">
          <Icon name="check" size={16} />
          <span>
            Until then, you don’t need one. Start a board and share its link to draw together, and the boards you
            open are listed on this device.
          </span>
        </div>
        <p className="gb-account-switch">
          {signIn ? 'No account yet? ' : 'Already have one? '}
          <button className="gb-link-btn" onClick={() => setAction(signIn ? 'create' : 'sign-in')}>
            {signIn ? 'Create an account' : 'Sign in'}
          </button>
        </p>
      </div>
      <div className="gb-modal-foot">
        <button className="gb-btn gb-btn-primary" onClick={onClose}>Got it</button>
      </div>
    </Modal>
  )
}
