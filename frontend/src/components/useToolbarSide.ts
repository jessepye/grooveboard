// Where the toolbar goes. A side picked in Settings stays put. On 'auto' (the default)
// it goes where the page gets the most room: decided before the board is first drawn,
// and again whenever the window changes shape, as when a tablet or phone is turned.

import { useLayoutEffect, useState, type RefObject } from 'react'
import type { ToolbarPosition, ToolbarSetting } from '../lib/prefs'
import { roomiestSide } from '../lib/zoom'

export function useToolbarSide(wrapRef: RefObject<HTMLDivElement | null>, setting: ToolbarSetting): ToolbarPosition {
  const [auto, setAuto] = useState<'left' | 'bottom'>('left')

  useLayoutEffect(() => {
    if (setting !== 'auto') return
    const wrap = wrapRef.current
    const board = wrap?.parentElement
    if (!wrap || !board) return
    const decide = () => {
      const r = wrap.getBoundingClientRect()
      const dock = board.querySelector<HTMLElement>('.gb-toolbar')
      const tools = dock?.querySelector('.gb-toolbar-tools')
      if (!r.width || !r.height || !dock || !tools) return
      // The tools' scroll size: on a narrow screen they scroll, and the dock's box is cut short.
      const length = Math.max(tools.scrollWidth, tools.scrollHeight)
      const thickness = Math.min(dock.offsetWidth, dock.offsetHeight)
      if (!length || !thickness) return
      const topbar = board.querySelector('.gb-topbar')?.getBoundingClientRect()
      const controls = ['.gb-pagenav', '.gb-zoom'].flatMap(sel => board.querySelector(sel)?.getBoundingClientRect() ?? [])
      const room = {
        width: r.width,
        height: r.height,
        top: topbar ? Math.max(0, topbar.bottom - r.top) : 0,
        bottom: controls.length ? Math.max(0, r.bottom - Math.min(...controls.map(c => c.top))) : 0,
        length,
        thickness,
      }
      setAuto(current => roomiestSide(room, current))
    }
    decide()
    // Turning the screen resizes the window. Only that: the dock moving doesn't, so a
    // move never sets off another.
    window.addEventListener('resize', decide)
    return () => window.removeEventListener('resize', decide)
  }, [wrapRef, setting])

  return setting === 'auto' ? auto : setting
}
