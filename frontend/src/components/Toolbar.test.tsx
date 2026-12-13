import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { Toolbar } from './Toolbar'
import { COLORS } from './constants'
import { DEFAULT_SETTINGS, STICKY_COLORS, type ToolSettings } from '../drawing/gestures'

function Harness({ onClear = () => {}, spy, initial = {} }: { onClear?: () => void; spy?: (s: ToolSettings) => void; initial?: Partial<ToolSettings> }) {
  const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS, ...initial })
  return (
    <Toolbar
      settings={settings}
      onChange={s => {
        spy?.(s)
        setSettings(s)
      }}
      position="left"
      onClearPage={onClear}
    />
  )
}

describe('Toolbar', () => {
  it('picks a tool', async () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    await userEvent.click(screen.getByRole('button', { name: /highlighter/i }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ tool: 'highlighter' }))
    expect(screen.getByRole('button', { name: /highlighter/i })).toHaveAttribute('aria-pressed', 'true')
  })

  it('opens the color and size picker when the active tool is tapped again', async () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    await userEvent.click(screen.getByRole('button', { name: /^pen/i }))
    await userEvent.click(screen.getByRole('button', { name: /tomato/i }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ colors: expect.objectContaining({ pen: '#F25B3A' }) }))
    // Picking a color closes the picker.
    expect(screen.queryByRole('button', { name: /tomato/i })).not.toBeInTheDocument()
  })

  it('picks the color of new sticky notes', async () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    await userEvent.click(screen.getByRole('button', { name: /sticky note/i }))
    // Picking the sticky tool doesn't open the picker; tapping it again does.
    expect(screen.queryByRole('button', { name: /mint/i })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /sticky note/i }))
    expect(screen.queryByRole('slider', { name: /size/i })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /mint/i }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ stickyColor: '#5DD0A8' }))
    expect(screen.queryByRole('button', { name: /mint/i })).not.toBeInTheDocument()
  })

  it('changes the size', async () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    await userEvent.click(screen.getByRole('button', { name: /^pen/i }))
    const slider = screen.getByRole('slider', { name: /size/i })
    act(() => {
      // user-event can't drag a range input; set it the way React expects.
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(slider, '12')
      slider.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ sizes: expect.objectContaining({ pen: 12 }) }))
  })

  it('picks a tool as it is, without opening its menu, and opens it on a second tap', async () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    await userEvent.click(screen.getByRole('button', { name: /^eraser/i }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ tool: 'eraser', eraserMode: 'stroke' }))
    expect(screen.queryByRole('dialog', { name: /eraser options/i })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^eraser/i }))
    await userEvent.click(screen.getByRole('button', { name: /pixel eraser/i }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ tool: 'eraser', eraserMode: 'pixel' }))
    // Back to the pen: no color menu either.
    await userEvent.click(screen.getByRole('button', { name: /^pen/i }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  describe('press and hold', () => {
    const press = (el: Element, init: { clientX?: number; clientY?: number; button?: number } = {}) =>
      fireEvent.pointerDown(el, { button: 0, clientX: 10, clientY: 10, pointerId: 1, ...init })
    const release = (el: Element) => {
      fireEvent.pointerUp(el, { button: 0, clientX: 10, clientY: 10, pointerId: 1 })
      fireEvent.click(el)
    }

    it('picks a tool with its menu open, and letting go keeps it open', () => {
      vi.useFakeTimers()
      try {
        const spy = vi.fn()
        render(<Harness spy={spy} />)
        const highlighter = screen.getByRole('button', { name: /^highlighter/i })
        press(highlighter)
        act(() => void vi.advanceTimersByTime(300))
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        act(() => void vi.advanceTimersByTime(200))
        expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ tool: 'highlighter' }))
        expect(screen.getByRole('dialog', { name: /highlighter options/i })).toBeInTheDocument()
        release(highlighter)
        expect(screen.getByRole('dialog', { name: /highlighter options/i })).toBeInTheDocument()
        // The next tap is a tap again: it closes the menu.
        press(highlighter)
        release(highlighter)
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })

    it('is no hold if the finger moves away (scrolling the toolbar) or lets go first', () => {
      vi.useFakeTimers()
      try {
        const spy = vi.fn()
        render(<Harness spy={spy} />)
        const eraser = screen.getByRole('button', { name: /^eraser/i })
        press(eraser)
        fireEvent.pointerMove(eraser, { clientX: 40, clientY: 10, pointerId: 1 })
        act(() => void vi.advanceTimersByTime(1000))
        expect(spy).not.toHaveBeenCalled()
        press(eraser)
        release(eraser)
        act(() => void vi.advanceTimersByTime(1000))
        expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ tool: 'eraser' }))
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })

    it('opens a tool\'s menu on a right click, with no browser menu', () => {
      const spy = vi.fn()
      render(<Harness spy={spy} />)
      const sticky = screen.getByRole('button', { name: /^sticky note/i })
      // fireEvent returns false when the default (the browser's menu) was prevented.
      expect(fireEvent.contextMenu(sticky)).toBe(false)
      expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ tool: 'sticky' }))
      expect(screen.getByRole('dialog', { name: /sticky note options/i })).toBeInTheDocument()
      // On the tool in hand too, and it stays open.
      fireEvent.contextMenu(sticky)
      expect(screen.getByRole('dialog', { name: /sticky note options/i })).toBeInTheDocument()
    })
  })

  it('chooses a shape', async () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    await userEvent.click(screen.getByRole('button', { name: /^shape/i }))
    await userEvent.click(screen.getByRole('button', { name: /^shape/i }))
    await userEvent.click(screen.getByRole('button', { name: /circle/i }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ tool: 'shape', shape: 'ellipse' }))
  })

  it('fills rectangles and circles when Fill is on, and says lines have none', async () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    await userEvent.click(screen.getByRole('button', { name: /^shape/i }))
    await userEvent.click(screen.getByRole('button', { name: /^shape/i }))
    await userEvent.click(screen.getByRole('button', { name: /^filled$/i }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ shapeFill: true }))
    expect(screen.getByRole('button', { name: /^filled$/i })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: /^line$/i }))
    expect(screen.getByRole('button', { name: /^filled$/i })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: /^rectangle$/i }))
    await userEvent.click(screen.getByRole('button', { name: /^outline$/i }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ shapeFill: false }))
  })

  it('tells how to snap pen strokes into shapes, once snapping is on', async () => {
    const { unmount } = render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: /^pen/i }))
    expect(screen.queryByText(/hold the pen still/i)).not.toBeInTheDocument()
    unmount()
    render(<Harness initial={{ snapShapes: true }} />)
    await userEvent.click(screen.getByRole('button', { name: /^pen/i }))
    expect(screen.getByText(/hold the pen still/i)).toBeInTheDocument()
  })

  it('chooses a stamp, its color and size', async () => {
    const spy = vi.fn()
    render(<Harness spy={spy} />)
    await userEvent.click(screen.getByRole('button', { name: /^stamp/i }))
    await userEvent.click(screen.getByRole('button', { name: /^stamp/i }))
    await userEvent.click(screen.getByRole('button', { name: /^star$/i }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ tool: 'stamp', stamp: 'star' }))
    await userEvent.click(screen.getByRole('button', { name: /mint/i }))
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ colors: expect.objectContaining({ stamp: '#5DD0A8' }) }))
    await userEvent.click(screen.getByRole('button', { name: /^stamp/i }))
    expect(screen.getByRole('slider', { name: /size/i })).toHaveAttribute('max', '50')
  })

  it('has colors to fill two whole rows, the defaults among them', () => {
    // The color menu shows two rows of six (sticky notes: two of four), the width of the menu.
    expect(COLORS).toHaveLength(12)
    expect(STICKY_COLORS).toHaveLength(8)
    for (const list of [COLORS, STICKY_COLORS]) {
      expect(new Set(list.map(c => c.value)).size).toBe(list.length)
      expect(new Set(list.map(c => c.name)).size).toBe(list.length)
    }
    for (const value of Object.values(DEFAULT_SETTINGS.colors)) expect(COLORS.map(c => c.value)).toContain(value)
  })

  it('asks for a second tap before clearing the page', async () => {
    const onClear = vi.fn()
    render(<Harness onClear={onClear} />)
    await userEvent.click(screen.getByRole('button', { name: /clear page/i }))
    expect(onClear).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: /tap again/i }))
    expect(onClear).toHaveBeenCalledTimes(1)
  })
})
