// Accounts: sign in, create an account, confirm the email with a code, reset a password,
// and, signed in, your account (sign out, delete it). One dialog, a step at a time.
//
// Accounts are optional and for people 13 and older: creating one asks when you were
// born (account/age.ts). Someone too young is told they can't make an account, and that
// they can use GrooveBoard without one.
//
// "Continue with Google" (when the site offers it) leaves for Google and comes back to
// /signed-in, where this dialog opens again to finish ('google'). An account Google
// sign-in has only just made is asked when its person was born, the same question as on
// the create form, before it is used; too young, and it is deleted.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { initials } from '@grooveboard/shared'
import type { Account } from '../account/account'
import { oldEnough, refuseHere, refusedHere } from '../account/age'
import { CognitoError } from '../account/cognito'
import { useAccount } from '../account/useAccount'
import { HOME_PATH } from '../lib/route'
import { Icon } from './Icon'
import { Modal } from './Modal'

export type AccountAction = 'sign-in' | 'create' | 'account' | 'google'

type Step =
  | { kind: 'sign-in'; note?: string }
  | { kind: 'create' }
  | { kind: 'google' }
  | { kind: 'birth'; email: string }
  | { kind: 'too-young' }
  | { kind: 'confirm'; destination?: string }
  | { kind: 'forgot' }
  | { kind: 'reset'; destination?: string }
  | { kind: 'account' }
  | { kind: 'delete' }

const MIN_PASSWORD = 8 // the user pool's policy (infra/template.yaml)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const looksLikeEmail = (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.trim())

interface AccountModalProps {
  action: AccountAction
  account: Account
  /** Your made-up name and color, shown on your account. */
  me: { name: string; color: string }
  onClose(): void
  /** Back from Google: /signed-in's query. */
  returnQuery?: string
}

const FIRST: Record<AccountAction, () => Step> = {
  account: () => ({ kind: 'account' }),
  create: () => ({ kind: refusedHere() ? 'too-young' : 'create' }),
  'sign-in': () => ({ kind: 'sign-in' }),
  google: () => ({ kind: 'google' }),
}

export function AccountModal({ action, account, me, onClose, returnQuery = window.location.search }: AccountModalProps) {
  const state = useAccount(account)
  const first = FIRST[action]()
  const [step, setStep] = useState<Step>(first)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [month, setMonth] = useState('')
  const [year, setYear] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)

  const go = (next: Step) => {
    setStep(next)
    setError('')
    setInfo('')
    setCode('')
  }

  /** Runs a step's action, showing what went wrong in words for people. */
  const run = (fn: () => Promise<void>) => async (e?: FormEvent) => {
    e?.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (err) {
      if (err instanceof CognitoError && err.code === 'UserNotConfirmedException') {
        // Signed up but never typed the code: send a fresh one and ask for it.
        const sent = await account.resendCode(email).catch(() => ({ destination: undefined }))
        go({ kind: 'confirm', destination: sent.destination })
        setInfo('Your account isn’t confirmed yet. We sent you a new code.')
      } else {
        setError(err instanceof CognitoError ? err.message : 'Something went wrong. Check your connection and try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  const checkEmail = () => {
    if (!looksLikeEmail(email)) throw new CognitoError('local', 'Type your email address, like name@example.com.')
  }
  const checkPassword = () => {
    if (password.length < MIN_PASSWORD) throw new CognitoError('local', `Use a password at least ${MIN_PASSWORD} characters long.`)
  }

  const continueWithGoogle = run(() => account.continueWithGoogle())

  // Back from Google: finish signing in (once, though React may run this twice).
  const finishing = useRef(false)
  const closed = useRef(false)
  useEffect(() => {
    if (step.kind !== 'google' || finishing.current) return
    finishing.current = true
    const home = () => window.history.replaceState(null, '', HOME_PATH)
    account.finishGoogle(returnQuery).then(
      r => {
        if (r.kind === 'again') return // on the way to Google again
        home()
        if (r.kind === 'signed-in') return onClose()
        if (closed.current) return account.dropNewAccount()
        if (refusedHere()) {
          void account.refuseNewAccount()
          return go({ kind: 'too-young' })
        }
        go({ kind: 'birth', email: r.email })
      },
      err => {
        home()
        go({ kind: 'sign-in' })
        setError(err instanceof CognitoError ? err.message : 'Something went wrong. Check your connection and try again.')
      },
    )
  }) // after every render, but only does anything once (the ref)

  const confirmBirth = run(async () => {
    if (!month || !year) throw new CognitoError('local', 'Choose the month and year you were born.')
    if (!oldEnough(Number(year), Number(month))) {
      refuseHere()
      await account.refuseNewAccount()
      go({ kind: 'too-young' })
      return
    }
    await account.confirmNewAccount()
    onClose()
  })
  const cancelBirth = () => {
    account.dropNewAccount()
    onClose()
  }

  const signIn = run(async () => {
    checkEmail()
    if (!password) throw new CognitoError('local', 'Type your password.')
    await account.signIn(email, password)
    onClose()
  })

  const create = run(async () => {
    checkEmail()
    checkPassword()
    if (!month || !year) throw new CognitoError('local', 'Choose the month and year you were born.')
    if (!oldEnough(Number(year), Number(month))) {
      refuseHere()
      go({ kind: 'too-young' })
      return
    }
    const sent = await account.signUp(email, password)
    go({ kind: 'confirm', destination: sent.destination })
  })

  const confirm = run(async () => {
    if (!/^\d{6}$/.test(code.trim())) throw new CognitoError('local', 'Type the 6-digit code from the email.')
    await account.confirmSignUp(email, code)
    if (password) {
      await account.signIn(email, password)
      onClose()
    } else {
      go({ kind: 'sign-in', note: 'Your account is ready. Sign in to start using it.' })
    }
  })

  const resend = run(async () => {
    await account.resendCode(email)
    setInfo('We sent a new code. It can take a minute to arrive.')
  })

  const forgot = run(async () => {
    checkEmail()
    const sent = await account.forgotPassword(email)
    setPassword('')
    go({ kind: 'reset', destination: sent.destination })
  })

  const reset = run(async () => {
    if (!/^\d{6}$/.test(code.trim())) throw new CognitoError('local', 'Type the 6-digit code from the email.')
    checkPassword()
    await account.resetPassword(email, code, password)
    onClose()
  })

  const resendReset = run(async () => {
    await account.forgotPassword(email)
    setInfo('We sent a new code. It can take a minute to arrive.')
  })

  const signOut = run(async () => {
    await account.signOut()
    onClose()
  })

  const remove = run(async () => {
    try {
      await account.deleteAccount()
    } catch {
      throw new CognitoError('local', 'Your account couldn’t be deleted just now. Check your connection and try again.')
    }
    onClose()
  })

  const feedback = (
    <>
      {info && <p className="gb-form-info" role="status">{info}</p>}
      {error && <p className="gb-form-error" role="alert">{error}</p>}
    </>
  )
  const emailField = (autoFocus = true) => (
    <Field label="Email">
      <input
        type="email" name="email" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false}
        value={email} onChange={e => setEmail(e.target.value)} autoFocus={autoFocus} required
      />
    </Field>
  )
  const submit = (label: string, busyLabel: string) => (
    <button type="submit" className="gb-btn gb-btn-primary gb-form-submit" disabled={busy}>{busy ? busyLabel : label}</button>
  )
  const google = account.offersGoogle && (
    <div className="gb-google">
      <button type="button" className="gb-google-btn" onClick={() => void continueWithGoogle()} disabled={busy}>
        <GoogleMark />
        Continue with Google
      </button>
      <p className="gb-or"><span>or with your email</span></p>
    </div>
  )
  const birth = <BirthField month={month} year={year} onMonth={setMonth} onYear={setYear} />
  const fine = (
    <p className="gb-form-fine">
      Your account keeps your email address, your settings and the list of boards you open, not what’s on
      them. You can delete it at any time.
    </p>
  )

  switch (step.kind) {
    case 'sign-in':
      return (
        <Modal title="Sign in" subtitle="Your boards and settings, on any device." onClose={onClose}>
          {google}
          <form className="gb-form" onSubmit={signIn} noValidate>
            {step.note && <p className="gb-form-info" role="status">{step.note}</p>}
            {emailField()}
            <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
            {feedback}
            {submit('Sign in', 'Signing in…')}
            <p className="gb-form-alt">
              <button type="button" className="gb-link-btn" onClick={() => go({ kind: 'forgot' })}>Forgot your password?</button>
            </p>
          </form>
          <Switch question="No account yet?" label="Create an account" onClick={() => go({ kind: refusedHere() ? 'too-young' : 'create' })} />
        </Modal>
      )

    case 'create':
      return (
        <Modal title="Create an account" subtitle="Keep your boards list and settings on every device." onClose={onClose}>
          {google}
          <form className="gb-form" onSubmit={create} noValidate>
            {emailField(!account.offersGoogle)}
            <PasswordField
              label="Password" value={password} onChange={setPassword} autoComplete="new-password"
              hint={`At least ${MIN_PASSWORD} characters. A few words together are easy to remember and hard to guess.`}
            />
            {birth}
            {feedback}
            {submit('Create account', 'Creating your account…')}
            {fine}
          </form>
          <Switch question="Already have one?" label="Sign in" onClick={() => go({ kind: 'sign-in' })} />
        </Modal>
      )

    case 'google':
      return (
        <Modal title="Signing in" onClose={() => { closed.current = true; onClose() }}>
          <div className="gb-form">
            <p className="gb-form-info" role="status">Signing you in with Google…</p>
          </div>
        </Modal>
      )

    case 'birth':
      return (
        <Modal title="One more thing" subtitle={`You’re making an account with Google, as ${step.email}.`} onClose={cancelBirth}>
          <form className="gb-form" onSubmit={confirmBirth} noValidate>
            {birth}
            {feedback}
            {submit('Continue', 'Making your account…')}
            {fine}
          </form>
        </Modal>
      )

    case 'too-young':
      return (
        <Modal title="Create an account" onClose={onClose}>
          <div className="gb-form">
            <p>Sorry, you can’t make a GrooveBoard account.</p>
            <div className="gb-note">
              <Icon name="check" size={16} />
              <span>
                You don’t need one. Start a board and share its link to draw together, and the boards you open are
                listed on this device.
              </span>
            </div>
          </div>
          <div className="gb-modal-foot">
            <button className="gb-btn gb-btn-primary" onClick={onClose}>Got it</button>
          </div>
        </Modal>
      )

    case 'confirm':
      return (
        <Modal title="Check your email" onClose={onClose}>
          <form className="gb-form" onSubmit={confirm} noValidate>
            <p>
              We sent a 6-digit code to <b>{step.destination ?? email}</b>. Type it here to finish
              {password ? ' making your account' : ' confirming your account'}.
            </p>
            <CodeField value={code} onChange={setCode} />
            {feedback}
            {submit('Confirm', 'Confirming…')}
            <p className="gb-form-alt">
              No email? Check your spam folder, or{' '}
              <button type="button" className="gb-link-btn" onClick={() => void resend()} disabled={busy}>send a new code</button>.
            </p>
          </form>
        </Modal>
      )

    case 'forgot':
      return (
        <Modal title="Reset your password" onClose={onClose}>
          <form className="gb-form" onSubmit={forgot} noValidate>
            <p>Type your account’s email address, and we’ll send you a code to set a new password.</p>
            {emailField()}
            {feedback}
            {submit('Send me a code', 'Sending…')}
            {account.offersGoogle && (
              <p className="gb-form-fine">Made your account with Google? It has no password: use “Continue with Google” to sign in.</p>
            )}
          </form>
          <Switch question="Remembered it?" label="Sign in" onClick={() => go({ kind: 'sign-in' })} />
        </Modal>
      )

    case 'reset':
      return (
        <Modal title="Set a new password" onClose={onClose}>
          <form className="gb-form" onSubmit={reset} noValidate>
            <p>
              If <b>{email.trim()}</b> has an account, we sent a 6-digit code to it
              {step.destination ? ` (${step.destination})` : ''}. Type it here with a new password.
            </p>
            <CodeField value={code} onChange={setCode} />
            <PasswordField
              label="New password" value={password} onChange={setPassword} autoComplete="new-password" autoFocus={false}
              hint={`At least ${MIN_PASSWORD} characters.`}
            />
            {feedback}
            {submit('Set password and sign in', 'Signing in…')}
            <p className="gb-form-alt">
              No email? Check your spam folder, or{' '}
              <button type="button" className="gb-link-btn" onClick={() => void resendReset()} disabled={busy}>send a new code</button>.
            </p>
          </form>
        </Modal>
      )

    case 'account':
      return (
        <Modal title="Your account" onClose={onClose}>
          <div className="gb-form">
            <div className="gb-me gb-account-me">
              <span className="gb-avatar" style={{ background: me.color, width: 40, height: 40, fontSize: 14 }} aria-hidden="true">{initials(me.name)}</span>
              <div style={{ minWidth: 0 }}>
                <div className="gb-me-name">{me.name}</div>
                <div className="gb-account-email">{state.user?.email}</div>
              </div>
            </div>
            <p>
              Your boards list and settings are saved to your account, so they’re the same on every device you sign
              in on. Others on a board see only your made-up name.
            </p>
            {state.unsaved && (
              <p className="gb-form-info" role="status">Some changes aren’t saved to your account yet. They will be when you’re back online.</p>
            )}
            {feedback}
            <div className="gb-account-actions">
              <button className="gb-btn" onClick={() => void signOut()} disabled={busy}>{busy ? 'Signing out…' : 'Sign out'}</button>
              <button className="gb-link-btn gb-danger-link" onClick={() => go({ kind: 'delete' })}>Delete account</button>
            </div>
          </div>
          <div className="gb-modal-foot">
            <button className="gb-btn gb-btn-primary" onClick={onClose}>Done</button>
          </div>
        </Modal>
      )

    case 'delete':
      return (
        <Modal title="Delete your account?" onClose={onClose}>
          <div className="gb-form">
            <p>
              This deletes your account, its settings and its list of boards, and every board you made with
              it, including the ones in your trash. Nobody will be able to open them any more. It can’t
              be undone. Boards other people made stay theirs.
            </p>
            {feedback}
          </div>
          <div className="gb-modal-foot">
            <button className="gb-btn" onClick={() => go({ kind: 'account' })} disabled={busy}>Cancel</button>
            <button className="gb-btn gb-btn-danger" onClick={() => void remove()} disabled={busy}>
              {busy ? 'Deleting…' : 'Delete my account'}
            </button>
          </div>
        </Modal>
      )
  }
}

function BirthField({ month, year, onMonth, onYear }: { month: string; year: string; onMonth(v: string): void; onYear(v: string): void }) {
  const thisYear = new Date().getFullYear()
  return (
    <fieldset className="gb-field gb-birth">
      <legend>When were you born?</legend>
      <div className="gb-birth-row">
        <select aria-label="Month" value={month} onChange={e => onMonth(e.target.value)} required>
          <option value="">Month</option>
          {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
        </select>
        <select aria-label="Year" value={year} onChange={e => onYear(e.target.value)} required>
          <option value="">Year</option>
          {Array.from({ length: 100 }, (_, i) => thisYear - i).map(y => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
      <span className="gb-field-hint">We ask everyone. It isn’t saved.</span>
    </fieldset>
  )
}

/** Google's "G", in its colors, as Google's sign-in button guidelines ask. */
function GoogleMark() {
  return (
    <svg className="gb-google-mark" viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="gb-field">
      <span className="gb-field-label">{label}</span>
      {children}
      {hint && <span className="gb-field-hint">{hint}</span>}
    </label>
  )
}

interface PasswordFieldProps {
  label: string
  value: string
  onChange(v: string): void
  autoComplete: 'current-password' | 'new-password'
  hint?: string
  autoFocus?: boolean
}

function PasswordField({ label, value, onChange, autoComplete, hint, autoFocus = false }: PasswordFieldProps) {
  const [shown, setShown] = useState(false)
  return (
    <div className="gb-field">
      <label className="gb-field-label" htmlFor={`gb-${autoComplete}`}>{label}</label>
      <div className="gb-password">
        <input
          id={`gb-${autoComplete}`} type={shown ? 'text' : 'password'} name="password" autoComplete={autoComplete}
          autoCapitalize="none" spellCheck={false} value={value} onChange={e => onChange(e.target.value)} autoFocus={autoFocus} required
        />
        <button type="button" className="gb-password-show" onClick={() => setShown(!shown)} aria-pressed={shown}>
          {shown ? 'Hide' : 'Show'}
        </button>
      </div>
      {hint && <span className="gb-field-hint">{hint}</span>}
    </div>
  )
}

function CodeField({ value, onChange }: { value: string; onChange(v: string): void }) {
  return (
    <Field label="Code">
      <input
        className="gb-code" type="text" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
        pattern="[0-9]*" value={value} onChange={e => onChange(e.target.value.replace(/\D/g, ''))} autoFocus required
      />
    </Field>
  )
}

function Switch({ question, label, onClick }: { question: string; label: string; onClick(): void }) {
  return (
    <p className="gb-account-switch">
      {question}{' '}
      <button type="button" className="gb-link-btn" onClick={onClick}>{label}</button>
    </p>
  )
}
