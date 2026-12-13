import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { defaultBoardTitle, type UserPrefs } from '@grooveboard/shared'
import { Landing } from './Landing'
import { oldEnough } from '../account/age'
import { LandingArt } from './LandingArt'
import { BoardsDrawer } from './BoardsDrawer'
import type { RecentBoard } from '../lib/prefs'
import { fakeServices, memoryBoards, testAccount, type FakeServices } from '../test/fakeServices'

const DAY = 24 * 60 * 60 * 1000
const id = (n: number) => `6f1c2a4e-8b3d-4c5e-9f70-${String(n).padStart(12, '0')}`
const ME = { name: 'Happy Panda', color: '#F25B3A' }
const PREFS: UserPrefs = { ...ME, theme: 'sunny', toolbarSide: 'auto', showCursors: true, snapShapes: false }

function setup(boards: RecentBoard[] = [], services: FakeServices = fakeServices()) {
  const list = memoryBoards(boards)
  const { account, keys } = testAccount(services, list)
  const onOpenBoard = vi.fn()
  const onNewBoard = vi.fn()
  render(<Landing account={account} me={ME} onOpenBoard={onOpenBoard} onNewBoard={onNewBoard} />)
  return { list, account, keys, services, onOpenBoard, onNewBoard }
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Landing, new here', () => {
  it('says what GrooveBoard is and starts a board in one press', async () => {
    const { onNewBoard } = setup()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A simple whiteboard to draw on together')
    const start = screen.getByRole('link', { name: 'Start a new board' })
    expect(start).toHaveAttribute('href', '/new')
    await userEvent.click(start)
    expect(onNewBoard).toHaveBeenCalledOnce()
    expect(document.title).toBe('GrooveBoard: a free, simple online whiteboard')
  })

  it('explains how it works, and not a list of boards', () => {
    setup()
    expect(screen.getByRole('heading', { name: 'How it works' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Your boards' })).toBeNull()
    expect(screen.getByText(/deleted 30 days after anyone last opens or changes them/)).toBeInTheDocument()
  })

  it('leaves Ctrl-click to the browser, to start a board in a new tab', () => {
    const { onNewBoard } = setup()
    // jsdom can't open tabs: stop its navigation once the page has let the click through.
    let followed = false
    const follow = (e: Event) => {
      followed = !e.defaultPrevented
      e.preventDefault()
    }
    window.addEventListener('click', follow)
    fireEvent.click(screen.getByRole('link', { name: 'Start a new board' }), { ctrlKey: true })
    window.removeEventListener('click', follow)
    expect(followed).toBe(true)
    expect(onNewBoard).not.toHaveBeenCalled()
  })
})

describe('Landing, coming back', () => {
  const now = Date.now()
  const recent: RecentBoard[] = [
    { id: id(1), title: 'Volcano project', openedAt: now - 60_000 },
    { id: id(2), title: '', openedAt: now - 2 * DAY },
  ]

  it('welcomes you back as an anonymous user, with the start button still first', () => {
    const { onNewBoard } = setup(recent)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Welcome back, anonymous user.')
    fireEvent.click(screen.getByRole('link', { name: 'Start a new board' }))
    expect(onNewBoard).toHaveBeenCalledOnce()
    expect(screen.queryByRole('heading', { name: 'How it works' })).toBeNull()
  })

  it('lists your boards, untitled ones by their made-up names, and opens them', async () => {
    const { onOpenBoard } = setup(recent)
    const list = within(screen.getByRole('list'))
    const volcano = list.getByRole('link', { name: /Volcano project/ })
    expect(volcano).toHaveAttribute('href', `/b/${id(1)}`)
    expect(volcano).toHaveTextContent('Opened 1 min ago')
    expect(list.getByRole('link', { name: new RegExp(defaultBoardTitle(id(2))) })).toHaveTextContent('Opened 2 days ago')
    await userEvent.click(volcano)
    expect(onOpenBoard).toHaveBeenCalledWith(id(1))
  })

  it('takes a board off the list; with none left it is the new-here page', async () => {
    const { list } = setup(recent)
    await userEvent.click(screen.getByRole('button', { name: 'Remove Volcano project from this list' }))
    expect(list.boards.map(b => b.id)).toEqual([id(2)])
    expect(screen.queryByRole('link', { name: /Volcano project/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^Remove .* from this list$/ }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A simple whiteboard')
  })

  it('warns that a board not opened here for 30 days may be gone', () => {
    setup([{ id: id(3), title: 'Old one', openedAt: now - 31 * DAY }])
    expect(screen.getByRole('link', { name: /Old one/ })).toHaveTextContent(/may have been deleted/)
  })

  it('shows the first 12 boards, with a search box once the list is long', async () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ id: id(i + 10), title: `Board ${i + 1}`, openedAt: now - i * 1000 }))
    setup(many)
    expect(screen.getAllByRole('listitem')).toHaveLength(12)
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search your boards' }), 'board 1')
    // Board 1, and Board 10 to 15.
    expect(screen.getAllByRole('listitem')).toHaveLength(7)
    await userEvent.clear(screen.getByRole('searchbox'))
    await userEvent.click(screen.getByRole('button', { name: 'Show all 15 boards' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(15)
  })

  it('has no search box for a short list', () => {
    setup(recent)
    expect(screen.queryByRole('searchbox')).toBeNull()
  })
})

describe('Landing, accounts', () => {
  const EMAIL = 'kid@example.com'
  const PASSWORD = 'purple elephants dance'
  const dialog = () => within(screen.getByRole('dialog'))
  const type = async (label: string | RegExp, text: string) => userEvent.type(dialog().getByLabelText(label), text)

  it('offers Sign in and Create account in the header, and switches between them', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByRole('dialog', { name: 'Sign in' })).toBeInTheDocument()
    expect(dialog().getByLabelText('Email')).toHaveAttribute('autocomplete', 'username')
    expect(dialog().getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password')
    await userEvent.click(dialog().getByRole('button', { name: 'Create an account' }))
    expect(screen.getByRole('dialog', { name: 'Create an account' })).toBeInTheDocument()
    await userEvent.click(dialog().getByRole('button', { name: 'Sign in' }))
    expect(screen.getByRole('dialog', { name: 'Sign in' })).toBeInTheDocument()
    await userEvent.click(dialog().getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('signs in, and then the header and the list are the account’s', async () => {
    const services = fakeServices()
    services.addUser(EMAIL, PASSWORD, { boards: [{ id: id(7), title: 'Planned on my laptop', openedAt: Date.now() }] })
    setup([], services)
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await type('Email', EMAIL)
    await type('Password', PASSWORD)
    await userEvent.click(dialog().getByRole('button', { name: 'Sign in' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Your account' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Welcome back, Happy Panda.')
    expect(await screen.findByRole('link', { name: /Planned on my laptop/ })).toBeInTheDocument()
    expect(screen.getByText('The boards you’ve opened, on every device you sign in on.')).toBeInTheDocument()
    expect(screen.queryByRole('complementary')).toBeNull() // no "keep your boards" note
  })

  it('says when the email and password don’t match', async () => {
    const services = fakeServices()
    services.addUser(EMAIL, PASSWORD)
    setup([], services)
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await type('Email', EMAIL)
    await type('Password', 'not my password')
    await userEvent.click(dialog().getByRole('button', { name: 'Sign in' }))
    expect(dialog().getByRole('alert')).toHaveTextContent('That email and password don’t match')
  })

  it('creates an account: email, password, birthday, then the code from the email', async () => {
    const { services, list } = setup([{ id: id(1), title: 'Made before signing up', openedAt: Date.now() }])
    await userEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: 'Create an account' }))
    await type('Email', EMAIL)
    await type('Password', 'short')
    await userEvent.selectOptions(dialog().getByLabelText('Month'), 'March')
    await userEvent.selectOptions(dialog().getByLabelText('Year'), '1990')
    await userEvent.click(dialog().getByRole('button', { name: 'Create account' }))
    expect(dialog().getByRole('alert')).toHaveTextContent('at least 8 characters')

    await userEvent.clear(dialog().getByLabelText('Password'))
    await type('Password', PASSWORD)
    await userEvent.click(dialog().getByRole('button', { name: 'Create account' }))
    expect(screen.getByRole('dialog', { name: 'Check your email' })).toHaveTextContent('k***@t***')

    await type('Code', '000000')
    await userEvent.click(dialog().getByRole('button', { name: 'Confirm' }))
    expect(dialog().getByRole('alert')).toHaveTextContent('That code isn’t right')
    await userEvent.clear(dialog().getByLabelText('Code'))
    await type('Code', services.codes.get(EMAIL)!)
    await userEvent.click(dialog().getByRole('button', { name: 'Confirm' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Your account' })).toBeInTheDocument()
    // The board opened before signing up is in the account now.
    expect(screen.getByRole('link', { name: /Made before signing up/ })).toBeInTheDocument()
    expect(list.boards).toEqual([])
    await waitFor(() => expect(services.kept(EMAIL)!.boards.map(b => b.title)).toEqual(['Made before signing up']))
  })

  it('doesn’t make an account for someone too young, and remembers that on this device', async () => {
    const { services } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(dialog().getByText('We ask everyone. It isn’t saved.')).toBeInTheDocument()
    await type('Email', EMAIL)
    await type('Password', PASSWORD)
    await userEvent.selectOptions(dialog().getByLabelText('Month'), 'January')
    await userEvent.selectOptions(dialog().getByLabelText('Year'), String(new Date().getFullYear() - 10))
    await userEvent.click(dialog().getByRole('button', { name: 'Create account' }))
    expect(dialog().getByText('Sorry, you can’t make a GrooveBoard account.')).toBeInTheDocument()
    expect(services.users.size).toBe(0)

    await userEvent.click(dialog().getByRole('button', { name: 'Got it' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(dialog().getByText('Sorry, you can’t make a GrooveBoard account.')).toBeInTheDocument()
  })

  it('asks for the code when an account made earlier was never confirmed', async () => {
    const { services } = setup()
    await services.fetch('https://cognito.test/', {
      method: 'POST', headers: { 'x-amz-target': 'AWSCognitoIdentityProviderService.SignUp' },
      body: JSON.stringify({ Username: EMAIL, Password: PASSWORD }),
    })
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await type('Email', EMAIL)
    await type('Password', PASSWORD)
    await userEvent.click(dialog().getByRole('button', { name: 'Sign in' }))
    expect(screen.getByRole('dialog', { name: 'Check your email' })).toHaveTextContent('We sent you a new code')
    await type('Code', services.codes.get(EMAIL)!)
    await userEvent.click(dialog().getByRole('button', { name: 'Confirm' }))
    expect(screen.getByRole('button', { name: 'Your account' })).toBeInTheDocument()
  })

  it('resets a forgotten password with a code, and signs in', async () => {
    const services = fakeServices()
    services.addUser(EMAIL, 'forgotten one')
    setup([], services)
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Forgot your password?' }))
    await type('Email', EMAIL)
    await userEvent.click(dialog().getByRole('button', { name: 'Send me a code' }))
    expect(screen.getByRole('dialog', { name: 'Set a new password' })).toBeInTheDocument()
    await type('Code', services.codes.get(EMAIL)!)
    await type('New password', PASSWORD)
    await userEvent.click(dialog().getByRole('button', { name: 'Set password and sign in' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Your account' })).toBeInTheDocument()
  })

  async function signedIn() {
    const services = fakeServices()
    services.addUser(EMAIL, PASSWORD)
    const t = setup([], services)
    await act(() => t.account.signIn(EMAIL, PASSWORD))
    return t
  }

  it('shows the account, and signs out', async () => {
    await signedIn()
    expect(screen.getByText(/No boards yet/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Your account' }))
    expect(screen.getByRole('dialog', { name: 'Your account' })).toHaveTextContent(EMAIL)
    await userEvent.click(dialog().getByRole('button', { name: 'Sign out' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A simple whiteboard')
  })

  it('deletes the account after asking', async () => {
    const { services } = await signedIn()
    await userEvent.click(screen.getByRole('button', { name: 'Your account' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Delete account' }))
    expect(screen.getByRole('dialog', { name: 'Delete your account?' })).toHaveTextContent('every board you made')
    await userEvent.click(dialog().getByRole('button', { name: 'Cancel' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Delete account' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Delete my account' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(services.users.size).toBe(0)
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('tells someone coming back, signed out, that their list is only on this device', async () => {
    setup([{ id: id(1), title: 'Volcano project', openedAt: Date.now() }])
    const note = screen.getByRole('complementary', { name: 'Keep your boards on every device' })
    expect(note).toHaveTextContent('only on this device')
    await userEvent.click(within(note).getByRole('button', { name: 'Create an account' }))
    expect(screen.getByRole('dialog', { name: 'Create an account' })).toBeInTheDocument()
  })

  it('has no such note for someone new', () => {
    setup()
    expect(screen.queryByRole('complementary')).toBeNull()
  })
})

describe('Landing, Continue with Google', () => {
  const EMAIL = 'kid@example.com'
  const dialog = () => within(screen.getByRole('dialog'))

  /** Back at /signed-in from Google, signed in there as `email` (null: cancelled). */
  async function backFromGoogle(email: string | null, services = fakeServices(), boards: RecentBoard[] = []) {
    const list = memoryBoards(boards)
    const { account, navigated } = testAccount(services, list)
    account.prefsChanged(PREFS) // as App does
    const query = services.google(await account.googleSignInUrl(), email)
    window.history.replaceState(null, '', `/signed-in${query}`)
    render(<Landing account={account} me={ME} onOpenBoard={vi.fn()} onNewBoard={vi.fn()} />)
    return { account, services, list, navigated }
  }

  afterEach(() => window.history.replaceState(null, '', '/'))

  it('is offered above the email forms, and goes to Google', async () => {
    const services = fakeServices()
    const { account, navigated } = testAccount(services)
    render(<Landing account={account} me={ME} onOpenBoard={vi.fn()} onNewBoard={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(dialog().getByText('or with your email')).toBeInTheDocument()
    await userEvent.click(dialog().getByRole('button', { name: 'Continue with Google' }))
    await waitFor(() => expect(navigated).toHaveLength(1))
    expect(new URL(navigated[0]).searchParams.get('identity_provider')).toBe('Google')

    await userEvent.click(dialog().getByRole('button', { name: 'Create an account' }))
    expect(dialog().getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument()
  })

  it('isn’t offered where the site has no Google sign-in', async () => {
    const { account } = testAccount(fakeServices(), memoryBoards(), { google: false })
    render(<Landing account={account} me={ME} onOpenBoard={vi.fn()} onNewBoard={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(dialog().queryByRole('button', { name: 'Continue with Google' })).toBeNull()
    await userEvent.click(dialog().getByRole('button', { name: 'Create an account' }))
    expect(dialog().getByLabelText('Email')).toHaveFocus()
  })

  it('asks a new account when its person was born, then signs in with this device’s boards', async () => {
    const { services } = await backFromGoogle(EMAIL, fakeServices(), [{ id: id(1), title: 'Made before signing up', openedAt: Date.now() }])
    expect(await screen.findByRole('dialog', { name: 'One more thing' })).toHaveTextContent(`as ${EMAIL}`)
    expect(window.location.pathname).toBe('/')
    expect(window.location.search).toBe('')

    await userEvent.click(dialog().getByRole('button', { name: 'Continue' }))
    expect(dialog().getByRole('alert')).toHaveTextContent('Choose the month and year')
    await userEvent.selectOptions(dialog().getByLabelText('Month'), 'March')
    await userEvent.selectOptions(dialog().getByLabelText('Year'), '1990')
    await userEvent.click(dialog().getByRole('button', { name: 'Continue' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Your account' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Made before signing up/ })).toBeInTheDocument()
    expect(services.googleUsers.size).toBe(1)
  })

  it('deletes a new account at once for someone too young, and remembers that on this device', async () => {
    const { services } = await backFromGoogle(EMAIL)
    await screen.findByRole('dialog', { name: 'One more thing' })
    await userEvent.selectOptions(dialog().getByLabelText('Month'), 'January')
    await userEvent.selectOptions(dialog().getByLabelText('Year'), String(new Date().getFullYear() - 10))
    await userEvent.click(dialog().getByRole('button', { name: 'Continue' }))
    expect(dialog().getByText('Sorry, you can’t make a GrooveBoard account.')).toBeInTheDocument()
    await waitFor(() => expect(services.googleUsers.size).toBe(0))
    expect(screen.queryByRole('button', { name: 'Your account' })).toBeNull()

    // Trying again with another Google account doesn't ask again.
    cleanup()
    await backFromGoogle('sibling@example.com', services)
    expect(await screen.findByText('Sorry, you can’t make a GrooveBoard account.')).toBeInTheDocument()
    await waitFor(() => expect(services.googleUsers.size).toBe(0))
  })

  it('signs an account Google made before straight in', async () => {
    const services = fakeServices()
    const first = await backFromGoogle(EMAIL, services)
    await screen.findByRole('dialog', { name: 'One more thing' })
    await userEvent.selectOptions(dialog().getByLabelText('Month'), 'March')
    await userEvent.selectOptions(dialog().getByLabelText('Year'), '1990')
    await userEvent.click(dialog().getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await first.account.signOut()
    cleanup()

    await backFromGoogle(EMAIL, services)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Your account' })).toBeInTheDocument())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says so when signing in with Google was cancelled', async () => {
    await backFromGoogle(null)
    expect(await screen.findByRole('dialog', { name: 'Sign in' })).toBeInTheDocument()
    expect(dialog().getByRole('alert')).toHaveTextContent('You didn’t finish signing in with Google')
    expect(window.location.pathname).toBe('/')
  })
})

describe('Landing, deleting boards and the trash', () => {
  const EMAIL = 'maker@example.com'
  const PASSWORD = 'long enough'
  const dialog = () => within(screen.getByRole('dialog'))

  /** Signed in, with "Volcano project" made on this browser (claimed) and "Book club" someone else's. */
  async function withBoards() {
    const services = fakeServices()
    services.addUser(EMAIL, PASSWORD)
    const t = setup([], services)
    await act(() => t.account.signIn(EMAIL, PASSWORD))
    const key = t.account.startBoard(id(1))
    services.startBoard(id(1), key, 'Volcano project')
    services.startBoard(id(2), undefined, 'Book club')
    await act(async () => {
      t.account.boards.remember({ id: id(1), title: 'Volcano project', openedAt: Date.now() })
      t.account.boards.remember({ id: id(2), title: 'Book club', openedAt: Date.now() - 1000 })
      await t.account.flush()
    })
    return t
  }

  it('deletes a board you made into the trash, with a moment to undo; others’ boards only come off the list', async () => {
    const { services, keys } = await withBoards()
    expect(keys.made.size).toBe(0) // claimed, so done with
    expect(screen.queryByRole('button', { name: 'Delete Book club' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Remove Book club from this list' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Delete Volcano project' }))
    expect(screen.queryByRole('link', { name: /Volcano project/ })).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('“Volcano project” is in your trash.')
    expect(services.boards.get(id(1))?.trashedAt).toBeDefined()
    expect(screen.getByRole('button', { name: 'Trash (1)' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByRole('link', { name: /Volcano project/ })).toBeInTheDocument()
    expect(services.boards.get(id(1))?.trashedAt).toBeUndefined()
    expect(screen.queryByRole('button', { name: /Trash/ })).toBeNull()
  })

  it('restores from the trash, and deletes forever after asking', async () => {
    const { services } = await withBoards()
    await userEvent.click(screen.getByRole('button', { name: 'Delete Volcano project' }))
    await userEvent.click(screen.getByRole('button', { name: 'Trash (1)' }))
    expect(screen.getByRole('dialog', { name: 'Trash' })).toHaveTextContent('Volcano project')
    expect(screen.getByRole('dialog', { name: 'Trash' })).toHaveTextContent('gone for good on')
    await userEvent.click(dialog().getByRole('button', { name: 'Restore Volcano project' }))
    expect(dialog().getByText('The trash is empty.')).toBeInTheDocument()
    await userEvent.click(dialog().getByRole('button', { name: 'Done' }))
    expect(screen.getByRole('link', { name: /Volcano project/ })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Delete Volcano project' }))
    await userEvent.click(screen.getByRole('button', { name: 'Trash (1)' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Delete Volcano project forever' }))
    expect(dialog().getByRole('group', { name: 'Delete Volcano project for good?' })).toHaveTextContent('can’t be undone')
    await userEvent.click(dialog().getByRole('button', { name: 'Keep it' }))
    expect(services.boards.get(id(1))?.gone).toBeUndefined()
    await userEvent.click(dialog().getByRole('button', { name: 'Delete Volcano project forever' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Delete forever' }))
    expect(dialog().getByRole('status')).toHaveTextContent('deleted for good')
    expect(services.boards.get(id(1))?.gone).toBe(true)
    await userEvent.click(dialog().getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('button', { name: /Trash/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Volcano project/ })).toBeNull()
  })

  it('says so when a board can’t be deleted (offline), and keeps it', async () => {
    const { services } = await withBoards()
    services.online = false
    await userEvent.click(screen.getByRole('button', { name: 'Delete Volcano project' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t delete “Volcano project”')
    expect(screen.getByRole('link', { name: /Volcano project/ })).toBeInTheDocument()
  })
})

describe('oldEnough', () => {
  it('counts whole months, so nobody is let in early', () => {
    const now = new Date(2026, 11, 13) // 13 December 2026
    expect(oldEnough(2013, 10, now)).toBe(true) // November 2013: 13 years and a month
    expect(oldEnough(2013, 11, now)).toBe(false) // December 2013: may not be 13 until later this month
    expect(oldEnough(2014, 0, now)).toBe(false)
  })
})

describe('LandingArt', () => {
  const animations = (c: HTMLElement) => c.querySelectorAll('animate, animateMotion, animateTransform').length

  it('moves, unless the browser asks for less motion', () => {
    const moving = render(<LandingArt />)
    expect(animations(moving.container)).toBeGreaterThan(0)
    moving.unmount()
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }))
    const still = render(<LandingArt />)
    expect(animations(still.container)).toBe(0)
  })
})

describe('BoardsDrawer', () => {
  it('goes back to the landing page from the logo', async () => {
    const onHome = vi.fn()
    render(<BoardsDrawer currentId={id(1)} onOpen={() => {}} onNew={() => {}} onHome={onHome} onClose={() => {}} />)
    const home = screen.getByRole('link', { name: 'GrooveBoard' })
    expect(home).toHaveAttribute('href', '/')
    await userEvent.click(home)
    expect(onHome).toHaveBeenCalledOnce()
  })
})
