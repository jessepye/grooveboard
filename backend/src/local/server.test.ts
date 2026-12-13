import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import type { ServerMessage } from '@grooveboard/shared'
import { startLocalServer, type LocalServer } from './server'

const BOARD = '6f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d'

/** A test client that keeps every message it receives and can wait for one. */
function client(url: string, headers: Record<string, string> = { Origin: 'http://localhost:5173' }) {
  const ws = new WebSocket(url, { headers })
  const inbox: ServerMessage[] = []
  const waiters: (() => void)[] = []
  ws.on('message', data => {
    inbox.push(JSON.parse(String(data)))
    waiters.splice(0).forEach(w => w())
  })
  const until = async (pred: (m: ServerMessage[]) => boolean) => {
    while (!pred(inbox)) await new Promise<void>((resolve, reject) => {
      waiters.push(resolve)
      setTimeout(() => reject(new Error(`timed out; got ${JSON.stringify(inbox)}`)), 2000)
    })
  }
  const opened = new Promise<void>((resolve, reject) => {
    ws.on('open', () => resolve())
    ws.on('error', reject)
    ws.on('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)))
  })
  return { ws, inbox, until, opened, send: (m: object) => ws.send(JSON.stringify(m)) }
}

describe('local realtime server', () => {
  let server: LocalServer
  afterEach(async () => server?.close())

  it('lets two browsers on the same board see each other’s strokes', async () => {
    server = await startLocalServer({ port: 0 })
    const url = `ws://127.0.0.1:${server.port}/?board=${BOARD}`

    const a = client(url)
    await a.opened
    a.send({ type: 'hello', name: 'Happy Panda', color: '#F25B3A' })
    await a.until(m => m.some(x => x.type === 'state'))

    const b = client(url)
    await b.opened
    b.send({ type: 'hello', name: 'Brave Otter', color: '#4FB3E8' })
    await b.until(m => m.some(x => x.type === 'state'))
    expect(b.inbox[0]).toMatchObject({ type: 'welcome', peers: [{ name: 'Happy Panda' }] })

    const stroke = { kind: 'stroke', id: 'abcdef123456', t: Date.now(), u: Date.now(), tool: 'pen', color: '#2A2118', size: 4, pts: [1, 2, 3, 4] }
    a.send({ type: 'add', page: 0, items: [stroke] })
    await b.until(m => m.some(x => x.type === 'add'))
    expect(b.inbox.at(-1)).toEqual({ type: 'add', page: 0, items: [stroke] })

    // A third browser joining later gets it in the board it loads.
    const c = client(url)
    await c.opened
    c.send({ type: 'hello', name: 'Calm Owl', color: '#5DD0A8' })
    await c.until(m => m.some(x => x.type === 'state'))
    expect(c.inbox.find(x => x.type === 'state')).toEqual({ type: 'state', items: [{ page: 0, item: stroke }], done: true })

    b.ws.close()
    await a.until(m => m.some(x => x.type === 'leave'))
    a.ws.close()
    c.ws.close()
  })

  it('refuses the handshake the way API Gateway would', async () => {
    server = await startLocalServer({ port: 0 })
    await expect(client(`ws://127.0.0.1:${server.port}/?board=nope`).opened).rejects.toThrow('HTTP 400')
  })
})

describe('local accounts (the stand-in for Cognito and the accounts API)', () => {
  let server: LocalServer
  afterEach(async () => server?.close())

  const cognito = (base: string) => async (target: string, body: object) => {
    const res = await fetch(`${base}/cognito/`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AWSCognitoIdentityProviderService.${target}` },
      body: JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() as Record<string, unknown> }
  }

  it('signs up, confirms with the code it "sent", signs in, and keeps the account’s boards', async () => {
    server = await startLocalServer({ port: 0 })
    const base = `http://127.0.0.1:${server.port}`
    const call = cognito(base)
    const email = 'kid@example.com'

    expect((await call('SignUp', { ClientId: 'local', Username: email, Password: 'short' })).body.__type).toBe('InvalidPasswordException')
    expect((await call('SignUp', { ClientId: 'local', Username: email, Password: 'long enough' })).status).toBe(200)
    expect((await call('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: 'long enough' } })).body.__type)
      .toBe('UserNotConfirmedException')
    expect((await call('ConfirmSignUp', { Username: email, ConfirmationCode: '000000x' })).body.__type).toBe('CodeMismatchException')
    expect((await call('ConfirmSignUp', { Username: email, ConfirmationCode: server.cognito.sent.get(email) })).status).toBe(200)
    expect((await call('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: 'wrong one' } })).body.__type)
      .toBe('NotAuthorizedException')

    const signIn = await call('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: 'Kid@Example.com', PASSWORD: 'long enough' } })
    const tokens = signIn.body.AuthenticationResult as { AccessToken: string; RefreshToken: string }
    const auth = { authorization: `Bearer ${tokens.AccessToken}`, 'content-type': 'application/json' }

    expect((await fetch(`${base}/api/me`)).status).toBe(401)
    const board = { id: BOARD, title: 'Maths', openedAt: Date.now() }
    expect((await fetch(`${base}/api/me/boards`, { method: 'POST', headers: auth, body: JSON.stringify({ boards: [board] }) })).status).toBe(204)
    const me = await fetch(`${base}/api/me`, { headers: auth })
    expect(me.headers.get('cache-control')).toBe('no-store')
    expect(await me.json()).toEqual({ prefs: null, boards: [board], owned: [], trash: [] })

    const refreshed = await call('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: tokens.RefreshToken } })
    expect(refreshed.body.AuthenticationResult).toMatchObject({ AccessToken: expect.any(String) })

    // Deleting the account ends its refresh token and its data.
    expect((await fetch(`${base}/api/me`, { method: 'DELETE', headers: auth })).status).toBe(204)
    expect((await call('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: tokens.RefreshToken } })).body.__type)
      .toBe('NotAuthorizedException')
    expect((await call('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: 'long enough' } })).body.__type)
      .toBe('NotAuthorizedException')
  })

  describe('Continue with Google (a pretend Google)', () => {
    const claims = (t: string) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'))
    const verifier = 'v'.repeat(43)
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const back = 'http://localhost:5173/signed-in'

    /** Goes to "Google" as the browser would; returns where it is sent back to, and any cookie. */
    async function google(base: string, email: string, cookie = '') {
      const q = new URLSearchParams({
        response_type: 'code', client_id: 'local', redirect_uri: back, identity_provider: 'Google',
        scope: 'openid email', state: 's1', code_challenge: challenge, code_challenge_method: 'S256',
      })
      let res = await fetch(`${base}/cognito/oauth2/authorize?${q}`, { redirect: 'manual', headers: { cookie } })
      if (res.status === 200) {
        expect(await res.text()).toContain('Pretend Google')
        q.set('email', email)
        res = await fetch(`${base}/cognito/pretend-google?${q}`, { redirect: 'manual' })
      }
      expect(res.status).toBe(302)
      return { to: new URL(res.headers.get('location')!), cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] }
    }

    async function trade(base: string, code: string, v = verifier) {
      const res = await fetch(`${base}/cognito/oauth2/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'local', code, redirect_uri: back, code_verifier: v }),
      })
      return { status: res.status, body: await res.json() as Record<string, string> }
    }

    it('makes an account for a new Google sign-in, and its tokens work like any others', async () => {
      server = await startLocalServer({ port: 0 })
      const base = `http://127.0.0.1:${server.port}`
      const { to } = await google(base, 'New@Gmail.com')
      expect(to.origin + to.pathname).toBe(back)
      expect(to.searchParams.get('state')).toBe('s1')
      expect((await trade(base, to.searchParams.get('code')!, 'w'.repeat(43))).body.error).toBe('invalid_grant') // wrong verifier
      const again = await google(base, 'new@gmail.com')
      const { status, body } = await trade(base, again.to.searchParams.get('code')!)
      expect(status).toBe(200)
      const id = claims(body.id_token)
      expect(id.email).toBe('new@gmail.com')
      expect(id['cognito:username']).toMatch(/^google_\d+$/)
      expect(id.identities[0]).toMatchObject({ providerName: 'Google', dateCreated: expect.any(String) })
      expect((await trade(base, again.to.searchParams.get('code')!)).body.error).toBe('invalid_grant') // a code works once

      const auth = { authorization: `Bearer ${body.access_token}` }
      expect((await fetch(`${base}/api/me`, { headers: auth })).status).toBe(200)
      const refreshed = await cognito(base)('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: body.refresh_token } })
      const idAgain = claims((refreshed.body.AuthenticationResult as { IdToken: string }).IdToken)
      expect(idAgain['cognito:username']).toBe(id['cognito:username'])

      // An email account can't be made for an address that signs in with Google.
      const signUp = await cognito(base)('SignUp', { ClientId: 'local', Username: 'new@gmail.com', Password: 'long enough' })
      expect(signUp.body).toMatchObject({ __type: 'UserLambdaValidationException', message: 'PreSignUp failed with error GOOGLE_ACCOUNT.' })

      // Deleting it deletes the Google account's account too.
      expect((await fetch(`${base}/api/me`, { method: 'DELETE', headers: auth })).status).toBe(204)
      const after = await trade(base, (await google(base, 'new@gmail.com')).to.searchParams.get('code')!)
      expect(claims(after.body.id_token).sub).not.toBe(id.sub)
    })

    it('links a first Google sign-in to the email account with that address: LINKED, then signed in', async () => {
      server = await startLocalServer({ port: 0 })
      const base = `http://127.0.0.1:${server.port}`
      const call = cognito(base)
      const email = 'teacher@school.org'
      await call('SignUp', { ClientId: 'local', Username: email, Password: 'long enough' })
      await call('ConfirmSignUp', { Username: email, ConfirmationCode: server.cognito.sent.get(email) })
      const signIn = await call('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: 'long enough' } })
      const sub = claims((signIn.body.AuthenticationResult as { IdToken: string }).IdToken).sub

      const first = await google(base, email)
      expect(first.to.searchParams.get('error_description')).toMatch(/LINKED/)
      expect(first.to.searchParams.get('code')).toBeNull()
      // The second try goes straight through, as Google would, and opens the same account.
      const second = await google(base, email, first.cookie)
      const id = claims((await trade(base, second.to.searchParams.get('code')!)).body.id_token)
      expect(id.sub).toBe(sub)
      expect(id['cognito:username']).toBe(sub)
      expect(id.identities[0].providerName).toBe('Google')
    })

    it('signs out by sending the browser back', async () => {
      server = await startLocalServer({ port: 0 })
      const res = await fetch(`http://127.0.0.1:${server.port}/cognito/logout?client_id=local&logout_uri=${encodeURIComponent('http://localhost:5173/')}`, { redirect: 'manual' })
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe('http://localhost:5173/')
    })
  })

  it('sends everyone on a board away when its owner deletes it, and keeps them out', async () => {
    server = await startLocalServer({ port: 0 })
    const base = `http://127.0.0.1:${server.port}`
    const call = cognito(base)
    const email = 'maker@example.com'
    await call('SignUp', { Username: email, Password: 'long enough' })
    await call('ConfirmSignUp', { Username: email, ConfirmationCode: server.cognito.sent.get(email) })
    const signIn = await call('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: 'long enough' } })
    const auth = { authorization: `Bearer ${(signIn.body.AuthenticationResult as { AccessToken: string }).AccessToken}`, 'content-type': 'application/json' }
    const url = `ws://127.0.0.1:${server.port}/?board=${BOARD}`
    const key = 'K'.repeat(43)

    const maker = client(url)
    await maker.opened
    maker.send({ type: 'hello', name: 'Happy Panda', color: '#F25B3A', key })
    await maker.until(m => m.some(x => x.type === 'state'))
    const guest = client(url)
    await guest.opened
    guest.send({ type: 'hello', name: 'Brave Otter', color: '#4FB3E8' })
    await guest.until(m => m.some(x => x.type === 'state'))

    const claim = await fetch(`${base}/api/me/claims`, { method: 'POST', headers: auth, body: JSON.stringify({ claims: [{ board: BOARD, key }] }) })
    expect(await claim.json()).toEqual({ owned: [BOARD] })
    expect((await fetch(`${base}/api/me/boards/${BOARD}/trash`, { method: 'POST', headers: auth })).status).toBe(204)
    const closed = new Promise<void>(resolve => guest.ws.on('close', () => resolve()))
    await guest.until(m => m.some(x => x.type === 'error' && x.code === 'board-deleted'))
    await closed

    const late = client(url)
    await late.opened
    late.send({ type: 'hello', name: 'Calm Owl', color: '#5DD0A8' })
    await late.until(m => m.some(x => x.type === 'error'))
    expect(late.inbox).toEqual([{ type: 'error', code: 'board-deleted', message: 'This board was deleted.' }])
  })

  it('resets a forgotten password with a code', async () => {
    server = await startLocalServer({ port: 0 })
    const call = cognito(`http://127.0.0.1:${server.port}`)
    const email = 'teacher@example.com'
    await call('SignUp', { Username: email, Password: 'first password' })
    await call('ConfirmSignUp', { Username: email, ConfirmationCode: server.cognito.sent.get(email) })
    expect((await call('ForgotPassword', { Username: 'nobody@example.com' })).status).toBe(200) // says nothing about who has an account
    await call('ForgotPassword', { Username: email })
    expect((await call('ConfirmForgotPassword', { Username: email, ConfirmationCode: server.cognito.sent.get(email), Password: 'second password' })).status).toBe(200)
    expect((await call('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: 'second password' } })).status).toBe(200)
  })

  it('answers the browser’s CORS check', async () => {
    server = await startLocalServer({ port: 0 })
    const res = await fetch(`http://127.0.0.1:${server.port}/api/me`, { method: 'OPTIONS', headers: { origin: 'http://localhost:5173' } })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    expect(res.headers.get('access-control-allow-headers')).toContain('authorization')
  })
})
