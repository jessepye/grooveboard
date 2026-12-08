// Shared by the components (kept apart so component files only export components).

import type { Tool } from '../drawing/gestures'

export const COLORS = [
  { name: 'Ink', value: '#2A2118' },
  { name: 'Tomato', value: '#F25B3A' },
  { name: 'Mango', value: '#FFB23F' },
  { name: 'Lemon', value: '#F8E16C' },
  { name: 'Mint', value: '#5DD0A8' },
  { name: 'Sky', value: '#4FB3E8' },
  { name: 'Grape', value: '#8B6CD9' },
  { name: 'Bubblegum', value: '#F08AB8' },
]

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


export type Zoom = 'fit' | '100' | '150'
export const ZOOMS: { id: Zoom; label: string; scale?: number }[] = [
  { id: 'fit', label: 'Fit' },
  { id: '100', label: '100%', scale: 1 },
  { id: '150', label: '150%', scale: 1.5 },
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
