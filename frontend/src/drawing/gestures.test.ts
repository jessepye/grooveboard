import { beforeEach, describe, expect, it } from 'vitest'
import { LIMITS, PAGE_HEIGHT, PAGE_WIDTH, STICKY_SIZE, type Item, type LiveInk, type Shape, type Stamp, type Stroke } from '@grooveboard/shared'
import {
  DEFAULT_SETTINGS, HOLD_MS, STICKY_COLORS, itemBounds, newSticky, newText, startGesture, translateItem,
  type GestureTarget, type ToolSettings,
} from './gestures'

class FakeTarget implements GestureTarget {
  page = 0
  board: Item[] = []
  adds: { items: Item[]; group?: string }[] = []
  updates: { item: Item; before?: Item; group?: string }[] = []
  removes: { ids: string[]; group?: string }[] = []
  lives: LiveInk[] = []
  private time = 100
  items() {
    return this.board
  }
  add(_page: number, items: Item[], opts: { group?: string } = {}) {
    this.adds.push({ items, group: opts.group })
    this.board = [...this.board, ...items]
  }
  update(_page: number, item: Item, opts: { before?: Item; group?: string } = {}) {
    this.updates.push({ item, before: opts.before, group: opts.group })
    this.board = this.board.map(i => (i.id === item.id ? item : i))
  }
  remove(_page: number, ids: string[], opts: { group?: string } = {}) {
    this.removes.push({ ids, group: opts.group })
    this.board = this.board.filter(i => !ids.includes(i.id))
  }
  live(_page: number, ink: LiveInk) {
    this.lives.push(ink)
  }
  nextTime() {
    return ++this.time
  }
}

const settings = (over: Partial<ToolSettings> = {}): ToolSettings => ({ ...DEFAULT_SETTINGS, ...over })
const line = (id: string, pts: number[], over: Partial<Stroke> = {}): Stroke => ({
  id, t: 1, u: 1, kind: 'stroke', tool: 'pen', color: '#2A2118', size: 4, pts, ...over,
})

const newStickyAt = (id: string, x: number, y: number) => ({ ...newSticky(0, 0, '#FFE066', 1), id, x, y })

let target: FakeTarget
beforeEach(() => {
  target = new FakeTarget()
})

describe('pen and highlighter', () => {
  it('adds one stroke with the tool, color and size when the pointer lifts', () => {
    const g = startGesture(target, settings({ tool: 'pen' }), 10, 10, 0)!
    g.move(20, 10, 16)
    g.move(30, 15, 32)
    expect(target.adds).toEqual([])
    expect(g.preview).toMatchObject({ kind: 'ink', tool: 'pen', pts: [10, 10, 20, 10, 30, 15] })
    g.end(48)
    expect(target.adds).toHaveLength(1)
    const stroke = target.adds[0].items[0] as Stroke
    expect(stroke).toMatchObject({ kind: 'stroke', tool: 'pen', color: DEFAULT_SETTINGS.colors.pen, size: DEFAULT_SETTINGS.sizes.pen, pts: [10, 10, 20, 10, 30, 15] })
    expect(stroke.t).toBe(stroke.u)
    expect(stroke.id).toMatch(/^[A-Za-z0-9]{12}$/)
  })

  it('keeps a tap as a dot', () => {
    const g = startGesture(target, settings(), 50, 60, 0)!
    g.end(10)
    expect((target.adds[0].items[0] as Stroke).pts).toEqual([50, 60])
  })

  it('makes the highlighter wide', () => {
    const g = startGesture(target, settings({ tool: 'highlighter' }), 0, 0, 0)!
    g.move(40, 0, 1)
    g.end(2)
    const s = target.adds[0].items[0] as Stroke
    expect(s.tool).toBe('highlighter')
    expect(s.color).toBe(DEFAULT_SETTINGS.colors.highlighter)
    expect(s.size).toBe(DEFAULT_SETTINGS.sizes.highlighter * 4)
  })

  it('splits very long strokes so each fits the service limit, undone together', () => {
    const g = startGesture(target, settings(), 0, 0, 0)!
    for (let i = 1; i <= LIMITS.maxStrokePoints + 10; i++) g.move((i * 5) % 1000, Math.floor(i / 200) * 5, i)
    g.end(99999)
    const strokes = target.adds.flatMap(a => a.items) as Stroke[]
    expect(strokes.length).toBe(2)
    for (const s of strokes) expect(s.pts.length).toBeLessThanOrEqual(LIMITS.maxStrokePoints * 2)
    expect(target.adds[0].group).toBeDefined()
    expect(target.adds[0].group).toBe(target.adds[1].group)
    // The second piece starts where the first ended, so there is no gap.
    expect(strokes[1].pts.slice(0, 2)).toEqual(strokes[0].pts.slice(-2))
  })

  it('shares the ink while it is drawn, new points only, with the stroke id', () => {
    const g = startGesture(target, settings(), 0, 0, 0)!
    g.move(10, 0, 1)
    const first = g.takeLive()!
    g.move(20, 0, 2)
    g.move(30, 0, 3)
    const second = g.takeLive()!
    expect(first.pts).toEqual([0, 0, 10, 0])
    expect(second.pts).toEqual([20, 0, 30, 0])
    expect(second.id).toBe(first.id)
    expect(g.takeLive()).toBeNull()
    g.end(4)
    expect(target.adds[0].items[0].id).toBe(first.id)
  })

  it('cancel throws the stroke away', () => {
    const g = startGesture(target, settings(), 0, 0, 0)!
    g.move(30, 30, 1)
    g.cancel()
    expect(target.adds).toEqual([])
  })
})

describe('eraser', () => {
  it('pixel mode shows the rub while rubbing, then cuts what it covered, as one undo step', () => {
    target.board = [line('aaaaaa1', [0, 100, 200, 100]), line('bbbbbb1', [0, 300, 200, 300])]
    const g = startGesture(target, settings({ tool: 'eraser', eraserMode: 'pixel' }), 100, 50, 0)!
    expect(g.kind).toBe('erase-pixel')
    g.move(100, 150, 1)
    expect(g.preview).toMatchObject({ kind: 'ink', tool: 'eraser', size: DEFAULT_SETTINGS.sizes.eraser * 3, pts: [100, 50, 100, 150] })
    expect(g.takeLive()).toBeNull()
    expect(target.adds).toEqual([])
    g.end(2)
    // The line it crossed is replaced by its two halves; the other is left alone.
    expect(target.removes.map(r => r.ids)).toEqual([['aaaaaa1']])
    expect(target.adds).toHaveLength(1)
    expect(target.adds[0].items).toHaveLength(2)
    expect(target.adds[0].items.every(i => i.kind === 'fill' && i.t === 1)).toBe(true)
    expect(target.adds[0].group).toBe(target.removes[0].group)
    expect(target.board.map(i => i.id)).toContain('bbbbbb1')
  })

  it('pixel mode changes nothing when it rubs empty paper', () => {
    target.board = [line('aaaaaa1', [0, 100, 200, 100])]
    const g = startGesture(target, settings({ tool: 'eraser', eraserMode: 'pixel' }), 100, 400, 0)!
    g.end(1)
    expect(target.adds).toEqual([])
    expect(target.removes).toEqual([])
  })

  it('pixel mode leaves ink drawn after the rub began', () => {
    const g = startGesture(target, settings({ tool: 'eraser', eraserMode: 'pixel' }), 100, 50, 0)!
    target.board = [line('later01', [0, 100, 200, 100], { t: 10_000, u: 10_000 })]
    g.move(100, 150, 1)
    g.end(2)
    expect(target.removes).toEqual([])
  })

  it('a rubbed-out gap moves with the ink: moving one half leaves the other where it was', () => {
    target.board = [line('aaaaaa1', [0, 100, 200, 100])]
    const rub = startGesture(target, settings({ tool: 'eraser', eraserMode: 'pixel' }), 100, 50, 0)!
    rub.move(100, 150, 1)
    rub.end(2)
    const before = target.board.map(i => itemBounds(i).x).sort((a, b) => a - b)
    const move = startGesture(target, settings({ tool: 'select' }), 180, 100, 3)!
    move.move(180, 300, 4)
    move.end(5)
    const [left, right] = [...target.board].sort((a, b) => itemBounds(a).x - itemBounds(b).x)
    expect(itemBounds(left).x).toBeCloseTo(before[0])
    expect(itemBounds(left).y).toBeLessThan(150)
    expect(itemBounds(right).y).toBeGreaterThan(250)
  })

  it('stroke mode removes whatever it touches, as one undo step', () => {
    target.board = [line('aaaaaa1', [0, 0, 100, 0]), line('bbbbbb1', [0, 50, 100, 50]), line('cccccc1', [0, 200, 100, 200])]
    const g = startGesture(target, settings({ tool: 'eraser', eraserMode: 'stroke' }), 50, 2, 0)!
    expect(target.removes.map(r => r.ids)).toEqual([['aaaaaa1']])
    g.move(50, 48, 1)
    g.end(2)
    expect(target.removes.map(r => r.ids)).toEqual([['aaaaaa1'], ['bbbbbb1']])
    expect(target.removes[0].group).toBe(target.removes[1].group)
    expect(target.board.map(i => i.id)).toEqual(['cccccc1'])
  })

  it('stroke mode catches lines crossed by a fast swipe', () => {
    target.board = [line('vertical', [50, 0, 50, 100])]
    const g = startGesture(target, settings({ tool: 'eraser', eraserMode: 'stroke' }), 0, 50, 0)!
    g.move(100, 50, 1)
    g.end(2)
    expect(target.removes.flatMap(r => r.ids)).toEqual(['vertical'])
  })
})

describe('shapes', () => {
  it('adds the chosen shape from corner to corner', () => {
    const g = startGesture(target, settings({ tool: 'shape', shape: 'ellipse' }), 10, 20, 0)!
    g.move(110, 90, 1)
    expect(g.preview).toMatchObject({ kind: 'shape', shape: 'ellipse', x1: 10, y1: 20, x2: 110, y2: 90 })
    g.end(2)
    expect(target.adds[0].items[0]).toMatchObject({ kind: 'shape', shape: 'ellipse', x1: 10, y1: 20, x2: 110, y2: 90, color: DEFAULT_SETTINGS.colors.shape })
  })

  it('makes squares and circles with shift held', () => {
    const g = startGesture(target, settings({ tool: 'shape', shape: 'rect' }), 0, 0, 0)!
    g.move(100, 40, 1, true)
    g.end(2)
    expect(target.adds[0].items[0]).toMatchObject({ x2: 100, y2: 100 })
  })

  it('ignores a tap', () => {
    const g = startGesture(target, settings({ tool: 'shape' }), 10, 10, 0)!
    g.move(11, 11, 1)
    g.end(2)
    expect(target.adds).toEqual([])
  })
})

describe('stamps', () => {
  it('stamps the chosen stamp where you tap, in its color and size', () => {
    const g = startGesture(target, settings({ tool: 'stamp', stamp: 'heart' }), 120, 80, 0)!
    expect(g.preview).toMatchObject({ kind: 'stamp', stamp: 'heart', x: 120, y: 80 })
    expect(target.adds).toEqual([])
    g.end(1)
    expect(target.adds[0].items[0]).toMatchObject({
      kind: 'stamp', stamp: 'heart', x: 120, y: 80, color: DEFAULT_SETTINGS.colors.stamp, size: DEFAULT_SETTINGS.sizes.stamp,
    })
  })

  it('stays where it was pressed, upright, however the pointer moves before it lifts', () => {
    const g = startGesture(target, settings({ tool: 'stamp', stamp: 'arrow' }), 100, 100, 0)!
    g.move(100, 160, 1)
    g.move(40, 100, 2, true)
    g.end(3)
    expect(target.adds[0].items[0]).toEqual({
      id: expect.any(String), t: expect.any(Number), u: expect.any(Number),
      kind: 'stamp', stamp: 'arrow', x: 100, y: 100, color: DEFAULT_SETTINGS.colors.stamp, size: DEFAULT_SETTINGS.sizes.stamp,
    })
  })

  it('cancel stamps nothing', () => {
    const g = startGesture(target, settings({ tool: 'stamp' }), 0, 0, 0)!
    g.cancel()
    expect(target.adds).toEqual([])
  })
})

describe('laser', () => {
  it('shares its trail but never saves it', () => {
    const g = startGesture(target, settings({ tool: 'laser' }), 0, 0, 0)!
    g.move(10, 10, 5)
    expect(g.takeLive()).toMatchObject({ tool: 'laser', pts: [0, 0, 10, 10] })
    expect(g.preview).toMatchObject({ kind: 'laser', pts: [0, 0, 10, 10], times: [0, 5] })
    g.end(6)
    expect(target.adds).toEqual([])
  })
})

describe('move tool', () => {
  it('drags the topmost item it touches; one undo step when let go', () => {
    const below = line('below01', [0, 0, 100, 0], { t: 1 })
    const above = line('above01', [0, 0, 100, 0], { t: 2 })
    target.board = [below, above]
    const g = startGesture(target, settings({ tool: 'select' }), 50, 0, 0)!
    expect(g.kind).toBe('move')
    expect(g.selection).toEqual(['above01'])
    g.move(60, 10, 1)
    g.move(70, 20, 2)
    expect(target.updates.every(u => !u.before)).toBe(true)
    g.end(3)
    const last = target.updates.at(-1)!
    expect(last.before).toEqual(above)
    expect((last.item as Stroke).pts).toEqual([20, 20, 120, 20])
    // Each new version must win over the previous one.
    const us = target.updates.map(u => u.item.u)
    expect([...us].sort((a, b) => a - b)).toEqual(us)
    expect(new Set(us).size).toBe(us.length)
  })

  it('selects without changing anything on a tap', () => {
    target.board = [line('only001', [0, 0, 100, 0])]
    const g = startGesture(target, settings({ tool: 'select' }), 50, 0, 0)!
    g.end(1)
    expect(g.selection).toEqual(['only001'])
    expect(target.updates).toEqual([])
  })

  it('picks a line a fingertip lands near, which a mouse pointer would miss', () => {
    target.board = [line('only001', [0, 0, 100, 0])]
    expect(startGesture(target, settings({ tool: 'select' }), 50, 20, 0)!.kind).toBe('marquee')
    const g = startGesture(target, settings({ tool: 'select' }), 50, 20, 0, { selection: [], reach: 20 })!
    expect(g.kind).toBe('move')
    expect(g.selection).toEqual(['only001'])
  })

  it('picks the line right under a fingertip before one on top that is only near it', () => {
    target.board = [line('under01', [0, 14, 100, 14], { t: 1 }), line('ontop01', [0, 0, 100, 0], { t: 2 })]
    const g = startGesture(target, settings({ tool: 'select' }), 50, 12, 0, { selection: [], reach: 20 })!
    expect(g.selection).toEqual(['under01'])
  })

  it('selects nothing with a tap on empty paper', () => {
    target.board = [line('only001', [0, 0, 100, 0])]
    const g = startGesture(target, settings({ tool: 'select' }), 500, 500, 0, { selection: ['only001'] })!
    g.end(1)
    expect(g.selection).toEqual([])
  })

  it('drags a box on empty paper to select everything it touches', () => {
    target.board = [line('in00001', [110, 110, 150, 150]), line('out0001', [600, 600, 650, 650]), newStickyAt('stk0001', 180, 180)]
    const g = startGesture(target, settings({ tool: 'select' }), 100, 100, 0)!
    expect(g.kind).toBe('marquee')
    g.move(300, 300, 1)
    expect(g.preview).toEqual({ kind: 'marquee', x1: 100, y1: 100, x2: 300, y2: 300 })
    g.end(2)
    expect(g.selection.sort()).toEqual(['in00001', 'stk0001'])
    expect(target.updates).toEqual([])
  })

  it('adds to the selection with shift held', () => {
    target.board = [line('a000001', [110, 110, 150, 150]), line('b000001', [600, 600, 650, 650])]
    const box = startGesture(target, settings({ tool: 'select' }), 550, 550, 0, { selection: ['a000001'], shift: true })!
    box.move(700, 700, 1)
    box.end(2)
    expect(box.selection.sort()).toEqual(['a000001', 'b000001'])
    // Shift-tapping a selected item takes it out again.
    const tap = startGesture(target, settings({ tool: 'select' }), 130, 130, 3, { selection: ['a000001', 'b000001'], shift: true })!
    tap.end(4)
    expect(tap.selection).toEqual(['b000001'])
  })

  it('drags the whole selection when you press on one of its items, as one undo step', () => {
    target.board = [line('a000001', [100, 100, 200, 100]), line('b000001', [100, 300, 200, 300]), line('c000001', [500, 500, 600, 500])]
    const g = startGesture(target, settings({ tool: 'select' }), 150, 100, 0, { selection: ['a000001', 'b000001'] })!
    expect(g.selection).toEqual(['a000001', 'b000001'])
    g.move(160, 120, 1)
    g.end(2)
    const final = target.updates.filter(u => u.before)
    expect(final.map(u => u.item.id).sort()).toEqual(['a000001', 'b000001'])
    expect(new Set(final.map(u => u.group)).size).toBe(1)
    expect(final[0].group).toBeTruthy()
    const moved = (id: string) => (target.board.find(i => i.id === id) as Stroke).pts
    expect(moved('a000001')).toEqual([110, 120, 210, 120])
    expect(moved('b000001')).toEqual([110, 320, 210, 320])
    expect(moved('c000001')).toEqual([500, 500, 600, 500])
  })

  it('drags a group that holds a sticky note when the note is pressed', () => {
    target.board = [line('a000001', [100, 100, 200, 100]), newStickyAt('stk0001', 400, 400)]
    const g = startGesture(target, settings({ tool: 'select' }), 450, 450, 0, { selection: ['a000001', 'stk0001'], on: 'stk0001' })!
    g.move(460, 450, 1)
    g.end(2)
    expect(target.board.find(i => i.id === 'stk0001')).toMatchObject({ x: 410, y: 400 })
    expect((target.board.find(i => i.id === 'a000001') as Stroke).pts).toEqual([110, 100, 210, 100])
  })

  it('drags the selection by the empty space inside its box', () => {
    target.board = [line('a000001', [100, 100, 200, 100]), line('b000001', [100, 300, 200, 300])]
    const g = startGesture(target, settings({ tool: 'select' }), 150, 200, 0, { selection: ['a000001', 'b000001'] })!
    expect(g.kind).toBe('move')
  })

  it('pressing an item outside the selection selects just that one', () => {
    target.board = [line('a000001', [100, 100, 200, 100]), line('b000001', [100, 300, 200, 300])]
    const g = startGesture(target, settings({ tool: 'select' }), 150, 300, 0, { selection: ['a000001'] })!
    expect(g.selection).toEqual(['b000001'])
  })

  it('resizes the selection from a corner, keeping the opposite corner still', () => {
    target.board = [line('a000001', [100, 100, 200, 200], { size: 1 })]
    // The box is 99.5…200.5 both ways; pull its bottom-right corner out to twice the size.
    const g = startGesture(target, settings({ tool: 'select' }), 200.5, 200.5, 0, { selection: ['a000001'], handle: 'se' })!
    expect(g.kind).toBe('scale')
    g.move(301.5, 301.5, 1)
    g.end(2)
    const s = target.board[0] as Stroke
    // Twice as far from the corner that stayed still (99.5, 99.5).
    expect(s.pts).toEqual([100.5, 100.5, 300.5, 300.5])
    expect(s.size).toBe(2)
    expect(target.updates.at(-1)!.before).toEqual(line('a000001', [100, 100, 200, 200], { size: 1 }))
  })

  it('never resizes the selection off the page or down to nothing', () => {
    target.board = [line('a000001', [100, 100, 200, 200])]
    const g = startGesture(target, settings({ tool: 'select' }), 202, 202, 0, { selection: ['a000001'], handle: 'se' })!
    g.move(5000, 5000, 1)
    expect(Math.max(...(target.board[0] as Stroke).pts)).toBeLessThanOrEqual(PAGE_HEIGHT)
    g.move(-5000, -5000, 2)
    expect(itemBounds(target.board[0]).w).toBeGreaterThan(5)
  })

  it('turns the selection around its middle with the rotate handle', () => {
    target.board = [line('a000001', [100, 150, 200, 150], { size: 1 })]
    // Middle (150, 150); the handle sits above it. Drag it round to the right: a quarter turn.
    const g = startGesture(target, settings({ tool: 'select' }), 150, 100, 0, { selection: ['a000001'], handle: 'rotate' })!
    expect(g.kind).toBe('rotate')
    g.move(250, 150, 1)
    expect(g.box).toMatchObject({ angle: Math.PI / 2 })
    g.end(2)
    expect((target.board[0] as Stroke).pts.map(Math.round)).toEqual([150, 100, 150, 200])
  })

  it('keeps a turned selection on the page when it fits', () => {
    // A wide line near the top: stood on end around its middle it would poke out above the page.
    target.board = [line('a000001', [100, 40, 500, 40], { size: 1 })]
    const g = startGesture(target, settings({ tool: 'select' }), 300, 0, 0, { selection: ['a000001'], handle: 'rotate' })!
    g.move(400, 40, 1)
    g.end(2)
    const b = itemBounds(target.board[0])
    expect(b.y).toBeGreaterThanOrEqual(0)
    expect(b.h).toBeGreaterThan(390)
    expect(b.x + b.w / 2).toBeCloseTo(300, 0)
  })

  it('snaps to upright when turned close to it', () => {
    target.board = [line('a000001', [100, 150, 200, 150], { size: 1 })]
    const g = startGesture(target, settings({ tool: 'select' }), 150, 100, 0, { selection: ['a000001'], handle: 'rotate' })!
    g.move(153, 50, 1) // a couple of degrees off
    g.end(2)
    expect(target.board[0]).toEqual(line('a000001', [100, 150, 200, 150], { size: 1, u: target.board[0].u }))
  })

  it('cancel puts everything back', () => {
    target.board = [line('a000001', [100, 100, 200, 100])]
    const g = startGesture(target, settings({ tool: 'select' }), 150, 100, 0)!
    g.move(300, 300, 1)
    g.cancel()
    expect((target.board[0] as Stroke).pts).toEqual([100, 100, 200, 100])
  })

  it('keeps items on the page', () => {
    target.board = [line('edge001', [1000, 10, 1090, 10])]
    const g = startGesture(target, settings({ tool: 'select' }), 1050, 10, 0)!
    g.move(1500, 10, 1)
    g.end(2)
    const pts = (target.updates.at(-1)!.item as Stroke).pts
    expect(Math.max(pts[0], pts[2])).toBeLessThanOrEqual(PAGE_WIDTH)
  })
})

describe('pen shape snapping', () => {
  const circlePts = Array.from({ length: 61 }, (_, i) => [300 + 100 * Math.cos((i / 60) * Math.PI * 2), 300 + 100 * Math.sin((i / 60) * Math.PI * 2)])

  it('turns a rough circle into a circle when the pen is held still at the end', () => {
    const g = startGesture(target, settings({ tool: 'pen', snapShapes: true }), circlePts[0][0], circlePts[0][1], 0)!
    circlePts.slice(1).forEach(([x, y], i) => g.move(x, y, i * 10))
    expect(g.hold!(700)).toBe(false) // not held long enough yet
    expect(g.hold!(610 + HOLD_MS)).toBe(true)
    expect(g.preview).toMatchObject({ kind: 'shape', shape: 'ellipse' })
    g.end(2000)
    const [shape] = target.adds[0].items as Shape[]
    expect(shape).toMatchObject({ kind: 'shape', shape: 'ellipse', color: DEFAULT_SETTINGS.colors.pen, size: DEFAULT_SETTINGS.sizes.pen })
    expect(shape.filled).toBeUndefined()
  })

  it('uses the stroke’s id for the shape, so it replaces the ink others saw being drawn', () => {
    const g = startGesture(target, settings({ tool: 'pen', snapShapes: true }), circlePts[0][0], circlePts[0][1], 0)!
    circlePts.slice(1).forEach(([x, y], i) => g.move(x, y, i * 10))
    const live = g.takeLive()!
    g.hold!(5000)
    g.end(5001)
    expect(target.adds[0].items[0].id).toBe(live.id)
  })

  it('goes back to ink if the pen moves on after snapping', () => {
    const g = startGesture(target, settings({ tool: 'pen', snapShapes: true }), circlePts[0][0], circlePts[0][1], 0)!
    circlePts.slice(1).forEach(([x, y], i) => g.move(x, y, i * 10))
    g.hold!(5000)
    g.move(500, 500, 5100)
    expect(g.preview).toMatchObject({ kind: 'ink' })
    g.end(5200)
    expect(target.adds[0].items[0].kind).toBe('stroke')
  })

  it('never snaps when snapping is off (the default)', () => {
    expect(DEFAULT_SETTINGS.snapShapes).toBe(false)
    const g = startGesture(target, settings({ tool: 'pen' }), circlePts[0][0], circlePts[0][1], 0)!
    circlePts.slice(1).forEach(([x, y], i) => g.move(x, y, i * 10))
    expect(g.hold?.(5000) ?? false).toBe(false)
    g.end(5001)
    expect(target.adds[0].items[0].kind).toBe('stroke')
  })

  it('keeps a scribble as it was drawn', () => {
    const g = startGesture(target, settings({ tool: 'pen', snapShapes: true }), 100, 100, 0)!
    ;[[200, 300], [300, 100], [400, 300]].forEach(([x, y], i) => g.move(x, y, i))
    expect(g.hold!(5000)).toBe(false)
    g.end(5001)
    expect(target.adds[0].items[0].kind).toBe('stroke')
  })

  it('never snaps the highlighter', () => {
    const g = startGesture(target, settings({ tool: 'highlighter', snapShapes: true }), circlePts[0][0], circlePts[0][1], 0)!
    circlePts.slice(1).forEach(([x, y], i) => g.move(x, y, i * 10))
    expect(g.hold?.(5000) ?? false).toBe(false)
  })
})

describe('shape fill', () => {
  it('fills new rectangles and circles when the fill is on, never lines', () => {
    for (const shape of ['rect', 'ellipse', 'line'] as const) {
      target = new FakeTarget()
      const g = startGesture(target, settings({ tool: 'shape', shape, shapeFill: true }), 10, 10, 0)!
      g.move(100, 80, 1)
      if (shape !== 'line') expect(g.preview).toMatchObject({ filled: true })
      g.end(2)
      expect((target.adds[0].items[0] as Shape).filled).toBe(shape === 'line' ? undefined : true)
    }
  })
})

describe('helpers', () => {
  it('translateItem moves every kind', () => {
    expect((translateItem(line('a00001', [0, 0, 1, 1]), 5, 6) as Stroke).pts).toEqual([5, 6, 6, 7])
    const shape: Shape = { id: 'shape01', t: 1, u: 1, kind: 'shape', shape: 'rect', color: '#000000', size: 2, x1: 0, y1: 0, x2: 10, y2: 10 }
    expect(translateItem(shape, 1, 2)).toMatchObject({ x1: 1, y1: 2, x2: 11, y2: 12 })
    expect(translateItem(newSticky(100, 100, '#FFE066', 1), 10, 0)).toMatchObject({ x: 100 - STICKY_SIZE / 2 + 10 })
    const stamp: Stamp = { id: 'stamp01', t: 1, u: 1, kind: 'stamp', stamp: 'x', color: '#000000', size: 40, x: 50, y: 50 }
    expect(translateItem(stamp, 5, -5)).toMatchObject({ x: 55, y: 45 })
  })

  it('itemBounds includes the line width', () => {
    expect(itemBounds(line('a00001', [10, 10, 20, 30], { size: 4 }))).toEqual({ x: 8, y: 8, w: 14, h: 24 })
  })

  it('newSticky is centered where you tap, inside the page, slightly tilted', () => {
    const s = newSticky(5, PAGE_HEIGHT, '#5DD0A8', 42)
    expect(s.x).toBeGreaterThanOrEqual(0)
    expect(s.y + STICKY_SIZE).toBeLessThanOrEqual(PAGE_HEIGHT)
    expect(Math.abs(s.rot)).toBeLessThanOrEqual(3)
    expect(s).toMatchObject({ kind: 'sticky', t: 42, u: 42, text: '', color: '#5DD0A8' })
  })

  it('the default sticky color is one of the sticky colors', () => {
    expect(STICKY_COLORS.map(c => c.value)).toContain(DEFAULT_SETTINGS.stickyColor)
  })

  it('newText starts empty with the text color and size', () => {
    expect(newText(100, 200, '#2A2118', 28, 7)).toMatchObject({ kind: 'text', x: 100, y: 200, color: '#2A2118', size: 28, text: '', t: 7 })
  })
})
