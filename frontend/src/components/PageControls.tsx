// Page tabs and the three zoom levels (from the prototype: no pinch, no wheel zoom,
// just labelled choices).

import { LIMITS } from '@grooveboard/shared'
import { Icon } from './Icon'
import { ZOOMS, type Zoom } from './constants'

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

export function ZoomControl({ value, onChange }: { value: Zoom; onChange(z: Zoom): void }) {
  return (
    <div className="gb-panel gb-zoom" role="group" aria-label="Zoom">
      {ZOOMS.map(z => (
        <button key={z.id} aria-pressed={value === z.id} onClick={() => onChange(z.id)}>
          {z.label}
        </button>
      ))}
    </div>
  )
}
