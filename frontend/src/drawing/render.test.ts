import { describe, expect, it } from 'vitest'
import type { Fill, Item, Shape, Stamp, Stroke } from '@grooveboard/shared'
import { drawItem, drawItems, drawLaser, drawStroke, laserAlpha, arrowHead } from './render'

// A fake 2D context that records what was drawn.
function fakeCtx() {
  const calls: string[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get(_t, prop: string) {
      if (prop in state) return state[prop]
      return (...args: unknown[]) => calls.push(`${prop}(${args.map(a => (typeof a === 'number' ? Math.round(a) : a)).join(',')})`)
    },
    set(_t, prop: string, value) {
      state[prop] = value
      calls.push(`${prop}=${value}`)
      return true
    },
  })
  return { ctx, calls }
}

const stroke = (over: Partial<Stroke> = {}): Stroke => ({
  id: 'abcdef1', t: 1, u: 1, kind: 'stroke', tool: 'pen', color: '#112233', size: 4, pts: [0, 0, 10, 0, 10, 10], ...over,
})
const shape = (over: Partial<Shape> = {}): Shape => ({
  id: 'shape01', t: 2, u: 2, kind: 'shape', shape: 'rect', color: '#445566', size: 3, x1: 0, y1: 0, x2: 50, y2: 40, ...over,
})

describe('drawItem', () => {
  it('fills a filled rectangle or circle with its color, under its outline', () => {
    for (const kind of ['rect', 'ellipse'] as const) {
      const { ctx, calls } = fakeCtx()
      drawItem(ctx, shape({ shape: kind, filled: true }))
      expect(calls).toContain('fillStyle=#445566')
      const filled = calls.findIndex(c => c === 'fill()' || c.startsWith('fillRect('))
      const stroked = calls.findIndex(c => c === 'stroke()' || c.startsWith('strokeRect('))
      expect(filled).toBeGreaterThan(-1)
      expect(filled).toBeLessThan(stroked)
    }
  })

  it('leaves an outline-only shape empty inside', () => {
    const { ctx, calls } = fakeCtx()
    drawItem(ctx, shape({ shape: 'ellipse' }))
    expect(calls.some(c => c === 'fill()' || c.startsWith('fillRect('))).toBe(false)
  })

  it('draws a pen stroke as a round-capped polyline', () => {
    const { ctx, calls } = fakeCtx()
    drawItem(ctx, stroke())
    expect(calls).toContain('strokeStyle=#112233')
    expect(calls).toContain('lineWidth=4')
    expect(calls).toContain('lineCap=round')
    expect(calls).toContain('moveTo(0,0)')
    expect(calls).toContain('lineTo(10,10)')
    expect(calls).toContain('globalCompositeOperation=source-over')
  })

  it('draws a single point as a dot', () => {
    const { ctx, calls } = fakeCtx()
    drawItem(ctx, stroke({ pts: [5, 5] }))
    expect(calls.some(c => c.startsWith('arc(5,5,2'))).toBe(true)
    expect(calls).toContain('fill()')
  })

  it('makes highlighter see-through and the eraser cut out', () => {
    const hl = fakeCtx()
    drawItem(hl.ctx, stroke({ tool: 'highlighter' }))
    expect(hl.calls).toContain('globalAlpha=0.35')
    const er = fakeCtx()
    drawStroke(er.ctx, { ...stroke(), tool: 'eraser' })
    expect(er.calls).toContain('globalCompositeOperation=destination-out')
  })

  it('fills what is left of rubbed-out ink, holes and all', () => {
    const fill: Fill = {
      id: 'fill001', t: 1, u: 1, kind: 'fill', tool: 'highlighter', color: '#F8E16C',
      rings: [[0, 0, 100, 0, 100, 100, 0, 100], [40, 40, 60, 40, 60, 60]],
    }
    const { ctx, calls } = fakeCtx()
    drawItem(ctx, fill)
    expect(calls).toContain('globalCompositeOperation=source-over')
    expect(calls).toContain('globalAlpha=0.35')
    expect(calls).toContain('fillStyle=#F8E16C')
    expect(calls.filter(c => c.startsWith('moveTo'))).toEqual(['moveTo(0,0)', 'moveTo(40,40)'])
    expect(calls).toContain('closePath()')
    expect(calls).toContain('fill(evenodd)')
    const pen = fakeCtx()
    drawItem(pen.ctx, { ...fill, tool: 'pen' })
    expect(pen.calls).toContain('globalAlpha=1')
  })

  it('draws shapes', () => {
    const r = fakeCtx()
    drawItem(r.ctx, shape())
    expect(r.calls).toContain('strokeRect(0,0,50,40)')
    const e = fakeCtx()
    drawItem(e.ctx, shape({ shape: 'ellipse' }))
    expect(e.calls.some(c => c.startsWith('ellipse(25,20,25,20'))).toBe(true)
    const a = fakeCtx()
    drawItem(a.ctx, shape({ shape: 'arrow' }))
    expect(a.calls.filter(c => c.startsWith('lineTo')).length).toBeGreaterThanOrEqual(3)
  })

  it('normalizes rectangles drawn up and to the left', () => {
    const { ctx, calls } = fakeCtx()
    drawItem(ctx, shape({ x1: 50, y1: 40, x2: 0, y2: 0 }))
    expect(calls).toContain('strokeRect(0,0,50,40)')
  })

  it('draws stamps as solid filled outlines', () => {
    const { ctx, calls } = fakeCtx()
    const stamp: Stamp = { id: 'stamp01', t: 3, u: 3, kind: 'stamp', stamp: 'star', color: '#FFB23F', size: 40, x: 100, y: 100 }
    drawItem(ctx, stamp)
    expect(calls).toContain('fillStyle=#FFB23F')
    expect(calls).toContain('globalAlpha=1')
    expect(calls).toContain('fill(evenodd)')
  })

  it('ignores stickies and text (they are HTML on top of the canvas)', () => {
    const { ctx, calls } = fakeCtx()
    drawItem(ctx, { id: 'sticky1', t: 1, u: 1, kind: 'sticky', x: 0, y: 0, color: '#FFE066', rot: 0, text: '' })
    expect(calls).toEqual([])
  })
})

describe('drawItems', () => {
  it('draws in drawing order and resets the context afterwards', () => {
    const { ctx, calls } = fakeCtx()
    const items: Item[] = [stroke({ id: 'second1', t: 5, color: '#000002' }), stroke({ id: 'first01', t: 1, color: '#000001' })]
    drawItems(ctx, items)
    expect(calls.indexOf('strokeStyle=#000001')).toBeLessThan(calls.indexOf('strokeStyle=#000002'))
    expect(calls.at(-1)).toBe('globalCompositeOperation=source-over')
  })
})

describe('laser', () => {
  it('fades over five seconds', () => {
    expect(laserAlpha(0)).toBe(1)
    expect(laserAlpha(2500)).toBeGreaterThan(0)
    expect(laserAlpha(2500)).toBeLessThan(1)
    expect(laserAlpha(5200)).toBe(0)
  })

  it('stays solid for a moment, fades slowly at first and quickly at the end', () => {
    expect(laserAlpha(900)).toBe(1)
    // A quarter of the way into the fade it has barely dimmed…
    expect(laserAlpha(2000)).toBeGreaterThan(0.95)
    // …and it loses more in the last second than in the three before.
    const early = laserAlpha(1000) - laserAlpha(4000)
    const late = laserAlpha(4000) - laserAlpha(5000)
    expect(late).toBeGreaterThan(early)
  })

  it('draws the trail in pieces that meet halfway between points, so faded pieces never overlap', () => {
    const { ctx, calls } = fakeCtx()
    drawLaser(ctx, [0, 0, 10, 0, 20, 0], [0, 0, 0], 0)
    expect(calls).toContain('lineCap=butt')
    expect(calls).not.toContain('lineCap=round')
    const strokes = calls.filter(c => c === 'stroke()')
    expect(strokes).toHaveLength(3)
    expect(calls).toContain('moveTo(5,0)')
    expect(calls).toContain('moveTo(15,0)')
  })
})

describe('arrowHead', () => {
  it('points back from the tip on both sides', () => {
    const [l, r] = arrowHead(0, 0, 100, 0, 3)
    expect(l[0]).toBeLessThan(100)
    expect(r[0]).toBeLessThan(100)
    expect(Math.sign(l[1])).toBe(-Math.sign(r[1]))
  })
})
