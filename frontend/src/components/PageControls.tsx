// Page tabs, and zoom: a Fit button and a slider from fit to 200%.

import { LIMITS } from '@grooveboard/shared'
import { Icon } from './Icon'
import { MAX_ZOOM } from '../lib/zoom'

interface PageNavProps {
  pages: number
  current: number
  onChange(page: number): void
  onAdd(): void
}

export function PageNav({ pages, current, onChange, onAdd }: PageNavProps) {
  return (
    <nav className="gb-panel gb-pagenav" aria-label="Pages">
      <button onClick={() => onChange(current - 1)} disabled={current === 0} aria-label="Previous page">
        <Icon name="chevL" size={16} />
      </button>
      {Array.from({ length: pages }, (_, i) => (
        <button key={i} onClick={() => onChange(i)} aria-current={i === current ? 'page' : undefined} aria-label={`Page ${i + 1}`}>
          {i + 1}
        </button>
      ))}
      <button onClick={() => onChange(current + 1)} disabled={current >= pages - 1} aria-label="Next page">
        <Icon name="chevR" size={16} />
      </button>
      <span className="gb-sep" />
      <button onClick={onAdd} disabled={pages >= LIMITS.maxPages} aria-label="Add page" title="Add page">
        <Icon name="plus" size={16} />
      </button>
    </nav>
  )
}

interface ZoomControlProps {
  /** The zoom now. */
  scale: number
  /** The zoom that fits the page: as far out as it goes. */
  fit: number
  /** Whether the page is at fit (and stays fitted as the window changes). */
  fitted: boolean
  onFit(): void
  onZoom(scale: number): void
}

export function ZoomControl({ scale, fit, fitted, onFit, onZoom }: ZoomControlProps) {
  return (
    <div className="gb-panel gb-zoom" role="group" aria-label="Zoom">
      <button aria-pressed={fitted} onClick={onFit} title="Fit the page on screen">Fit</button>
      <Icon name="zoomOut" size={14} />
      <input
        type="range"
        aria-label="Zoom"
        aria-valuetext={`${Math.round(scale * 100)}%`}
        min={fit}
        max={Math.max(fit, MAX_ZOOM)}
        step={0.01}
        value={scale}
        disabled={fit >= MAX_ZOOM}
        onChange={e => onZoom(Number(e.target.value))}
      />
      <Icon name="zoomIn" size={14} />
    </div>
  )
}
