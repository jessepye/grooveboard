import { beforeEach, describe, expect, it, vi } from 'vitest'
import { boardIdFromPath, boardPath, currentRoute } from './route'
import { creatorKeys } from './creatorKeys'
import { loadPrefs, savePrefs, rememberBoard, recentBoards, forgetBoard } from './prefs'
import { History } from './history'
import { distToSegment, hitItem, appendPoint, roundCoord } from './geometry'
import { Pointers } from './pointers'
import type { Shape, Stroke } from '@grooveboard/shared'

const BOARD = '6f1d3c2a-5b4e-4f7a-9c8d-0e1f2a3b4c5d'

describe('route', () => {
  it('reads a short board id at the top of the site, however it was typed', () => {
    for (const path of ['/k7m-x4tn-p2q', '/k7m-x4tn-p2q/', '/K7MX4TNP2Q', '/b/k7m-x4tn-p2q']) {
      expect(boardIdFromPath(path)).toBe('k7mx4tnp2q')
    }
    expect(boardPath('k7mx4tnp2q')).toBe('/k7m-x4tn-p2q')
    window.history.replaceState(null, '', '/K7MX4TNP2Q')
    expect(currentRoute()).toEqual({ kind: 'board', id: 'k7mx4tnp2q' })
    expect(window.location.pathname).toBe('/k7m-x4tn-p2q')
  })

  it('reads an older board id from /b/<uuid>', () => {
    expect(boardIdFromPath(`/b/${BOARD}`)).toBe(BOARD)
    expect(boardIdFromPath(`/b/${BOARD}/`)).toBe(BOARD)
  })

  it('has no board for the home path or a malformed id', () => {
    expect(boardIdFromPath('/')).toBeNull()
    expect(boardIdFromPath('/b/42')).toBeNull()
    expect(boardIdFromPath('/elsewhere')).toBeNull()
  })

  it('builds the path for a board', () => {
    expect(boardPath(BOARD)).toBe(`/b/${BOARD}`)
  })

  it('shows the landing page at /', () => {
    window.history.replaceState(null, '', '/')
    expect(currentRoute()).toEqual({ kind: 'home' })
  })

  it('says there is no board at addresses that cannot be one', () => {
    for (const path of ['/elsewhere', '/b/42', '/k7m-x4tn-p2', '/k7m-x4tn-p20']) {
      window.history.replaceState(null, '', path)
      expect(currentRoute()).toEqual({ kind: 'nowhere' })
      expect(window.location.pathname).toBe(path)
    }
  })

  it('opens the board in the address', () => {
    window.history.replaceState(null, '', `/b/${BOARD}`)
    expect(currentRoute()).toEqual({ kind: 'board', id: BOARD })
  })

  it('starts a board at /new, and puts its address in place of /new', () => {
    window.history.replaceState(null, '', '/new')
    const route = currentRoute()
    expect(route.kind).toBe('board')
    const id = route.kind === 'board' ? route.id : ''
    expect(window.location.pathname).toBe(boardPath(id))
    expect(window.location.pathname).toMatch(/^\/\w{3}-\w{4}-\w{3}$/)
    expect(boardIdFromPath(window.location.pathname)).toBe(id)
    // Reading it again (a re-render, going back) doesn't start another one.
    expect(currentRoute()).toEqual({ kind: 'board', id })
  })
})

describe('creator keys', () => {
  it('keeps a new board’s key while the page is open when storage is blocked', () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    try {
      const key = creatorKeys.make('k7mx4tnp2q')
      expect(creatorKeys.get('k7mx4tnp2q')).toBe(key)
      creatorKeys.drop(['k7mx4tnp2q'])
      expect(creatorKeys.get('k7mx4tnp2q')).toBeUndefined()
    } finally {
      blocked.mockRestore()
    }
  })
})

describe('prefs', () => {
  beforeEach(() => localStorage.clear())

  it('makes up a friendly identity once and keeps it', () => {
    const first = loadPrefs()
    expect(first.name).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/)
    expect(loadPrefs().name).toBe(first.name)
    expect(loadPrefs().color).toBe(first.color)
  })

  it('saves settings', () => {
    expect(loadPrefs().snapShapes).toBe(false) // off until turned on
    savePrefs({ ...loadPrefs(), theme: 'ocean', toolbarSide: 'left', snapShapes: true })
    expect(loadPrefs()).toMatchObject({ theme: 'ocean', toolbarSide: 'left', snapShapes: true })
  })

  it('puts the toolbar where it fits best until you pick a side', () => {
    expect(loadPrefs().toolbarSide).toBe('auto')
    savePrefs({ ...loadPrefs(), toolbarSide: 'right' })
    expect(loadPrefs().toolbarSide).toBe('right')
    savePrefs({ ...loadPrefs(), toolbarSide: 'auto' })
    expect(loadPrefs().toolbarSide).toBe('auto')
  })

  it('keeps a side picked before "auto" existed, but not the old default', () => {
    // The old setting was saved as 'left' from the first visit, picked or not.
    const old = (toolbar: string) => localStorage.setItem('grooveboard:prefs', JSON.stringify({ name: 'Happy Otter', color: '#F25B3A', toolbar }))
    old('left')
    expect(loadPrefs().toolbarSide).toBe('auto')
    old('bottom')
    expect(loadPrefs().toolbarSide).toBe('bottom')
    expect(JSON.parse(localStorage.getItem('grooveboard:prefs')!)).not.toHaveProperty('toolbar')
    old('sideways')
    expect(loadPrefs().toolbarSide).toBe('auto')
  })

  it('survives garbage in storage', () => {
    localStorage.setItem('grooveboard:prefs', '{not json')
    expect(loadPrefs().theme).toBe('sunny')
    localStorage.setItem('grooveboard:prefs', JSON.stringify({ theme: 'plaid', name: 'Evil Name' }))
    expect(loadPrefs().theme).toBe('sunny')
    expect(loadPrefs().name).not.toBe('Evil Name')
  })

  it('remembers recent boards, newest first, without duplicates', () => {
    rememberBoard({ id: 'a', title: 'A', openedAt: 1 })
    rememberBoard({ id: 'b', title: 'B', openedAt: 2 })
    rememberBoard({ id: 'a', title: 'A renamed', openedAt: 3 })
    expect(recentBoards()).toEqual([
      { id: 'a', title: 'A renamed', openedAt: 3 },
      { id: 'b', title: 'B', openedAt: 2 },
    ])
    forgetBoard('b')
    expect(recentBoards().map(b => b.id)).toEqual(['a'])
  })

  it('keeps at most 50 recent boards', () => {
    for (let i = 0; i < 60; i++) rememberBoard({ id: `b${i}`, title: '', openedAt: i })
    expect(recentBoards()).toHaveLength(50)
    expect(recentBoards()[0].id).toBe('b59')
  })
})

describe('History (per-person undo)', () => {
  const entry = (n: number, group?: string) => ({ undo: [`undo${n}`], redo: [`redo${n}`], group })

  it('undoes and redoes in order', () => {
    const h = new History<string>()
    h.push(entry(1))
    h.push(entry(2))
    expect(h.undo()).toEqual(['undo2'])
    expect(h.undo()).toEqual(['undo1'])
    expect(h.undo()).toBeUndefined()
    expect(h.redo()).toEqual(['redo1'])
    expect(h.canUndo).toBe(true)
    expect(h.canRedo).toBe(true)
  })

  it('forgets the redo stack after a new change', () => {
    const h = new History<string>()
    h.push(entry(1))
    h.undo()
    h.push(entry(2))
    expect(h.canRedo).toBe(false)
  })

  it('merges a gesture into one step: undone in reverse, redone in order', () => {
    const h = new History<string>()
    h.push(entry(1, 'drag'))
    h.push(entry(2, 'drag'))
    h.push(entry(3, 'other'))
    expect(h.undo()).toEqual(['undo3'])
    expect(h.undo()).toEqual(['undo2', 'undo1'])
    expect(h.redo()).toEqual(['redo1', 'redo2'])
  })

  it('keeps the last 100 steps', () => {
    const h = new History<string>()
    for (let i = 0; i < 120; i++) h.push(entry(i))
    let n = 0
    while (h.undo()) n++
    expect(n).toBe(100)
  })
})

describe('geometry', () => {
  it('measures distance to a segment, clamped to its ends', () => {
    expect(distToSegment(5, 5, 0, 0, 10, 0)).toBe(5)
    expect(distToSegment(-3, 4, 0, 0, 10, 0)).toBe(5)
    expect(distToSegment(3, 4, 0, 0, 0, 0)).toBe(5)
  })

  const stroke = (pts: number[], over: Partial<Stroke> = {}): Stroke => ({
    kind: 'stroke', id: 'sssssss1', t: 1, u: 1, tool: 'pen', color: '#000000', size: 4, pts, ...over,
  })
  const shape = (over: Partial<Shape>): Shape => ({
    kind: 'shape', id: 'shape001', t: 1, u: 1, shape: 'rect', color: '#000000', size: 4, x1: 0, y1: 0, x2: 100, y2: 50, ...over,
  })

  it('hits a stroke near its line, counting its width', () => {
    const s = stroke([0, 0, 100, 0], { size: 10 })
    expect(hitItem(s, 50, 12, 8)).toBe(true) // 12 ≤ 8 + 5
    expect(hitItem(s, 50, 20, 8)).toBe(false)
    expect(hitItem(stroke([10, 10]), 12, 12, 2)).toBe(true) // a dot
  })

  it('hits a rectangle on its outline, not in its middle', () => {
    expect(hitItem(shape({}), 50, 0, 4)).toBe(true)
    expect(hitItem(shape({}), 100, 25, 4)).toBe(true)
    expect(hitItem(shape({}), 50, 25, 4)).toBe(false)
  })

  it('hits an ellipse on its outline', () => {
    const e = shape({ shape: 'ellipse', x1: 0, y1: 0, x2: 100, y2: 100 })
    expect(hitItem(e, 100, 50, 4)).toBe(true)
    expect(hitItem(e, 50, 50, 4)).toBe(false)
  })

  it('hits lines and arrows along their length', () => {
    expect(hitItem(shape({ shape: 'line', x1: 0, y1: 0, x2: 100, y2: 100 }), 50, 50, 4)).toBe(true)
    expect(hitItem(shape({ shape: 'arrow', x1: 0, y1: 0, x2: 100, y2: 100 }), 90, 10, 4)).toBe(false)
  })

  it('adds a point only when it moved far enough, rounded to a tenth', () => {
    const pts = [10, 10]
    expect(appendPoint(pts, 10.2, 10.1, 1)).toBe(false)
    expect(appendPoint(pts, 12.345, 10, 1)).toBe(true)
    expect(pts).toEqual([10, 10, 12.3, 10])
    expect(roundCoord(1.25)).toBe(1.3)
  })
})

describe('pointers', () => {
  const touch = (pointerId: number, isPrimary = false) => ({ pointerId, pointerType: 'touch', isPrimary })
  const pen = { pointerId: 9, pointerType: 'pen' }

  it('tells a pinch, a resting hand and a finger after a stylus from a finger that draws', () => {
    const p = new Pointers()
    p.down(touch(1, true))
    expect(p.pans(touch(1))).toBe(false) // one finger draws
    p.down(touch(2))
    expect(p.touches).toBe(2)
    expect(p.pans(touch(2))).toBe(true) // a second finger pinches
    p.up(touch(2))
    p.up(touch(1))
    p.down(pen)
    expect(p.penDown).toBe(true)
    p.down(touch(3, true))
    expect(p.pans(touch(3))).toBe(true) // a hand resting while the pen draws
    p.up(pen)
    p.up(touch(3))
    expect(p.penDown).toBe(false)
    expect(p.pans(touch(4, true))).toBe(true) // fingers only move the view after a stylus
    expect(p.pans({ pointerId: 1, pointerType: 'mouse' })).toBe(false)
  })

  it('forgets fingers that were lifted unseen once a new touch begins', () => {
    const p = new Pointers()
    p.down(touch(1, true))
    p.down(touch(2))
    p.down(touch(3, true))
    expect(p.touches).toBe(1)
  })

  it('follows the pointers on the window before what they land on hears of them', () => {
    const p = new Pointers()
    const stop = p.listen(window)
    let seen = -1
    const onDown = () => (seen = p.touches)
    document.body.addEventListener('pointerdown', onDown)
    const fire = (type: string, init: PointerEventInit) => document.body.dispatchEvent(new PointerEvent(type, { bubbles: true, ...init }))
    fire('pointerdown', { pointerId: 1, pointerType: 'touch', isPrimary: true })
    expect(seen).toBe(1)
    fire('pointercancel', { pointerId: 1, pointerType: 'touch' })
    expect(p.touches).toBe(0)
    stop()
    fire('pointerdown', { pointerId: 2, pointerType: 'pen' })
    expect(p.penDown).toBe(false)
    document.body.removeEventListener('pointerdown', onDown)
  })
})
