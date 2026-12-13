import { describe, expect, it } from 'vitest'
import { anchorScroll, clampZoom, fitScale, floatingInsets, MAX_ZOOM, panPadding, pinchZoom, roomiestSide } from './zoom'

const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })

describe('floatingInsets', () => {
  // A phone, folded: 400×800, toolbar down the left, top bar and bottom controls.
  const wrap = rect(0, 0, 400, 800)
  const topbar = rect(12, 12, 388, 50)
  const bottom = [rect(12, 740, 160, 780), rect(200, 740, 388, 780)]

  it('keeps the page clear of a toolbar on the left, and of the top and bottom bars', () => {
    const toolbar = rect(16, 200, 80, 600)
    expect(floatingInsets(wrap, { toolbar, position: 'left', topbar, bottom, gap: 10 }))
      .toEqual({ left: 90, right: 10, top: 60, bottom: 70 })
  })

  it('reserves room on the side the toolbar is on', () => {
    expect(floatingInsets(wrap, { toolbar: rect(320, 200, 384, 600), position: 'right', topbar, bottom, gap: 10 }))
      .toMatchObject({ left: 10, right: 90 })
    expect(floatingInsets(wrap, { toolbar: rect(20, 660, 380, 716), position: 'bottom', topbar, bottom, gap: 10 }))
      .toMatchObject({ left: 10, right: 10, bottom: 150 })
    expect(floatingInsets(wrap, { toolbar: rect(20, 60, 380, 116), position: 'top', topbar, bottom, gap: 10 }))
      .toMatchObject({ top: 126 })
  })

  it('is just the gap when nothing floats over the board', () => {
    expect(floatingInsets(wrap, { position: 'left', bottom: [], gap: 10 })).toEqual({ left: 10, right: 10, top: 10, bottom: 10 })
  })

  it('measures from the board, wherever it sits on screen', () => {
    const offset = rect(100, 50, 500, 850)
    expect(floatingInsets(offset, { toolbar: rect(116, 250, 180, 650), position: 'left', topbar: rect(112, 62, 488, 100), bottom: [], gap: 10 }))
      .toEqual({ left: 90, right: 10, top: 60, bottom: 10 })
  })
})

describe('fitScale', () => {
  it('fits the page (1100×850) in what is left after the insets', () => {
    const s = fitScale(1200, 2000, { left: 100, right: 0, top: 0, bottom: 0 })
    expect(s).toBeCloseTo(1)
  })

  it('is limited by height when that is tighter', () => {
    expect(fitScale(4000, 425 + 40, { left: 0, right: 0, top: 20, bottom: 20 })).toBeCloseTo(0.5)
  })

  it('never fits larger than the most you can zoom in, or vanishingly small', () => {
    expect(fitScale(10000, 10000, { left: 0, right: 0, top: 0, bottom: 0 })).toBe(MAX_ZOOM)
    expect(fitScale(50, 50, { left: 40, right: 40, top: 40, bottom: 40 })).toBeGreaterThan(0)
  })
})

describe('roomiestSide', () => {
  // Measured in Chromium: the dock is 483×58; the top bar reaches 50px down (94 in two
  // rows, on a phone), the page controls 60px up.
  const room = (width: number, height: number, top = 50) => ({ width, height, top, bottom: 60, length: 483, thickness: 58 })

  it('puts the tools down the left on wide screens: laptops, Chromebooks, iPads held sideways', () => {
    expect(roomiestSide(room(1280, 800))).toBe('left')
    expect(roomiestSide(room(1366, 657))).toBe('left')
    expect(roomiestSide(room(1024, 768))).toBe('left')
  })

  it('puts them along the bottom on a tablet held upright, where the page is then wider', () => {
    expect(roomiestSide(room(768, 1024))).toBe('bottom')
    expect(roomiestSide(room(834, 1194))).toBe('bottom')
    expect(roomiestSide(room(600, 960, 94))).toBe('bottom')
  })

  it('keeps them down the left on an upright phone, too narrow for the row of tools', () => {
    expect(roomiestSide(room(390, 664, 94))).toBe('left')
    // Too short for the column as well: the side where more of it shows.
    expect(roomiestSide(room(320, 568, 94))).toBe('left')
  })

  it('puts them along the bottom on a phone held sideways, too short for the column', () => {
    expect(roomiestSide(room(844, 390))).toBe('bottom')
    expect(roomiestSide(room(1280, 560))).toBe('bottom')
  })

  it('stays put unless the other side gives the page noticeably more room', () => {
    // 900×828: along the bottom the page is 2% bigger than down the left (0.744, 0.729).
    expect(roomiestSide(room(900, 828), 'left')).toBe('left')
    expect(roomiestSide(room(900, 828), 'bottom')).toBe('bottom')
    // 900×804: down the left it's 2% bigger (0.729, 0.715).
    expect(roomiestSide(room(900, 804), 'bottom')).toBe('bottom')
    expect(roomiestSide(room(900, 804), 'left')).toBe('left')
    // Further out, it moves.
    expect(roomiestSide(room(768, 1024), 'left')).toBe('bottom')
    expect(roomiestSide(room(1024, 768), 'bottom')).toBe('left')
  })
})

describe('clampZoom', () => {
  it('can zoom in up to 200%, and out no further than fit', () => {
    expect(MAX_ZOOM).toBe(2)
    expect(clampZoom(5, 0.4)).toBe(2)
    expect(clampZoom(0.1, 0.4)).toBe(0.4)
    expect(clampZoom(1.2, 0.4)).toBe(1.2)
  })

  it('sticks to fit when fit is already as big as zoom goes', () => {
    expect(clampZoom(1, 2)).toBe(2)
  })
})

describe('pinchZoom', () => {
  it('scales with the distance between the fingers, within limits', () => {
    expect(pinchZoom(0.5, 100, 200, 0.4)).toBeCloseTo(1)
    expect(pinchZoom(0.5, 100, 20, 0.4)).toBe(0.4)
    expect(pinchZoom(1.5, 100, 400, 0.4)).toBe(2)
  })
})

describe('anchorScroll', () => {
  it('scrolls so the same spot on the page stays under the fingers', () => {
    // The page starts 50px from the left at the new scale; page x 100 at scale 2 is
    // 250px in, and should be at 130: scroll 120 further.
    expect(anchorScroll(10, 50, 100, 2, 130)).toBe(130)
  })
})

describe('panPadding', () => {
  const insets = { left: 90, right: 10, top: 60, bottom: 70 }

  it('leaves just room for the controls at fit, so the fitted page does not move', () => {
    expect(panPadding(insets, 400, 800, false)).toEqual(insets)
  })

  it('lets a zoomed-in page be panned until a quarter of the board is margin', () => {
    expect(panPadding(insets, 400, 800, true)).toEqual({ left: 100, right: 100, top: 200, bottom: 200 })
  })

  it('never leaves less room than the controls need', () => {
    expect(panPadding({ left: 300, right: 10, top: 10, bottom: 10 }, 400, 800, true)).toMatchObject({ left: 300, right: 100 })
  })
})
