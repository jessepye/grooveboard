import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { defaultBoardTitle } from '@grooveboard/shared'
import { Whiteboard } from './Whiteboard'
import { BoardSession } from '../realtime/session'
import { FakeSocket } from '../test/fakeSocket'
import type { Prefs } from '../lib/prefs'
import { useSessionSnapshot } from '../realtime/useBoardSession'

const BOARD = '6f1c2a4e-8b3d-4c5e-9f70-112233445566'
const PREFS: Prefs = { name: 'Happy Otter', color: '#F25B3A', theme: 'sunny', toolbar: 'left', showCursors: true, snapShapes: false }

function Harness({ session }: { session: BoardSession }) {
  const snapshot = useSessionSnapshot(session)
  const [prefs, setPrefs] = useState(PREFS)
  return <Whiteboard boardId={BOARD} session={session} snapshot={snapshot} prefs={prefs} onPrefs={setPrefs} onOpenBoard={() => {}} onNewBoard={() => {}} />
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

  it('shows sticky notes from the board', () => {
    render(<Harness session={session} />)
    act(() => socket.join([{ page: 0, item: { id: 'sticky001', t: 1, u: 1, kind: 'sticky', x: 10, y: 10, color: '#FFE066', rot: 1, text: 'Hello there' } }]))
    expect(screen.getByDisplayValue('Hello there')).toBeInTheDocument()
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

  it('tells you when the board is full', () => {
    render(<Harness session={session} />)
    act(() => {
      socket.join()
      socket.receive({ type: 'error', code: 'board-full', message: 'full' })
    })
    expect(screen.getByRole('alert')).toHaveTextContent(/board is full/i)
  })
})
