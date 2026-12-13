// The floating tool dock (from the prototype's Toolbar): tools, a color/size picker
// for the drawing tools, eraser modes, shapes, stamps, and a two-tap "clear page".
// A tap picks a tool, as it is; a tap on the tool in hand opens its menu, and so does
// pressing and holding any tool (or a right click), which picks it too.

import { useEffect, useRef, useState } from 'react'
import type { ShapeKind, StampKind } from '@grooveboard/shared'
import { STICKY_COLORS, type ColorTool, type Tool, type ToolSettings } from '../drawing/gestures'
import { stampSvgPath } from '../drawing/stamps'
import type { ToolbarPosition } from '../lib/prefs'
import { Icon, type IconName } from './Icon'
import { COLORS, SIZE_RANGE, TOOLS } from './constants'

const SHAPES: { id: ShapeKind; label: string; icon: IconName }[] = [
  { id: 'rect', label: 'Rectangle', icon: 'rect' },
  { id: 'ellipse', label: 'Circle', icon: 'ellipse' },
  { id: 'line', label: 'Line', icon: 'line' },
  { id: 'arrow', label: 'Arrow', icon: 'arrow' },
]

const STAMPS: { id: StampKind; label: string }[] = [
  { id: 'check', label: 'Check' },
  { id: 'x', label: 'Cross' },
  { id: 'star', label: 'Star' },
  { id: 'heart', label: 'Heart' },
  { id: 'dot', label: 'Dot' },
  { id: 'arrow', label: 'Arrow' },
]

/** How long a press on a tool opens its menu, and how far the finger may wander meanwhile. */
const HOLD_MS = 450
const HOLD_SLOP = 10

const isColorTool = (t: Tool): t is ColorTool => t === 'pen' || t === 'highlighter' || t === 'shape' || t === 'text' || t === 'stamp'
const hasPopover = (t: Tool) => isColorTool(t) || t === 'eraser' || t === 'sticky'

interface ToolbarProps {
  settings: ToolSettings
  onChange(next: ToolSettings): void
  position: ToolbarPosition
  onClearPage(): void
}

export function Toolbar({ settings, onChange, position, onClearPage }: ToolbarProps) {
  const [open, setOpen] = useState<Tool | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  // A press on a tool that may become a hold, and whether one just did: the click that
  // ends a hold mustn't close the menu it opened.
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null)
  const held = useRef(false)
  const { tool } = settings

  useEffect(() => () => clearTimeout(press.current?.timer), [])

  useEffect(() => {
    if (!confirmClear) return
    const id = setTimeout(() => setConfirmClear(false), 2500)
    return () => clearTimeout(id)
  }, [confirmClear])

  // Close the popover when tapping elsewhere.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  // A tap: picks the tool as it is, or opens (or closes) the menu of the tool in hand.
  const pick = (id: Tool) => {
    if (held.current) {
      held.current = false
      return
    }
    if (id === tool) {
      if (hasPopover(id)) setOpen(o => (o === id ? null : id))
      return
    }
    onChange({ ...settings, tool: id })
    setOpen(null)
  }

  // A hold or a right click: picks the tool with its menu open.
  const pickWithMenu = (id: Tool) => {
    if (id !== tool) onChange({ ...settings, tool: id })
    setOpen(hasPopover(id) ? id : null)
  }

  const endPress = () => {
    clearTimeout(press.current?.timer)
    press.current = null
  }

  return (
    <div className={`gb-toolbar ${position}`} ref={ref} role="toolbar" aria-label="Tools" aria-orientation={position === 'left' || position === 'right' ? 'vertical' : 'horizontal'}>
      {/* The tools, in a strip of their own: on a narrow screen the strip scrolls and the dock
          around it doesn't, so the menus can open outside it without being cut off. */}
      <div className="gb-toolbar-tools">
        {TOOLS.map(t => {
          const active = t.id === tool
          return (
            <div className="gb-tool-wrap" key={t.id}>
              <button
                className="gb-tool"
                aria-pressed={active}
                aria-label={t.label}
                title={`${t.label} (${t.key})${hasPopover(t.id) ? ': hold for options' : ''}`}
                aria-haspopup={hasPopover(t.id) ? 'true' : undefined}
                aria-expanded={hasPopover(t.id) ? open === t.id : undefined}
                onClick={() => pick(t.id)}
                onPointerDown={e => {
                  held.current = false
                  endPress()
                  if (e.button !== 0) return
                  const timer = setTimeout(() => {
                    press.current = null
                    held.current = true
                    pickWithMenu(t.id)
                  }, HOLD_MS)
                  press.current = { timer, x: e.clientX, y: e.clientY }
                }}
                // Moving off (as when scrolling the toolbar on a phone) isn't a hold.
                onPointerMove={e => {
                  const p = press.current
                  if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > HOLD_SLOP) endPress()
                }}
                onPointerUp={endPress}
                onPointerCancel={endPress}
                onContextMenu={e => {
                  // A right click, or a long press where the browser makes it one.
                  e.preventDefault()
                  if (press.current) held.current = true
                  endPress()
                  pickWithMenu(t.id)
                }}
              >
                <Icon name={t.id} size={22} />
                {isColorTool(t.id) && <span className="gb-tool-color" style={{ background: settings.colors[t.id] }} />}
                {t.id === 'sticky' && <span className="gb-tool-color" style={{ background: settings.stickyColor }} />}
                {t.id === 'eraser' && active && (
                  <span className="gb-tool-mode" style={{ background: settings.eraserMode === 'stroke' ? 'var(--gb-tomato)' : 'var(--gb-mango)' }} />
                )}
              </button>
              {open === t.id && active && isColorTool(t.id) && (
                <ColorPopover tool={t.id} settings={settings} onChange={onChange} onDone={() => setOpen(null)} />
              )}
              {open === 'sticky' && t.id === 'sticky' && active && (
                <StickyPopover settings={settings} onChange={onChange} onDone={() => setOpen(null)} />
              )}
              {open === 'eraser' && t.id === 'eraser' && active && (
                <EraserPopover settings={settings} onChange={onChange} onDone={() => setOpen(null)} />
              )}
            </div>
          )
        })}

        <div className="gb-toolbar-sep" />

        <div className="gb-tool-wrap">
          <button
            className={`gb-tool${confirmClear ? ' confirm' : ''}`}
            aria-label={confirmClear ? 'Tap again to clear the page' : 'Clear page'}
            title={confirmClear ? 'Tap again to clear' : 'Clear page'}
            onClick={() => {
              if (confirmClear) {
                onClearPage()
                setConfirmClear(false)
              } else setConfirmClear(true)
            }}
          >
            <Icon name="trash" size={20} />
          </button>
          {confirmClear && <span className="gb-tool-tip">Tap again to clear</span>}
        </div>
      </div>
    </div>
  )
}

interface PopoverProps {
  settings: ToolSettings
  onChange(next: ToolSettings): void
  onDone(): void
}

function ColorPopover({ tool, settings, onChange, onDone }: PopoverProps & { tool: ColorTool }) {
  const color = settings.colors[tool]
  const size = settings.sizes[tool]
  const [min, max] = SIZE_RANGE[tool]
  return (
    <div className="gb-popover" role="dialog" aria-label={`${tool} options`}>
      {tool === 'shape' && (
        <div className="gb-shapes">
          {SHAPES.map(s => (
            <button key={s.id} aria-label={s.label} title={s.label} aria-pressed={settings.shape === s.id}
              onClick={() => onChange({ ...settings, shape: s.id })}>
              <Icon name={s.icon} size={20} />
            </button>
          ))}
        </div>
      )}
      {tool === 'shape' && (
        <div className="gb-segmented" role="group" aria-label="Fill">
          {[{ fill: false, label: 'Outline' }, { fill: true, label: 'Filled' }].map(o => (
            <button
              key={o.label}
              aria-pressed={settings.shapeFill === o.fill}
              disabled={o.fill && (settings.shape === 'line' || settings.shape === 'arrow')}
              title={o.fill && (settings.shape === 'line' || settings.shape === 'arrow') ? 'Lines and arrows have no inside to fill' : o.label}
              onClick={() => onChange({ ...settings, shapeFill: o.fill })}
            >
              <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                <rect x="2" y="3" width="12" height="10" rx="1.5" fill={o.fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" />
              </svg>
              {o.label}
            </button>
          ))}
        </div>
      )}
      {tool === 'stamp' && (
        <div className="gb-shapes">
          {STAMPS.map(s => (
            <button key={s.id} aria-label={s.label} title={s.label} aria-pressed={settings.stamp === s.id}
              onClick={() => onChange({ ...settings, stamp: s.id })}>
              <svg width={20} height={20} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d={stampSvgPath(s.id)} fill="currentColor" fillRule="evenodd" />
              </svg>
            </button>
          ))}
        </div>
      )}
      <div className="gb-swatches">
        {COLORS.map(c => (
          <button
            key={c.value}
            className="gb-swatch"
            aria-label={c.name}
            title={c.name}
            aria-pressed={color === c.value}
            style={{ background: c.value }}
            onClick={() => {
              onChange({ ...settings, colors: { ...settings.colors, [tool]: c.value } })
              onDone()
            }}
          />
        ))}
      </div>
      <label className="gb-size-row">
        <span className="gb-label">Size</span>
        <input
          type="range" min={min} max={max} value={size} aria-label="Size"
          onChange={e => onChange({ ...settings, sizes: { ...settings.sizes, [tool]: Number(e.target.value) } })}
        />
        <output>{size}</output>
      </label>
      {tool === 'pen' && settings.snapShapes && <p className="gb-popover-tip">Tip: draw a rough line, circle or box, then hold the pen still for a moment to make it neat.</p>}
    </div>
  )
}

function StickyPopover({ settings, onChange, onDone }: PopoverProps) {
  return (
    <div className="gb-popover" role="dialog" aria-label="Sticky note options">
      <div className="gb-label" style={{ padding: '2px 4px 6px' }}>Sticky note color</div>
      <div className="gb-swatches sticky">
        {STICKY_COLORS.map(c => (
          <button
            key={c.value}
            className="gb-swatch"
            aria-label={c.name}
            title={c.name}
            aria-pressed={settings.stickyColor === c.value}
            style={{ background: c.value }}
            onClick={() => {
              onChange({ ...settings, stickyColor: c.value })
              onDone()
            }}
          />
        ))}
      </div>
    </div>
  )
}

function EraserPopover({ settings, onChange, onDone }: PopoverProps) {
  const modes = [
    { id: 'pixel' as const, title: 'Pixel eraser', desc: 'Rub away small bits', color: 'var(--gb-mango)' },
    { id: 'stroke' as const, title: 'Whole stroke', desc: 'Tap a line to remove it', color: 'var(--gb-tomato)' },
  ]
  const [min, max] = SIZE_RANGE.eraser
  return (
    <div className="gb-popover" role="dialog" aria-label="Eraser options">
      <div className="gb-label" style={{ padding: '2px 4px 6px' }}>Eraser</div>
      <div className="gb-choice-list">
        {modes.map(m => (
          <button key={m.id} className="gb-choice" aria-pressed={settings.eraserMode === m.id}
            onClick={() => {
              onChange({ ...settings, eraserMode: m.id })
              onDone()
            }}>
            <span className="gb-choice-mark" style={{ background: m.color }} />
            <span>
              <div className="gb-choice-title">{m.title}</div>
              <div className="gb-choice-desc">{m.desc}</div>
            </span>
          </button>
        ))}
      </div>
      <label className="gb-size-row">
        <span className="gb-label">Size</span>
        <input
          type="range" min={min} max={max} value={settings.sizes.eraser} aria-label="Size"
          onChange={e => onChange({ ...settings, sizes: { ...settings.sizes, eraser: Number(e.target.value) } })}
        />
        <output>{settings.sizes.eraser}</output>
      </label>
    </div>
  )
}
