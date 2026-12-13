// Settings: your made-up name, this browser's look and drawing help, and the board's paper.

import { BACKGROUNDS, initials, randomIdentity, type Background } from '@grooveboard/shared'
import { THEMES, TOOLBAR_SETTINGS, type Prefs } from '../lib/prefs'
import { Icon } from './Icon'
import { Modal } from './Modal'

const THEME_COLORS = { sunny: '#C75A3C', ocean: '#3F7A95', grape: '#6E5C95', mint: '#4F8A6D' }

interface SettingsModalProps {
  prefs: Prefs
  onPrefs(prefs: Prefs): void
  background: Background
  onBackground(bg: Background): void
  onClose(): void
}

export function SettingsModal({ prefs, onPrefs, background, onBackground, onClose }: SettingsModalProps) {
  return (
    <Modal title="Settings" onClose={onClose}>
      <section className="gb-settings-section">
        <div className="gb-label">You</div>
        <div className="gb-me">
          <span className="gb-avatar" style={{ background: prefs.color, width: 36, height: 36, fontSize: 13 }}>{initials(prefs.name)}</span>
          <div style={{ flex: 1 }}>
            <div className="gb-me-name">{prefs.name}</div>
            <div className="gb-choice-desc">Others on the board see this name.</div>
          </div>
          <button className="gb-btn" onClick={() => onPrefs({ ...prefs, ...randomIdentity() })}>
            <Icon name="shuffle" size={14} />
            New name
          </button>
        </div>
      </section>

      <section className="gb-settings-section">
        <div className="gb-label" id="gb-bg-label">Paper (for everyone on this board)</div>
        <div className="gb-segmented" role="radiogroup" aria-labelledby="gb-bg-label">
          {BACKGROUNDS.map(b => (
            <button key={b} role="radio" aria-checked={background === b} onClick={() => onBackground(b)}>{b}</button>
          ))}
        </div>
      </section>

      <section className="gb-settings-section">
        <div className="gb-label" id="gb-theme-label">Color theme</div>
        <div className="gb-segmented" role="radiogroup" aria-labelledby="gb-theme-label">
          {THEMES.map(t => (
            <button key={t} role="radio" aria-checked={prefs.theme === t} onClick={() => onPrefs({ ...prefs, theme: t })}>
              <span className="gb-theme-swatch" style={{ background: THEME_COLORS[t] }} />
              {t}
            </button>
          ))}
        </div>
      </section>

      <section className="gb-settings-section">
        <div className="gb-label" id="gb-toolbar-label">Toolbar</div>
        <div className="gb-choice-desc" id="gb-toolbar-desc">Auto puts it where the page gets the most room, and moves it when you turn your screen.</div>
        <div className="gb-segmented" role="radiogroup" aria-labelledby="gb-toolbar-label" aria-describedby="gb-toolbar-desc">
          {TOOLBAR_SETTINGS.map(p => (
            <button key={p} role="radio" aria-checked={prefs.toolbarSide === p} onClick={() => onPrefs({ ...prefs, toolbarSide: p })}>{p}</button>
          ))}
        </div>
      </section>

      <section className="gb-settings-section">
        <label className="gb-toggle">
          <input type="checkbox" checked={prefs.showCursors} onChange={e => onPrefs({ ...prefs, showCursors: e.target.checked })} />
          Show where others are pointing
        </label>
        <label className="gb-toggle">
          <input type="checkbox" checked={prefs.snapShapes} onChange={e => onPrefs({ ...prefs, snapShapes: e.target.checked })} />
          <span>
            Snap pen drawings to shapes
            <span className="gb-choice-desc">Draw a rough line, circle or box and hold the pen still at the end to make it neat.</span>
          </span>
        </label>
      </section>

      <div className="gb-modal-foot">
        <button className="gb-btn gb-btn-primary" onClick={onClose}>Done</button>
      </div>
    </Modal>
  )
}
