// Your account, in this browser: who is signed in, their boards list and settings, and
// the changes not yet saved to the account. React reads it with useSyncExternalStore
// (useAccount.ts); the board list screens use `boards`, which is the account's list
// when signed in and this device's otherwise.
//
// Signed out, nothing changes from before accounts: boards are listed on this device.
// Signing in moves this device's list into the account (it is then the same list on
// every device), and the account's settings (made-up name and color, theme, toolbar
// side, switches) replace this device's; a new account takes this device's settings.
// Signing out leaves nothing of the account on the device.
//
// Changes are saved locally at once and sent shortly after, several as one request;
// offline they wait (in localStorage) and go when the connection is back. The list
// from the account is merged with them: for each board, the copy opened last wins.
//
// Boards started on this browser are claimed for the account with their creator keys
// (lib/creatorKeys.ts), as soon as it is signed in. The account can delete the boards it
// made: into its trash, back out, or for good. Those need the internet, and say so.
//
// "Continue with Google" leaves the page for Google and comes back to /signed-in
// (cognito.ts has the flow). An account that Google sign-in has only just made is asked
// the same age question as one made with an email, before anything is saved to it; too
// young, and it is deleted at once.

import {
  LIMITS, mergeBoards, samePrefs, type AccountData, type SavedBoard, type TrashedBoard, type UserPrefs,
} from '@grooveboard/shared'
import { API_URL, COGNITO_CLIENT_ID, COGNITO_DOMAIN, COGNITO_URL } from '../config'
import { creatorKeys, type CreatorKeys } from '../lib/creatorKeys'
import { clearRecentBoards, deviceBoards, type BoardList, type RecentBoard } from '../lib/prefs'
import { SIGNED_IN_PATH } from '../lib/route'
import { CognitoError, createCognito, friendlyMessage, pkce, readClaims, type Cognito, type Tokens } from './cognito'

const KEY = 'grooveboard:account'
/** In this tab (sessionStorage): a Google sign-in on its way, for when it comes back. */
const GOOGLE_KEY = 'grooveboard:google'
/** Board opens and renames close together go as one request. */
const FLUSH_DELAY_MS = 1500
/** A screen that shows the list asks the account again at most this often. */
const SYNC_EVERY_MS = 10_000
const RETRY_MS = [5_000, 15_000, 60_000, 300_000]

interface Saved {
  user: { id: string; email: string }
  tokens: Tokens
  /** The list as last known: the account's, with this device's unsent changes. */
  boards: SavedBoard[]
  /** The settings as last saved to (or read from) the account. */
  prefs: UserPrefs | null
  /** Not yet saved to the account. */
  pending: { boards: SavedBoard[]; forget: string[]; prefs: boolean }
  /** The list has come from the account at least once on this device. */
  loaded: boolean
  /** The boards this account made, out of the trash. */
  owned: string[]
  /** This account's trash, the latest deleted first. */
  trash: TrashedBoard[]
  /** Signed in with Google: signing out ends Cognito's sign-in session too. */
  via?: 'google'
}

/** Back from Google, at /signed-in. */
export type GoogleReturn =
  | { kind: 'signed-in' }
  /** An account Google sign-in made just now: ask its age, then confirmNewAccount or refuseNewAccount. */
  | { kind: 'new-account'; email: string }
  /** Gone to Google once more (the first sign-in linked to an existing account). */
  | { kind: 'again'; url: string }

interface GoogleStarted {
  state: string
  verifier: string
  tries: number
}

export interface AccountState {
  /** Who is signed in, or null. */
  user: { email: string } | null
  /** Signed in: the boards list has come from the account on this device. */
  loaded: boolean
  /** Signed in: some changes couldn't be saved to the account yet (offline, or it failed). */
  unsaved: boolean
}

/** A request to the accounts API that failed; status 0 for no answer (offline). */
export class ApiError extends Error {
  constructor(public status: number) {
    super(`accounts API: ${status || 'no answer'}`)
    this.name = 'ApiError'
  }
}

export interface AccountDeps {
  cognito: Cognito
  apiUrl: string
  fetch?: typeof fetch
  storage?: Storage
  device?: BoardList
  clearDevice?: () => void
  keys?: CreatorKeys
  now?: () => number
  /** This tab's storage, for a Google sign-in on its way (sessionStorage). */
  session?: Storage | null
  /** This site's address, where Google sign-in comes back to. */
  origin?: string
  /** Leaves the page (for Google, and for Cognito's sign-out). */
  navigate?: (url: string) => void
}

const SIGNED_OUT: AccountState = { user: null, loaded: false, unsaved: false }

export class Account {
  private cognito: Cognito
  private apiUrl: string
  private fetchFn: typeof fetch
  private storage: Storage | null
  private device: BoardList
  private clearDevice: () => void
  private keys: CreatorKeys
  private now: () => number
  private session: Storage | null
  private origin: string
  private navigate: (url: string) => void
  /** The tokens of an account Google sign-in just made, until its age question is answered. */
  private waiting: Tokens | null = null
  private returning: { query: string; result: Promise<GoogleReturn> } | null = null
  /** The list as screens see it, the same array until something in it changes. */
  private view: { from: [SavedBoard[], string[], TrashedBoard[]]; list: RecentBoard[] } | null = null

  private saved: Saved | null
  private state: AccountState = SIGNED_OUT
  private listeners = new Set<() => void>()
  private prefsListeners = new Set<(prefs: UserPrefs) => void>()
  private localPrefs: UserPrefs | null = null
  private failing = false
  private failures = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private queue: Promise<void> = Promise.resolve()
  private refreshing: Promise<string> | null = null
  private lastSync = -Infinity

  constructor(deps: AccountDeps) {
    this.cognito = deps.cognito
    this.apiUrl = deps.apiUrl.replace(/\/+$/, '')
    this.fetchFn = deps.fetch ?? ((...a) => fetch(...a))
    this.storage = deps.storage ?? (typeof localStorage === 'undefined' ? null : localStorage)
    this.device = deps.device ?? deviceBoards
    this.clearDevice = deps.clearDevice ?? clearRecentBoards
    this.keys = deps.keys ?? creatorKeys
    this.now = deps.now ?? Date.now
    this.session = deps.session !== undefined ? deps.session : typeof sessionStorage === 'undefined' ? null : sessionStorage
    this.origin = deps.origin ?? (typeof location === 'undefined' ? '' : location.origin)
    this.navigate = deps.navigate ?? (url => window.location.assign(url))
    this.saved = this.read()
    this.state = this.makeState()
  }

  // ─── for React ───────────────────────────────────────────────────────────────

  subscribe = (onChange: () => void) => {
    this.listeners.add(onChange)
    return () => {
      this.listeners.delete(onChange)
    }
  }

  getState = () => this.state

  /** Calls back with the account's settings when they should replace this device's. */
  onPrefs(cb: (prefs: UserPrefs) => void) {
    this.prefsListeners.add(cb)
    return () => {
      this.prefsListeners.delete(cb)
    }
  }

  /** Starts keeping in step: asks the account for its list, and saves waiting changes when
   * the browser is back online. Returns a function that stops it. */
  start(): () => void {
    const online = () => {
      this.failures = 0
      void this.sync({ force: true })
    }
    // Another tab signed in or out, or changed the list.
    const storage = (e: StorageEvent) => {
      if (e.key !== KEY && e.key !== null) return
      this.saved = this.read()
      this.emit()
    }
    window.addEventListener('online', online)
    window.addEventListener('storage', storage)
    void this.sync({ force: true })
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('storage', storage)
      clearTimeout(this.timer)
    }
  }

  // ─── the boards list ─────────────────────────────────────────────────────────

  readonly boards: BoardList = {
    list: () => (this.saved ? this.visible(this.saved) : this.device.list()),
    remember: board => (this.saved ? this.rememberBoard({ id: board.id, title: board.title, openedAt: board.openedAt }) : this.device.remember(board)),
    forget: id => (this.saved ? this.forgetBoard(id) : this.device.forget(id)),
    subscribe: onChange => {
      const a = this.subscribe(onChange)
      const b = this.device.subscribe(onChange)
      return () => {
        a()
        b()
      }
    },
    where: () => (this.saved ? 'account' : 'device'),
    trash: () => (this.saved ? this.saved.trash : this.device.trash()),
    deleteBoard: id => this.trashBoard(id),
    restoreBoard: id => this.restoreBoard(id),
    deleteForever: id => this.deleteForever(id),
    refresh: () => void this.sync({ force: true }),
  }

  /** The boards list without the boards in the trash, marking the ones this account made. */
  private visible(s: Saved): RecentBoard[] {
    const from: [SavedBoard[], string[], TrashedBoard[]] = [s.boards, s.owned, s.trash]
    if (this.view && this.view.from.every((x, i) => x === from[i])) return this.view.list
    const trashed = new Set(s.trash.map(t => t.id))
    const owned = new Set(s.owned)
    const list = s.boards.filter(b => !trashed.has(b.id)).map(b => (owned.has(b.id) ? { ...b, owned: true } : b))
    this.view = { from, list }
    return list
  }

  /** Starts a board on this browser: its creator key, so an account can claim it (now if
   * signed in, or whenever someone signs in here). Returns the key, for the board's hello. */
  startBoard(id: string): string {
    const key = this.keys.make(id)
    if (this.saved) this.schedule()
    return key
  }

  /** The creator key of a board started on this browser and not claimed yet. */
  creatorKey(id: string): string | undefined {
    return this.keys.get(id)
  }

  /** Moves a board this account made to its trash. Throws ApiError (0 when offline). */
  private async trashBoard(id: string) {
    const s = this.signedIn()
    await this.request('POST', `/me/boards/${encodeURIComponent(id)}/trash`)
    if (this.saved !== s) return
    const title = s.boards.find(b => b.id === id)?.title ?? ''
    s.owned = s.owned.filter(x => x !== id)
    s.trash = [{ id, title, trashedAt: this.now() }, ...s.trash.filter(t => t.id !== id)]
    this.write()
    this.emit()
  }

  private async restoreBoard(id: string) {
    const s = this.signedIn()
    await this.request('POST', `/me/boards/${encodeURIComponent(id)}/restore`)
    if (this.saved !== s) return
    const was = s.trash.find(t => t.id === id)
    s.trash = s.trash.filter(t => t.id !== id)
    s.owned = [...s.owned.filter(x => x !== id), id]
    if (!s.boards.some(b => b.id === id)) this.rememberBoard({ id, title: was?.title ?? '', openedAt: this.now() })
    this.write()
    this.emit()
  }

  private async deleteForever(id: string) {
    const s = this.signedIn()
    await this.request('DELETE', `/me/trash/${encodeURIComponent(id)}`)
    if (this.saved !== s) return
    s.trash = s.trash.filter(t => t.id !== id)
    s.owned = s.owned.filter(x => x !== id)
    this.forgetBoard(id) // off the list too, on every device
  }

  private signedIn(): Saved {
    if (!this.saved) throw new ApiError(401)
    return this.saved
  }

  private rememberBoard(board: SavedBoard) {
    const s = this.saved!
    s.boards = mergeBoards(s.boards, [board])
    s.pending.boards = mergeBoards(s.pending.boards, [board])
    s.pending.forget = s.pending.forget.filter(id => id !== board.id)
    this.changed()
  }

  private forgetBoard(id: string) {
    const s = this.saved!
    s.boards = s.boards.filter(b => b.id !== id)
    s.pending.boards = s.pending.boards.filter(b => b.id !== id)
    if (!s.pending.forget.includes(id)) s.pending.forget = [...s.pending.forget, id]
    this.changed()
  }

  // ─── settings ────────────────────────────────────────────────────────────────

  /** This device's settings, now and whenever they change. Saved to the account when signed in. */
  prefsChanged(prefs: UserPrefs) {
    this.localPrefs = prefs
    const s = this.saved
    if (!s || samePrefs(s.prefs, prefs)) return
    s.prefs = { ...prefs }
    s.pending.prefs = true
    this.changed()
  }

  // ─── signing up, in and out ──────────────────────────────────────────────────

  signUp(email: string, password: string) {
    return this.cognito.signUp(email, password)
  }

  async confirmSignUp(email: string, code: string) {
    try {
      await this.cognito.confirmSignUp(email, code)
    } catch (err) {
      // Confirmed already (a second tab, or a double tap): that's what was wanted.
      if (err instanceof CognitoError && err.code === 'NotAuthorizedException' && /CONFIRMED/.test(err.detail)) return
      throw err
    }
  }

  resendCode(email: string) {
    return this.cognito.resendCode(email)
  }

  forgotPassword(email: string) {
    return this.cognito.forgotPassword(email)
  }

  async resetPassword(email: string, code: string, password: string) {
    await this.cognito.resetPassword(email, code, password)
    await this.signIn(email, password)
  }

  /** Throws CognitoError; 'UserNotConfirmedException' means the email's code is still needed. */
  async signIn(email: string, password: string) {
    const tokens = await this.cognito.signIn(email, password)
    await this.begin(tokens, email.trim().toLowerCase())
  }

  /** Signed in: this device's boards move into the account. */
  /** Signs in with these tokens. `fresh`: a new account, whose first save carries this
   * device's settings (for one made by Google sign-in, that is what says it was asked its
   * age; see backFromGoogle). */
  private async begin(tokens: Tokens, email: string, via?: 'google', fresh = false) {
    if (this.saved) this.end()
    const claims = readClaims(tokens.idToken)
    const device = this.device.list()
    const prefs = fresh && this.localPrefs ? { ...this.localPrefs } : null
    this.saved = {
      user: { id: String(claims.sub ?? ''), email: String(claims.email ?? email) },
      tokens,
      boards: device,
      prefs,
      pending: { boards: device, forget: [], prefs: prefs !== null },
      loaded: false,
      owned: [],
      trash: [],
      ...(via ? { via } : {}),
    }
    this.failures = 0
    this.failing = false
    this.write()
    this.clearDevice()
    this.emit()
    await this.sync({ force: true })
  }

  // ─── Continue with Google ────────────────────────────────────────────────────

  /** This site offers "Continue with Google". */
  get offersGoogle(): boolean {
    return this.cognito.google !== null
  }

  /** Leaves the page for Google. Throws CognitoError. */
  async continueWithGoogle() {
    this.navigate(await this.googleSignInUrl())
  }

  /** Where "Continue with Google" goes. What the way back needs stays in this tab. */
  async googleSignInUrl(tries = 0): Promise<string> {
    const google = this.cognito.google
    if (!google) throw new CognitoError('google', friendlyMessage('google'))
    const { verifier, challenge } = await pkce()
    const started: GoogleStarted = { state: crypto.randomUUID(), verifier, tries }
    try {
      this.session?.setItem(GOOGLE_KEY, JSON.stringify(started))
    } catch {
      // Blocked storage: the way back will say it didn't work.
    }
    return google.authorizeUrl({ redirectUri: this.signedInUrl(), state: started.state, challenge })
  }

  /** Back from Google: `query` is /signed-in's. Throws CognitoError. The same query gives
   * the same answer (React may ask twice). */
  finishGoogle(query: string): Promise<GoogleReturn> {
    if (this.returning?.query !== query) this.returning = { query, result: this.backFromGoogle(query) }
    return this.returning.result
  }

  private async backFromGoogle(query: string): Promise<GoogleReturn> {
    const google = this.cognito.google
    const q = new URLSearchParams(query)
    let started: GoogleStarted | null
    try {
      started = JSON.parse(this.session?.getItem(GOOGLE_KEY) ?? 'null')
      this.session?.removeItem(GOOGLE_KEY)
    } catch {
      started = null
    }
    if (!google || !started || q.get('state') !== started.state) throw new CognitoError('google', friendlyMessage('google'))

    const error = q.get('error')
    if (error) {
      const why = q.get('error_description') ?? ''
      // A first Google sign-in with the email of an existing account: Cognito linked the
      // two and refused this once (backend/src/signup/app.ts). The second try opens it.
      if (/LINKED/.test(why) && started.tries < 1) {
        const url = await this.googleSignInUrl(started.tries + 1)
        this.navigate(url)
        return { kind: 'again', url }
      }
      if (error === 'access_denied') throw new CognitoError('google-cancelled', friendlyMessage('google-cancelled'), why)
      throw new CognitoError('google', friendlyMessage('google'), why || error)
    }

    const tokens = await google.exchange({ code: q.get('code') ?? '', verifier: started.verifier, redirectUri: this.signedInUrl() })
    const claims = readClaims(tokens.idToken)
    const email = String(claims.email ?? '')
    // An account this Google sign-in made (Cognito names those "google_..."; one linked
    // to an email account has that account's name) that has nothing in it yet: its age
    // question comes first. One made with an email and password was asked before. Saying
    // yes saves this device's settings to it at once, so it isn't asked again.
    if (/^google_/i.test(String(claims['cognito:username'] ?? '')) && (await this.isEmpty(tokens.accessToken))) {
      this.waiting = tokens
      return { kind: 'new-account', email }
    }
    await this.begin(tokens, email, 'google')
    return { kind: 'signed-in' }
  }

  /** The account made by Google sign-in is for someone 13 or older: sign in to it. */
  async confirmNewAccount() {
    const tokens = this.waiting
    this.waiting = null
    if (tokens) await this.begin(tokens, String(readClaims(tokens.idToken).email ?? ''), 'google', true)
  }

  /** Too young: deletes the account Google sign-in just made (if it can; if not, it is
   * empty, and asked about again at its next sign-in). */
  async refuseNewAccount() {
    const tokens = this.waiting
    this.waiting = null
    if (!tokens) return
    await this.fetchFn(`${this.apiUrl}/me`, { method: 'DELETE', headers: { authorization: `Bearer ${tokens.accessToken}` } }).catch(() => {})
    this.cognito.revoke(tokens.refreshToken).catch(() => {})
  }

  /** Closed without answering: nothing is kept here, and it is asked again next time. */
  dropNewAccount() {
    const tokens = this.waiting
    this.waiting = null
    if (tokens) this.cognito.revoke(tokens.refreshToken).catch(() => {})
  }

  private signedInUrl() {
    return `${this.origin}${SIGNED_IN_PATH}`
  }

  private async isEmpty(accessToken: string): Promise<boolean> {
    let res: Response
    try {
      res = await this.fetchFn(`${this.apiUrl}/me`, { headers: { authorization: `Bearer ${accessToken}` } })
    } catch {
      throw new CognitoError('network', friendlyMessage('network'))
    }
    if (!res.ok) throw new CognitoError('google', friendlyMessage('google'), `accounts API ${res.status}`)
    const d = (await res.json()) as Partial<AccountData>
    return !d.prefs && !d.boards?.length && !d.owned?.length && !d.trash?.length
  }

  /** Saves what's waiting (for a moment, if it can), then forgets the account on this
   * device. Signed in with Google, it also ends Cognito's session, by leaving the page
   * for a moment (so the next person on this computer isn't signed straight back in). */
  async signOut() {
    const s = this.saved
    if (!s) return
    await Promise.race([this.flush(), new Promise(r => setTimeout(r, 3000))])
    if (this.saved !== s) return
    this.end()
    const revoked = this.cognito.revoke(s.tokens.refreshToken).catch(() => {})
    const google = this.cognito.google
    if (s.via === 'google' && google) {
      await Promise.race([revoked, new Promise(r => setTimeout(r, 2000))])
      this.navigate(google.logoutUrl(`${this.origin}/`))
    }
  }

  /** Deletes the account, all it keeps, and every board it made. Throws ApiError. */
  async deleteAccount() {
    if (!this.saved) return
    await this.request('DELETE', '/me')
    this.end()
  }

  // ─── keeping in step with the account ────────────────────────────────────────

  /** Sends what's waiting, then reads the account's list and settings. */
  async sync({ force = false } = {}) {
    const s = this.saved
    if (!s) return
    if (!force && this.now() - this.lastSync < SYNC_EVERY_MS) return
    this.lastSync = this.now()
    await this.flush()
    if (this.saved !== s) return
    let data: AccountData
    try {
      data = (await this.request('GET', '/me')) as AccountData
    } catch (err) {
      this.failed(err)
      return
    }
    if (this.saved !== s) return
    const p = s.pending
    s.boards = mergeBoards(data.boards, p.boards).filter(b => !p.forget.includes(b.id))
    s.owned = Array.isArray(data.owned) ? data.owned : []
    s.trash = Array.isArray(data.trash) ? data.trash : []
    if (!p.prefs) {
      if (data.prefs) {
        if (!samePrefs(data.prefs, s.prefs)) {
          s.prefs = data.prefs
          this.prefsListeners.forEach(cb => cb(data.prefs!))
        }
      } else if (this.localPrefs) {
        // A new account: this device's settings become the account's.
        s.prefs = { ...this.localPrefs }
        p.prefs = true
        this.schedule()
      }
    }
    s.loaded = true
    this.succeeded()
    this.write()
    this.emit()
  }

  /** Sends the changes waiting, one request at a time. Never throws. */
  flush(): Promise<void> {
    const run = this.queue.then(() => this.flushOnce())
    this.queue = run.catch(() => {})
    return run
  }

  private async flushOnce() {
    clearTimeout(this.timer)
    const s = this.saved
    if (!s || !(hasPending(s) || this.keys.waiting().length)) return
    const p = s.pending
    try {
      await this.claim(s)
      if (this.saved !== s) return
      while (p.boards.length) {
        const batch = p.boards.slice(0, LIMITS.maxBoardsPerRequest)
        await this.send('POST', '/me/boards', { boards: batch })
        if (this.saved !== s) return
        // Keep any that changed while this was on its way.
        p.boards = p.boards.filter(b => !batch.some(x => x.id === b.id && x.openedAt >= b.openedAt))
        this.write()
      }
      for (const id of [...p.forget]) {
        await this.send('DELETE', `/me/boards/${encodeURIComponent(id)}`)
        if (this.saved !== s) return
        p.forget = p.forget.filter(x => x !== id)
        this.write()
      }
      if (p.prefs && s.prefs) {
        const sent = s.prefs
        await this.send('PUT', '/me/prefs', { prefs: sent })
        if (this.saved !== s) return
        if (s.prefs === sent) p.prefs = false
        this.write()
      }
      this.succeeded()
    } catch (err) {
      this.failed(err)
    }
    this.emit()
  }

  /** Claims the boards started on this browser. Claimed or refused, a key is done with. */
  private async claim(s: Saved) {
    for (let claims = this.keys.waiting(); claims.length; claims = this.keys.waiting()) {
      const batch = claims.slice(0, LIMITS.maxBoardsPerRequest)
      let owned: string[] = []
      try {
        owned = ((await this.request('POST', '/me/claims', { claims: batch })) as { owned?: string[] }).owned ?? []
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 400)) throw err
      }
      if (this.saved !== s) return
      this.keys.drop(batch.map(c => c.board))
      s.owned = [...s.owned.filter(id => !owned.includes(id)), ...owned]
      this.write()
      this.emit()
    }
  }

  /** A request whose body the API refused (400) is dropped: sending it again won't help. */
  private async send(method: string, path: string, body?: unknown) {
    try {
      await this.request(method, path, body)
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) return
      throw err
    }
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    const go = async (token: string) => {
      try {
        return await this.fetchFn(`${this.apiUrl}${path}`, {
          method,
          headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
      } catch {
        throw new ApiError(0)
      }
    }
    let res = await go(await this.token())
    if (res.status === 401) res = await go(await this.token(true))
    if (!res.ok) throw new ApiError(res.status)
    return res.status === 204 ? undefined : res.json()
  }

  /** A working access token, refreshed when it is about to stop working. Cognito
   * refusing the refresh token (it expired, or the account was deleted) signs out. */
  private token(force = false): Promise<string> {
    const s = this.saved
    if (!s) return Promise.reject(new ApiError(401))
    if (!force && s.tokens.expiresAt - 60_000 > this.now()) return Promise.resolve(s.tokens.accessToken)
    this.refreshing ??= this.cognito.refresh(s.tokens.refreshToken)
      .then(tokens => {
        if (this.saved === s) {
          s.tokens = tokens
          this.write()
        }
        return tokens.accessToken
      })
      .catch(err => {
        if (err instanceof CognitoError && err.code === 'NotAuthorizedException' && this.saved === s) this.end()
        throw err instanceof CognitoError && err.code === 'NotAuthorizedException' ? new ApiError(401) : new ApiError(0)
      })
      .finally(() => {
        this.refreshing = null
      })
    return this.refreshing
  }

  private succeeded() {
    this.failing = false
    this.failures = 0
  }

  private failed(_err: unknown) {
    if (!this.saved) return // signed out on the way
    this.failing = true
    const delay = RETRY_MS[Math.min(this.failures, RETRY_MS.length - 1)]
    this.failures++
    this.schedule(delay)
    this.emit()
  }

  private schedule(delay = FLUSH_DELAY_MS) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), delay)
  }

  /** Something changed locally: keep it, show it, send it soon. */
  private changed() {
    this.write()
    this.emit()
    if (!this.failing) this.schedule()
  }

  private end() {
    clearTimeout(this.timer)
    this.saved = null
    this.failing = false
    this.failures = 0
    try {
      this.storage?.removeItem(KEY)
    } catch {
      // blocked storage: nothing was kept
    }
    this.emit()
  }

  // ─── kept in localStorage ────────────────────────────────────────────────────

  private read(): Saved | null {
    try {
      const raw = JSON.parse(this.storage?.getItem(KEY) ?? 'null') as Saved | null
      if (!raw?.user?.id || typeof raw.tokens?.refreshToken !== 'string' || !Array.isArray(raw.boards)) return null
      return {
        ...raw,
        owned: Array.isArray(raw.owned) ? raw.owned : [],
        trash: Array.isArray(raw.trash) ? raw.trash : [],
        pending: {
          boards: Array.isArray(raw.pending?.boards) ? raw.pending.boards : [],
          forget: Array.isArray(raw.pending?.forget) ? raw.pending.forget : [],
          prefs: raw.pending?.prefs === true,
        },
      }
    } catch {
      return null
    }
  }

  private write() {
    if (!this.saved) return
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.saved))
    } catch {
      // Storage full or blocked: the account still works in this tab.
    }
  }

  private makeState(): AccountState {
    const s = this.saved
    if (!s) return SIGNED_OUT
    return { user: { email: s.user.email }, loaded: s.loaded, unsaved: this.failing && hasPending(s) }
  }

  private emit() {
    const next = this.makeState()
    const prev = this.state
    if (next.user?.email !== prev.user?.email || next.loaded !== prev.loaded || next.unsaved !== prev.unsaved) this.state = next
    this.listeners.forEach(l => l())
  }
}

const hasPending = (s: Saved) => s.pending.boards.length > 0 || s.pending.forget.length > 0 || s.pending.prefs

let shared: Account | undefined

/** The app's account, talking to the services in config.ts. */
export function appAccount(): Account {
  shared ??= new Account({ cognito: createCognito({ url: COGNITO_URL, clientId: COGNITO_CLIENT_ID, domain: COGNITO_DOMAIN }), apiUrl: API_URL })
  return shared
}
