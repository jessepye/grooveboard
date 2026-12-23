import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { applyOp, defaultBoardTitle, emptyBoard } from '@grooveboard/shared'
import { ShareModal } from './ShareModal'
import { Whiteboard } from './Whiteboard'
import { BoardSession, type SessionOptions } from '../realtime/session'
import { FakeSocket } from '../test/fakeSocket'
import type { BoardList, Prefs } from '../lib/prefs'
import { memoryBoards, memoryCopies } from '../test/fakeServices'
import { useSessionSnapshot } from '../realtime/useBoardSession'

const BOARD = '6f1c2a4e-8b3d-4c5e-9f70-112233445566'
const PREFS: Prefs = { name: 'Happy Otter', color: '#F25B3A', theme: 'sunny', toolbarSide: 'left', showCursors: true, snapShapes: false }

function Harness({ session, onHome = () => {}, initialPrefs = PREFS, boards }: { session: BoardSession; onHome?: () => void; initialPrefs?: Prefs; boards?: BoardList }) {
  const snapshot = useSessionSnapshot(session)
  const [prefs, setPrefs] = useState(initialPrefs)
  return <Whiteboard boardId={BOARD} session={session} snapshot={snapshot} prefs={prefs} boards={boards} onPrefs={setPrefs} onOpenBoard={() => {}} onNewBoard={() => {}} onHome={onHome} />
}

let session: BoardSession
let socket: FakeSocket

beforeEach(() => {
  localStorage.clear()
  session = new BoardSession({ url: 'ws://test', boardId: BOARD, identity: { name: PREFS.name, color: PREFS.color }, socket: url => new FakeSocket(url) })
  session.start()
  socket = FakeSocket.last!
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  session.stop()
})

const sentOfType = (type: string) => socket.messages().filter(m => m.type === type)

describe('Whiteboard', () => {
  it('shows the connection status', () => {
    render(<Harness session={session} />)
    expect(screen.getByRole('status')).toHaveTextContent(/connecting/i)
    act(() => socket.join())
    expect(screen.getByRole('status')).toHaveTextContent(/live/i)
  })

  it('warns when changes made offline are not saved yet', async () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    act(() => socket.close()) // the connection drops
    expect(screen.getByRole('status')).toHaveTextContent(/^offline$/i) // nothing to lose yet
    await userEvent.keyboard('s')
    fireEvent.pointerDown(screen.getByTestId('page'), { clientX: 300, clientY: 300, button: 0, pointerType: 'mouse', pointerId: 1 })
    expect(screen.getByRole('status')).toHaveTextContent('Offline · not saved yet')
    expect(screen.getByRole('status')).toHaveAttribute('title', expect.stringMatching(/stay on this board/))
  })

  describe('while the board loads', () => {
    /** Opens the board again, with these options. */
    const reopen = (opts: Partial<SessionOptions>) => {
      session.stop()
      session = new BoardSession({ url: 'ws://test', boardId: BOARD, identity: { name: PREFS.name, color: PREFS.color }, socket: url => new FakeSocket(url), ...opts })
      session.start()
      socket = FakeSocket.last!
    }

    it('says it is loading, after a moment, when this device has no copy of it', () => {
      vi.useFakeTimers()
      render(<Harness session={session} />)
      expect(screen.queryByText('Loading the board…')).toBeNull() // a board that comes quickly never shows it
      act(() => vi.advanceTimersByTime(500))
      expect(screen.getByText('Loading the board…')).toBeInTheDocument()
      act(() => socket.close()) // can't get there
      expect(screen.getByText('Can’t connect. Trying again…')).toBeInTheDocument()
      act(() => vi.advanceTimersByTime(1000)) // tries again…
      act(() => FakeSocket.last!.join()) // …and it's here
      expect(screen.queryByText(/Loading the board|Can’t connect/)).toBeNull()
    })

    it('shows the copy kept on this device, with nothing to say', async () => {
      const copies = memoryCopies()
      copies.kept.set(BOARD, applyOp(emptyBoard(), { type: 'add', page: 0, items: [{ id: 'sticky001', t: 1, u: 1, kind: 'sticky', x: 10, y: 10, color: '#FFE066', rot: 1, text: 'From last time' }] }))
      reopen({ copies })
      vi.useFakeTimers()
      render(<Harness session={session} />)
      await act(() => vi.advanceTimersByTimeAsync(1000))
      expect(screen.getByDisplayValue('From last time')).toBeInTheDocument()
      expect(screen.queryByText('Loading the board…')).toBeNull()
      expect(screen.getByRole('status')).toHaveTextContent(/connecting/i) // the connection, and nothing else
    })

    it('says nothing on a board just started: it is empty', () => {
      reopen({ fresh: true })
      vi.useFakeTimers()
      render(<Harness session={session} />)
      act(() => vi.advanceTimersByTime(1000))
      expect(screen.queryByText('Loading the board…')).toBeNull()
    })
  })

  it('shows sticky notes from the board', () => {
    render(<Harness session={session} />)
    act(() => socket.join([{ page: 0, item: { id: 'sticky001', t: 1, u: 1, kind: 'sticky', x: 10, y: 10, color: '#FFE066', rot: 1, text: 'Hello there' } }]))
    expect(screen.getByDisplayValue('Hello there')).toBeInTheDocument()
  })

  it('goes back to the landing page with the home button', async () => {
    const onHome = vi.fn()
    render(<Harness session={session} onHome={onHome} />)
    const home = screen.getByRole('link', { name: 'Home' })
    expect(home).toHaveAttribute('href', '/')
    await userEvent.click(home)
    expect(onHome).toHaveBeenCalledOnce()
  })

  it('gives an untitled board a friendly name from its id', () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    expect(screen.getByRole('button', { name: defaultBoardTitle(BOARD) })).toBeInTheDocument()
    expect(document.title).toBe(`${defaultBoardTitle(BOARD)} · GrooveBoard`)
  })

  it('renames the board for everyone', async () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    await userEvent.click(screen.getByRole('button', { name: defaultBoardTitle(BOARD) }))
    await userEvent.type(screen.getByRole('textbox', { name: /board title/i }), 'Volcano project{Enter}')
    expect(sentOfType('meta')).toEqual([{ type: 'meta', meta: { title: 'Volcano project' } }])
    expect(screen.getByRole('button', { name: /volcano project/i })).toBeInTheDocument()
  })

  it('places a sticky note, and undo takes it away', async () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    await userEvent.keyboard('s')
    fireEvent.pointerDown(screen.getByTestId('page'), { clientX: 300, clientY: 300, button: 0, pointerType: 'mouse', pointerId: 1 })
    expect(sentOfType('add')).toHaveLength(1)
    expect(screen.getByRole('textbox', { name: /sticky note text/i })).toHaveFocus()
    act(() => (document.activeElement as HTMLElement).blur())
    await userEvent.keyboard('{Control>}z{/Control}')
    await act(() => vi.waitFor(() => expect(sentOfType('del')).toHaveLength(1)))
    expect(screen.queryByRole('textbox', { name: /sticky note text/i })).not.toBeInTheDocument()
  })

  it('lets you type on a new sticky note right away', async () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    await userEvent.keyboard('s')
    const page = screen.getByTestId('page')
    const down = fireEvent.pointerDown(page, { clientX: 300, clientY: 300, button: 0, pointerType: 'mouse', pointerId: 1 })
    // The default action (moving the focus to the page) is prevented.
    expect(down).toBe(false)
    await userEvent.keyboard('Hi!')
    act(() => (document.activeElement as HTMLElement).blur())
    expect(screen.getByDisplayValue('Hi!')).toBeInTheDocument()
    await act(() => vi.waitFor(() => expect(sentOfType('update').at(-1)).toMatchObject({ items: [{ kind: 'sticky', text: 'Hi!' }] })))
  })

  it('places a sticky note in the color picked for sticky notes', async () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    await userEvent.click(screen.getByRole('button', { name: /sticky note/i }))
    await userEvent.click(screen.getByRole('button', { name: /sticky note/i }))
    await userEvent.click(screen.getByRole('button', { name: /sky/i }))
    fireEvent.pointerDown(screen.getByTestId('page'), { clientX: 300, clientY: 300, button: 0, pointerType: 'mouse', pointerId: 1 })
    expect(sentOfType('add')[0]).toMatchObject({ items: [{ kind: 'sticky', color: '#4FB3E8' }] })
  })

  it('recolors a selected sticky note, and undo puts the color back', async () => {
    render(<Harness session={session} />)
    act(() => socket.join([{ page: 0, item: { id: 'sticky001', t: 1, u: 1, kind: 'sticky', x: 10, y: 10, color: '#FFE066', rot: 1, text: 'Hello there' } }]))
    expect(screen.queryByRole('button', { name: /note color: mint/i })).not.toBeInTheDocument()
    fireEvent.pointerDown(screen.getByRole('group', { name: /sticky note: hello there/i }), { clientX: 50, clientY: 50, button: 0, pointerType: 'mouse', pointerId: 1 })
    expect(screen.getByRole('button', { name: /note color: lemon/i })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: /note color: mint/i }))
    await act(() => vi.waitFor(() => expect(sentOfType('update').at(-1)).toMatchObject({ items: [{ id: 'sticky001', color: '#5DD0A8', text: 'Hello there' }] })))
    expect(screen.getByRole('button', { name: /note color: mint/i })).toHaveAttribute('aria-pressed', 'true')
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    await userEvent.keyboard('{Control>}z{/Control}')
    await act(() => vi.waitFor(() => expect(sentOfType('update').at(-1)).toMatchObject({ items: [{ id: 'sticky001', color: '#FFE066' }] })))
  })

  it('keeps a saved stamp size within what the slider allows now', async () => {
    localStorage.setItem('grooveboard:tools', JSON.stringify({ sizes: { stamp: 160, pen: 6 } }))
    render(<Harness session={session} />)
    act(() => socket.join())
    await userEvent.keyboard('m')
    const page = screen.getByTestId('page')
    fireEvent.pointerDown(page, { clientX: 300, clientY: 300, button: 0, pointerType: 'mouse', pointerId: 1 })
    fireEvent.pointerUp(page, { clientX: 300, clientY: 300, button: 0, pointerType: 'mouse', pointerId: 1 })
    expect(sentOfType('add')).toMatchObject([{ items: [{ kind: 'stamp', size: 50 }] }])
    await userEvent.keyboard('p')
    await userEvent.click(screen.getByRole('button', { name: /^pen/i }))
    expect(screen.getByRole('slider', { name: /size/i })).toHaveValue('6') // sizes in range stay as saved
  })

  it('places stamps small by default', async () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    await userEvent.keyboard('m')
    const page = screen.getByTestId('page')
    fireEvent.pointerDown(page, { clientX: 300, clientY: 300, button: 0, pointerType: 'mouse', pointerId: 1 })
    fireEvent.pointerUp(page, { clientX: 300, clientY: 300, button: 0, pointerType: 'mouse', pointerId: 1 })
    expect(sentOfType('add')).toMatchObject([{ items: [{ kind: 'stamp', size: 24 }] }])
  })

  it('opens a board with the pen, whatever tool was last used, and keeps colors and sizes', async () => {
    localStorage.setItem('grooveboard:tools', JSON.stringify({ tool: 'select', sizes: { pen: 6 } }))
    render(<Harness session={session} />)
    act(() => socket.join())
    expect(screen.getByRole('button', { name: /^pen/i })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: /^pen/i }))
    expect(screen.getByRole('slider', { name: /size/i })).toHaveValue('6')
    await userEvent.keyboard('v')
    expect(JSON.parse(localStorage.getItem('grooveboard:tools')!)).not.toHaveProperty('tool')
  })

  it('erases whole lines unless you picked the pixel eraser', async () => {
    // Saved before: 'pixel' was saved from the first visit on, picked or not.
    localStorage.setItem('grooveboard:tools', JSON.stringify({ eraserMode: 'pixel', sizes: { pen: 6 } }))
    const { unmount } = render(<Harness session={session} />)
    act(() => socket.join())
    await userEvent.keyboard('e')
    await userEvent.click(screen.getByRole('button', { name: /^eraser/i }))
    expect(screen.getByRole('button', { name: /whole stroke/i })).toHaveAttribute('aria-pressed', 'true')
    expect(JSON.parse(localStorage.getItem('grooveboard:tools')!)).toMatchObject({ eraser: 'stroke', sizes: { pen: 6 } })
    // Picked now, the pixel eraser stays.
    await userEvent.click(screen.getByRole('button', { name: /pixel eraser/i }))
    expect(JSON.parse(localStorage.getItem('grooveboard:tools')!)).toMatchObject({ eraser: 'pixel' })
    expect(JSON.parse(localStorage.getItem('grooveboard:tools')!)).not.toHaveProperty('eraserMode')
    unmount()
    render(<Harness session={session} />)
    await userEvent.keyboard('e')
    await userEvent.click(screen.getByRole('button', { name: /^eraser/i }))
    expect(screen.getByRole('button', { name: /pixel eraser/i })).toHaveAttribute('aria-pressed', 'true')
  })

  it('switches tools from the keyboard, but not while typing', async () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    await userEvent.keyboard('h')
    expect(screen.getByRole('button', { name: /highlighter/i })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: defaultBoardTitle(BOARD) }))
    await userEvent.keyboard('p')
    expect(screen.getByRole('button', { name: /highlighter/i })).toHaveAttribute('aria-pressed', 'true')
  })

  it('zooms with the slider, no further out than fit, and back to fit', () => {
    render(<Harness session={session} />)
    const slider = screen.getByRole('slider', { name: /zoom/i })
    const fit = screen.getByRole('button', { name: /fit/i })
    const min = Number(slider.getAttribute('min'))
    expect(fit).toHaveAttribute('aria-pressed', 'true')
    fireEvent.change(slider, { target: { value: String(min + 0.5) } })
    expect(fit).toHaveAttribute('aria-pressed', 'false')
    expect(Number((slider as HTMLInputElement).value)).toBeCloseTo(min + 0.5)
    fireEvent.click(fit)
    expect(fit).toHaveAttribute('aria-pressed', 'true')
    expect(Number((slider as HTMLInputElement).value)).toBeCloseTo(min)
  })

  it('puts the toolbar where the page gets the most room, and moves it when the screen turns', async () => {
    // jsdom lays nothing out: give the board a screen, and the bars and toolbar their
    // sizes as Chromium draws them (the toolbar 483×58, either way round: the dock's box,
    // and the scroll size of its strip of tools, which scrolls on a narrow screen).
    let screenSize = { width: 768, height: 1024 } // an iPad, upright
    const rect = (left: number, top: number, right: number, bottom: number) =>
      ({ left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top, toJSON() {} }) as DOMRect
    const layOut = Element.prototype.getBoundingClientRect
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const { width, height } = screenSize
      if (this.classList.contains('gb-canvas-wrap')) return rect(0, 0, width, height)
      if (this.classList.contains('gb-topbar')) return rect(12, 12, width - 12, 50)
      if (this.classList.contains('gb-pagenav') || this.classList.contains('gb-zoom')) return rect(12, height - 60, 200, height - 20)
      return layOut.call(this)
    })
    const toolbarSize = (dock: Element | null, across: boolean) =>
      !dock?.classList.contains('gb-toolbar') ? 0 : dock.classList.contains('left') === across ? 58 : 483
    const stripSize = (el: Element, across: boolean) => el.classList.contains('gb-toolbar-tools') ? toolbarSize(el.parentElement, across) : 0
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return toolbarSize(this, true) })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return toolbarSize(this, false) })
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) { return stripSize(this, true) })
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) { return stripSize(this, false) })
    const turn = (width: number, height: number) => {
      screenSize = { width, height }
      act(() => void window.dispatchEvent(new Event('resize')))
    }
    const toolbar = () => screen.getByRole('toolbar', { name: 'Tools' })

    render(<Harness session={session} initialPrefs={{ ...PREFS, toolbarSide: 'auto' }} />)
    expect(toolbar()).toHaveClass('bottom')
    expect(toolbar()).toHaveAttribute('aria-orientation', 'horizontal')
    turn(1024, 768)
    expect(toolbar()).toHaveClass('left')
    turn(768, 1024)
    expect(toolbar()).toHaveClass('bottom')

    // A side picked in Settings stays, whichever way the screen is turned.
    await userEvent.click(screen.getByRole('button', { name: /settings/i }))
    await userEvent.click(screen.getByRole('radio', { name: 'right' }))
    expect(toolbar()).toHaveClass('right')
    turn(1024, 768)
    expect(toolbar()).toHaveClass('right')
    // Back to auto: it goes where it fits best right away.
    await userEvent.click(screen.getByRole('radio', { name: 'auto' }))
    expect(toolbar()).toHaveClass('left')
  })

  it('pinches to zoom in, and drops the stroke the first finger started', () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    const page = screen.getByTestId('page')
    const slider = screen.getByRole('slider', { name: /zoom/i }) as HTMLInputElement
    const before = Number(slider.value)
    const touch = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', id: number, x: number, y: number) =>
      fireEvent[type](page, { clientX: x, clientY: y, pointerType: 'touch', pointerId: id, isPrimary: id === 1 })
    touch('pointerDown', 1, 300, 300)
    touch('pointerMove', 1, 305, 300)
    touch('pointerDown', 2, 400, 300)
    touch('pointerMove', 2, 450, 300)
    touch('pointerMove', 1, 250, 300)
    touch('pointerUp', 1, 250, 300)
    touch('pointerUp', 2, 450, 300)
    expect(Number(slider.value)).toBeGreaterThan(before)
    expect(screen.getByRole('button', { name: /fit/i })).toHaveAttribute('aria-pressed', 'false')
    expect(sentOfType('add')).toHaveLength(0)
  })

  it('adds a page and moves to it', async () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    await userEvent.click(screen.getByRole('button', { name: /add page/i }))
    expect(sentOfType('meta')).toEqual([{ type: 'meta', meta: { pages: 2 } }])
    expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page')
  })

  it('shares the board link', async () => {
    render(<Harness session={session} />)
    await userEvent.click(screen.getByRole('button', { name: /share/i }))
    expect(screen.getByRole('textbox', { name: /board link/i })).toHaveValue(`${location.origin}/b/${BOARD}`)
  })

  it('shows who is here', () => {
    render(<Harness session={session} />)
    act(() => socket.join([], [{ id: 'p2', name: 'Brave Fox', color: '#4FB3E8' }]))
    expect(screen.getByTitle('Brave Fox')).toHaveTextContent('BF')
    expect(screen.getByTitle(/happy otter \(you\)/i)).toBeInTheDocument()
  })

  it('follows someone to the page they are on, until you change page yourself', async () => {
    render(<Harness session={session} />)
    act(() => {
      socket.join([], [{ id: 'p2', name: 'Brave Fox', color: '#4FB3E8', page: 1 } as { id: string; name: string; color: string }])
      socket.receive({ type: 'meta', meta: { pages: 3 } })
    })
    await userEvent.click(screen.getByRole('button', { name: /2 here/i }))
    expect(screen.getByRole('dialog', { name: /who’s here/i })).toHaveTextContent(/brave fox\s*page 2/i)
    await userEvent.click(screen.getByRole('button', { name: /follow brave fox/i }))
    expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText(/following brave fox/i)).toBeInTheDocument()
    expect(sentOfType('page')).toEqual([{ type: 'page', page: 1 }])
    // They move on: so do you.
    act(() => socket.receive({ type: 'page', from: 'p2', page: 2 }))
    expect(screen.getByRole('button', { name: 'Page 3' })).toHaveAttribute('aria-current', 'page')
    // Changing page yourself stops following.
    await userEvent.click(screen.getByRole('button', { name: 'Page 1' }))
    expect(screen.queryByText(/following brave fox/i)).not.toBeInTheDocument()
    act(() => socket.receive({ type: 'page', from: 'p2', page: 1 }))
    expect(screen.getByRole('button', { name: 'Page 1' })).toHaveAttribute('aria-current', 'page')
  })

  it('stops following someone who leaves', async () => {
    render(<Harness session={session} />)
    act(() => socket.join([], [{ id: 'p2', name: 'Brave Fox', color: '#4FB3E8' }]))
    await userEvent.click(screen.getByRole('button', { name: /2 here/i }))
    await userEvent.click(screen.getByRole('button', { name: /follow brave fox/i }))
    expect(screen.getByText(/following brave fox/i)).toBeInTheDocument()
    act(() => socket.receive({ type: 'leave', id: 'p2' }))
    expect(screen.queryByText(/following brave fox/i)).not.toBeInTheDocument()
  })

  it('selects several things with a box, moves them together, and deletes them together', async () => {
    const line = (id: string, y: number) => ({ page: 0, item: { id, t: 1, u: 1, kind: 'stroke' as const, tool: 'pen' as const, color: '#2A2118', size: 4, pts: [100, y, 200, y] } })
    render(<Harness session={session} />)
    act(() => socket.join([line('line0001', 100), line('line0002', 150), line('line0003', 600)]))
    await userEvent.keyboard('v')
    const page = screen.getByTestId('page')
    const mouse = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', x: number, y: number) =>
      fireEvent[type](page, { clientX: x, clientY: y, button: 0, pointerType: 'mouse', pointerId: 1 })
    mouse('pointerDown', 50, 50)
    mouse('pointerMove', 300, 200)
    mouse('pointerUp', 300, 200)
    expect(screen.getByRole('button', { name: /delete 2 items/i })).toBeInTheDocument()
    // Drag one of them: both move, in one message.
    mouse('pointerDown', 150, 100)
    mouse('pointerMove', 160, 110)
    mouse('pointerUp', 160, 110)
    await act(() => vi.waitFor(() => expect(sentOfType('update').at(-1)).toMatchObject({ items: [{ id: 'line0001', pts: [110, 110, 210, 110] }, { id: 'line0002', pts: [110, 160, 210, 160] }] })))
    await userEvent.keyboard('{Delete}')
    await act(() => vi.waitFor(() => expect(sentOfType('del')).toEqual([{ type: 'del', page: 0, ids: ['line0001', 'line0002'] }])))
    expect(screen.queryByTestId('selection')).not.toBeInTheDocument()
  })

  it('pans with Space held and a mouse drag, without drawing', () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    const page = screen.getByTestId('page')
    const wrap = page.closest('.gb-canvas-wrap') as HTMLElement
    wrap.scrollLeft = 100
    wrap.scrollTop = 100
    fireEvent.keyDown(window, { key: ' ' })
    fireEvent.pointerDown(page, { clientX: 300, clientY: 300, button: 0, pointerType: 'mouse', pointerId: 1 })
    fireEvent.pointerMove(page, { clientX: 260, clientY: 270, button: 0, pointerType: 'mouse', pointerId: 1 })
    fireEvent.pointerUp(page, { clientX: 260, clientY: 270, button: 0, pointerType: 'mouse', pointerId: 1 })
    fireEvent.keyUp(window, { key: ' ' })
    expect(wrap.scrollLeft).toBe(140)
    expect(wrap.scrollTop).toBe(130)
    expect(sentOfType('add')).toHaveLength(0)
  })

  it('pans with the middle mouse button', () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    const page = screen.getByTestId('page')
    const wrap = page.closest('.gb-canvas-wrap') as HTMLElement
    fireEvent.pointerDown(page, { clientX: 300, clientY: 300, button: 1, pointerType: 'mouse', pointerId: 1 })
    fireEvent.pointerMove(page, { clientX: 290, clientY: 300, button: 1, pointerType: 'mouse', pointerId: 1 })
    fireEvent.pointerUp(page, { clientX: 290, clientY: 300, button: 1, pointerType: 'mouse', pointerId: 1 })
    expect(wrap.scrollLeft).toBe(10)
  })

  it('snaps pen strokes to shapes only once that is turned on in settings', async () => {
    // The page checks for a held pen on an interval: fake it (and the clock) from the start.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    render(<Harness session={session} />)
    act(() => socket.join())
    const page = screen.getByTestId('page')
    const drawCircle = async () => {
      const pts = Array.from({ length: 41 }, (_, i) => [300 + 100 * Math.cos((i / 40) * Math.PI * 2), 300 + 100 * Math.sin((i / 40) * Math.PI * 2)])
      fireEvent.pointerDown(page, { clientX: pts[0][0], clientY: pts[0][1], button: 0, pointerType: 'mouse', pointerId: 1 })
      for (const [x, y] of pts.slice(1)) fireEvent.pointerMove(page, { clientX: x, clientY: y, button: 0, pointerType: 'mouse', pointerId: 1 })
      act(() => vi.advanceTimersByTime(1500)) // held still
      fireEvent.pointerUp(page, { clientX: pts[40][0], clientY: pts[40][1], button: 0, pointerType: 'mouse', pointerId: 1 })
      return (sentOfType('add').at(-1) as unknown as { items: { kind: string }[] }).items[0].kind
    }
    expect(await drawCircle()).toBe('stroke')
    await userEvent.click(screen.getByRole('button', { name: /settings/i }))
    await userEvent.click(screen.getByRole('checkbox', { name: /snap.*shapes/i }))
    await userEvent.click(screen.getByRole('button', { name: /done/i }))
    expect(await drawCircle()).toBe('shape')
    vi.useRealTimers()
  })

  describe('with fingers and a stylus', () => {
    type Pointer = 'pointerDown' | 'pointerMove' | 'pointerUp'
    const pen = (el: Element, type: Pointer, x: number, y: number, buttons = 1) =>
      fireEvent[type](el, { clientX: x, clientY: y, button: 0, buttons: type === 'pointerUp' ? 0 : buttons, pointerType: 'pen', pointerId: 9, isPrimary: true })
    const finger = (el: Element, type: Pointer, id: number, x: number, y: number) =>
      fireEvent[type](el, { clientX: x, clientY: y, button: 0, pointerType: 'touch', pointerId: id, isPrimary: id === 1 })
    const note = { id: 'sticky001', t: 1, u: 1, kind: 'sticky' as const, x: 10, y: 10, color: '#FFE066', rot: 0, text: 'Hi' }
    const added = () => sentOfType('add') as unknown as { items: { pts: number[] }[] }[]

    it('keeps the pen’s stroke when a hand rests on the screen while it draws', () => {
      render(<Harness session={session} />)
      act(() => socket.join())
      const page = screen.getByTestId('page')
      pen(page, 'pointerDown', 300, 300)
      pen(page, 'pointerMove', 320, 300)
      finger(page, 'pointerDown', 1, 500, 500)
      finger(page, 'pointerMove', 1, 530, 520)
      finger(page, 'pointerDown', 2, 560, 500)
      finger(page, 'pointerMove', 2, 600, 520)
      pen(page, 'pointerMove', 340, 300)
      pen(page, 'pointerUp', 340, 300)
      finger(page, 'pointerUp', 1, 530, 520)
      finger(page, 'pointerUp', 2, 600, 520)
      expect(added()).toHaveLength(1)
      const pts = added()[0].items[0].pts
      expect([pts[0], pts[1], pts.at(-2), pts.at(-1)]).toEqual([300, 300, 340, 300])
      expect(screen.getByRole('button', { name: /fit/i })).toHaveAttribute('aria-pressed', 'true') // no zoom either
    })

    it('lets a pen put down while the side of a hand draws take over', () => {
      render(<Harness session={session} />)
      act(() => socket.join())
      const page = screen.getByTestId('page')
      finger(page, 'pointerDown', 1, 500, 500)
      finger(page, 'pointerMove', 1, 510, 510)
      pen(page, 'pointerDown', 300, 300)
      pen(page, 'pointerMove', 340, 300)
      finger(page, 'pointerMove', 1, 520, 520)
      pen(page, 'pointerUp', 340, 300)
      finger(page, 'pointerUp', 1, 520, 520)
      expect(added()).toHaveLength(1)
      expect(added()[0].items[0].pts.slice(0, 2)).toEqual([300, 300])
    })

    it('leaves a sticky note alone under a finger once a stylus has been used', () => {
      render(<Harness session={session} />)
      act(() => socket.join([{ page: 0, item: note }]))
      pen(document.body, 'pointerDown', 5, 5)
      pen(document.body, 'pointerUp', 5, 5)
      const sticky = screen.getByRole('group', { name: /sticky note/i })
      finger(sticky, 'pointerDown', 1, 100, 100)
      finger(sticky, 'pointerMove', 1, 150, 140)
      finger(sticky, 'pointerUp', 1, 150, 140)
      expect(session.find('sticky001')?.item).toMatchObject({ x: 10, y: 10 })
      expect(screen.getByRole('textbox', { name: /sticky note text/i })).not.toHaveFocus()
    })

    it('zooms with a pinch that starts on a sticky note, without moving the note or drawing', () => {
      render(<Harness session={session} />)
      act(() => socket.join([{ page: 0, item: note }]))
      const page = screen.getByTestId('page')
      const sticky = screen.getByRole('group', { name: /sticky note/i })
      const slider = screen.getByRole('slider', { name: /zoom/i }) as HTMLInputElement
      const before = Number(slider.value)
      finger(sticky, 'pointerDown', 1, 100, 100)
      finger(sticky, 'pointerMove', 1, 90, 100)
      finger(page, 'pointerDown', 2, 400, 100)
      finger(page, 'pointerMove', 2, 450, 100)
      finger(sticky, 'pointerMove', 1, 60, 100)
      finger(sticky, 'pointerUp', 1, 60, 100)
      finger(page, 'pointerUp', 2, 450, 100)
      expect(Number(slider.value)).toBeGreaterThan(before)
      expect(session.find('sticky001')?.item).toMatchObject({ x: 10, y: 10 })
      expect(sentOfType('add')).toHaveLength(0)
    })

    it('opens a sticky note for typing on a finger tap that wobbles a little', () => {
      render(<Harness session={session} />)
      act(() => socket.join([{ page: 0, item: note }]))
      const sticky = screen.getByRole('group', { name: /sticky note/i })
      finger(sticky, 'pointerDown', 1, 100, 100)
      finger(sticky, 'pointerMove', 1, 105, 104)
      finger(sticky, 'pointerUp', 1, 105, 104)
      expect(screen.getByRole('textbox', { name: /sticky note text/i })).toHaveFocus()
      expect(session.find('sticky001')?.item).toMatchObject({ x: 10, y: 10 })
    })

    it('erases with the eraser end of a pen, whatever the tool', async () => {
      render(<Harness session={session} />)
      act(() => socket.join([{ page: 0, item: { id: 'line0001', t: 1, u: 1, kind: 'stroke', tool: 'pen', color: '#2A2118', size: 4, pts: [100, 300, 500, 300] } }]))
      const page = screen.getByTestId('page')
      pen(page, 'pointerDown', 300, 280, 32)
      pen(page, 'pointerMove', 300, 320, 32)
      pen(page, 'pointerUp', 300, 320)
      await act(() => vi.waitFor(() => expect(sentOfType('del')).toMatchObject([{ ids: ['line0001'] }])))
    })
  })

  it('shows no browser menu over the board, except on text', async () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    // fireEvent returns false when the default (the menu) was prevented.
    expect(fireEvent.contextMenu(screen.getByTestId('page'))).toBe(false)
    expect(fireEvent.contextMenu(screen.getByRole('toolbar', { name: /tools/i }))).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: defaultBoardTitle(BOARD) }))
    expect(fireEvent.contextMenu(screen.getByRole('textbox', { name: /board title/i }))).toBe(true)
  })

  it('zooms the board, not the whole site, with a trackpad pinch over the toolbar', () => {
    render(<Harness session={session} />)
    act(() => socket.join())
    const slider = screen.getByRole('slider', { name: /zoom/i }) as HTMLInputElement
    const before = Number(slider.value)
    expect(fireEvent.wheel(screen.getByRole('toolbar', { name: /tools/i }), { ctrlKey: true, deltaY: -50 })).toBe(false)
    expect(Number(slider.value)).toBeGreaterThan(before)
  })

  it('explains how things work in the help', async () => {
    render(<Harness session={session} />)
    await userEvent.click(screen.getByRole('button', { name: /help/i }))
    expect(screen.getByRole('dialog', { name: /how to use grooveboard/i })).toHaveTextContent(/hold .*space.* and drag/i)
    await userEvent.click(screen.getByRole('button', { name: /got it/i }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await userEvent.keyboard('?')
    expect(screen.getByRole('dialog', { name: /how to use grooveboard/i })).toBeInTheDocument()
  })

  it('explains when the board has too many people', () => {
    render(<Harness session={session} />)
    act(() => {
      socket.open()
      socket.receive({ type: 'error', code: 'room-full', message: 'full' })
    })
    expect(screen.getByRole('heading', { name: /lots of people/i })).toBeInTheDocument()
  })

  it('says when the board was deleted, and offers to take it off your list', async () => {
    const boards = memoryBoards([{ id: BOARD, title: 'Volcano', openedAt: Date.now() }])
    const onHome = vi.fn()
    render(<Harness session={session} boards={boards} onHome={onHome} />)
    act(() => {
      socket.open()
      socket.receive({ type: 'error', code: 'board-deleted', message: 'This board was deleted.' })
    })
    expect(screen.getByRole('dialog', { name: 'This board was deleted' })).toHaveTextContent('The person who made it deleted it')
    await userEvent.click(screen.getByRole('button', { name: 'Take it off my list of boards' }))
    expect(boards.list()).toEqual([])
    expect(onHome).toHaveBeenCalled()
  })

  it('shows a short link in full, to type by hand', async () => {
    const view = render(<ShareModal title="Volcano" url="https://grooveboard.online/k7m-x4tn-p2q" onClose={() => {}} />)
    expect(screen.getByLabelText('Link to type')).toHaveTextContent('grooveboard.online/k7m-x4tn-p2q')
    view.rerender(<ShareModal title="Volcano" url={`https://grooveboard.online/b/${BOARD}`} onClose={() => {}} />)
    expect(screen.queryByLabelText('Link to type')).toBeNull()
  })

  it('says when there is no such board, and offers to take an expired one off your list', async () => {
    const missing = () => act(() => {
      socket.open()
      socket.receive({ type: 'error', code: 'no-board', message: 'There is no board with this link.' })
    })
    const { unmount } = render(<Harness session={session} boards={memoryBoards()} />)
    missing()
    expect(screen.getByRole('dialog', { name: 'No board here' })).toHaveTextContent('Check the link')
    expect(screen.queryByRole('button', { name: /take it off/i })).toBeNull()
    unmount()

    const boards = memoryBoards([{ id: BOARD, title: 'Volcano', openedAt: Date.now() }])
    render(<Harness session={session} boards={boards} />)
    expect(screen.getByRole('dialog', { name: 'No board here' })).toHaveTextContent('This board is gone')
    await userEvent.click(screen.getByRole('button', { name: /take it off/i }))
    expect(boards.list()).toEqual([])
  })

  it('lets the owner restore a board from their trash, and opens it again', async () => {
    const boards = memoryBoards()
    const trash = [{ id: BOARD, title: 'Volcano', trashedAt: Date.now() }]
    boards.trash = () => trash
    boards.restoreBoard = vi.fn(async () => {})
    render(<Harness session={session} boards={boards} />)
    act(() => {
      socket.open()
      socket.receive({ type: 'error', code: 'board-deleted', message: 'This board was deleted.' })
    })
    expect(screen.getByRole('dialog', { name: 'This board is in your trash' })).toHaveTextContent('deleted for good on')
    await userEvent.click(screen.getByRole('button', { name: 'Restore it' }))
    expect(boards.restoreBoard).toHaveBeenCalledWith(BOARD)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(FakeSocket.last).not.toBe(socket) // joining again
  })

  it('tells you when the board is full', () => {
    render(<Harness session={session} />)
    act(() => {
      socket.join()
      socket.receive({ type: 'error', code: 'board-full', message: 'full' })
    })
    expect(screen.getByRole('alert')).toHaveTextContent(/board is full/i)
  })
})
