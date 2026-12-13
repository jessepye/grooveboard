// Shared by the components (kept apart so component files only export components).

import type { SizeTool, Tool } from '../drawing/gestures'

/** Shown in two rows of six (`.gb-swatches`): each column is a family, the strong color
 * above (good for writing) and the light one below (good for highlighting and filling). */
export const COLORS = [
  { name: 'Ink', value: '#2A2118' },
  { name: 'Tomato', value: '#F25B3A' },
  { name: 'Mango', value: '#FFB23F' },
  { name: 'Forest', value: '#2F8A57' },
  { name: 'Navy', value: '#2F5DA8' },
  { name: 'Grape', value: '#8B6CD9' },
  { name: 'Stone', value: '#9A938A' },
  { name: 'Bubblegum', value: '#F08AB8' },
  { name: 'Lemon', value: '#F8E16C' },
  { name: 'Mint', value: '#5DD0A8' },
  { name: 'Sky', value: '#4FB3E8' },
  { name: 'Lavender', value: '#C9A8F0' },
]

/** What each tool's size slider goes from and to, in page units (the page is 1100 × 850).
 * A stamp's size is its width: past 50 a stamp stops marking something and starts
 * covering the page. */
export const SIZE_RANGE: Record<SizeTool, [number, number]> = {
  pen: [1, 20], highlighter: [2, 20], eraser: [2, 30], shape: [1, 20], text: [12, 72], stamp: [16, 50],
}

export const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: 'select', label: 'Move', key: 'V' },
  { id: 'pen', label: 'Pen', key: 'P' },
  { id: 'highlighter', label: 'Highlighter', key: 'H' },
  { id: 'eraser', label: 'Eraser', key: 'E' },
  { id: 'sticky', label: 'Sticky note', key: 'S' },
  { id: 'text', label: 'Text', key: 'T' },
  { id: 'shape', label: 'Shape', key: 'R' },
  { id: 'stamp', label: 'Stamp', key: 'M' },
  { id: 'laser', label: 'Laser pointer', key: 'L' },
]


export function timeAgo(at: number, now = Date.now()) {
  const s = Math.max(0, (now - at) / 1000)
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`
  return new Date(at).toLocaleDateString()
}

/** "12 January", the way people say a date. */
export const longDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })
