import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ZoomControl } from './PageControls'

describe('ZoomControl', () => {
  it('is a slider from fit to 200%', () => {
    render(<ZoomControl scale={0.5} fit={0.5} fitted onFit={() => {}} onZoom={() => {}} />)
    const slider = screen.getByRole('slider', { name: /zoom/i })
    expect(slider).toHaveAttribute('min', '0.5')
    expect(slider).toHaveAttribute('max', '2')
    expect(slider).toHaveValue('0.5')
    expect(screen.getByRole('button', { name: /fit/i })).toHaveAttribute('aria-pressed', 'true')
  })

  it('zooms as the slider moves', () => {
    const onZoom = vi.fn()
    render(<ZoomControl scale={0.5} fit={0.5} fitted onFit={() => {}} onZoom={onZoom} />)
    fireEvent.change(screen.getByRole('slider', { name: /zoom/i }), { target: { value: '1.25' } })
    expect(onZoom).toHaveBeenCalledWith(1.25)
  })

  it('goes back to fit', async () => {
    const onFit = vi.fn()
    render(<ZoomControl scale={1.5} fit={0.5} fitted={false} onFit={onFit} onZoom={() => {}} />)
    const fit = screen.getByRole('button', { name: /fit/i })
    expect(fit).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(fit)
    expect(onFit).toHaveBeenCalled()
  })
})
