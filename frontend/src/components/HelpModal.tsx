// Help: how to get around the board, the tricks that are hard to discover (panning,
// hold-to-snap, group select, follow), and the keyboard shortcuts.

import { Modal } from './Modal'
import { TOOLS } from './constants'

interface HelpModalProps {
  onClose(): void
}

export function HelpModal({ onClose }: HelpModalProps) {
  return (
    <Modal title="How to use GrooveBoard" onClose={onClose}>
      <div className="gb-help">
        <section>
          <h3>Moving around</h3>
          <ul>
            <li><b>Zoom:</b> the slider at the bottom right, pinch on a touch screen or trackpad, or <kbd>Ctrl</kbd> + scroll.</li>
            <li><b>Move the page around</b> when zoomed in: hold <kbd>Space</kbd> and drag, drag with the middle mouse button, drag the grey area around the page, or just scroll (<kbd>Shift</kbd> + scroll goes sideways).</li>
            <li>On a touch screen, drag with <b>two fingers</b>. After you’ve used a stylus, one finger moves the page too, and your hand can rest on the screen while you draw.</li>
          </ul>
        </section>
        <section>
          <h3>Drawing tips</h3>
          <ul>
            <li><b>Neat shapes with the pen:</b> turn on <b>Snap pen drawings to shapes</b> in Settings. Then draw a rough line, circle or box and hold the pen still at the end: it snaps into a clean shape.</li>
            <li>Tap a tool to use it as it is. To change its color and size, tap it again, or press and hold it (right-click with a mouse).</li>
            <li>In the <b>shape</b> tool’s options, pick a shape and turn on <b>Fill</b> for solid rectangles and circles. Hold <kbd>Shift</kbd> for squares, circles and straight 45° lines.</li>
            <li>The <b>eraser</b> takes away whole lines you touch. To rub out just a bit, pick <b>Pixel eraser</b> in its options.</li>
          </ul>
        </section>
        <section>
          <h3>Moving things</h3>
          <ul>
            <li>With the <b>move</b> tool, drag across empty paper to select everything the box touches. <kbd>Shift</kbd> + click adds or removes things.</li>
            <li>Drag the selection to move it, a <b>corner</b> to resize it, or the <b>round handle</b> on top to turn it (<kbd>Shift</kbd> turns in steps).</li>
          </ul>
        </section>
        <section>
          <h3>Drawing together</h3>
          <ul>
            <li>Tap the faces at the top to see who’s here, and <b>Follow</b> someone to go to whatever page they’re on. Changing page yourself stops following.</li>
            <li>Undo only takes back <i>your</i> changes, never anyone else’s.</li>
          </ul>
        </section>
        <section>
          <h3>Keyboard shortcuts</h3>
          <dl className="gb-shortcuts">
            {TOOLS.map(t => (
              <div key={t.id}><dt><kbd>{t.key}</kbd></dt><dd>{t.label}</dd></div>
            ))}
            <div><dt><kbd>Ctrl</kbd> <kbd>Z</kbd></dt><dd>Undo</dd></div>
            <div><dt><kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Z</kbd></dt><dd>Redo</dd></div>
            <div><dt><kbd>Ctrl</kbd> <kbd>A</kbd></dt><dd>Select everything on the page</dd></div>
            <div><dt><kbd>Delete</kbd> <kbd>Backspace</kbd></dt><dd>Delete what’s selected</dd></div>
            <div><dt><kbd>Esc</kbd></dt><dd>Select nothing</dd></div>
            <div><dt><kbd>PgUp</kbd> <kbd>PgDn</kbd></dt><dd>Previous / next page</dd></div>
            <div><dt><kbd>?</kbd></dt><dd>This help</dd></div>
          </dl>
          <p className="gb-modal-sub">On a Mac or an iPad, use <kbd>⌘</kbd> instead of <kbd>Ctrl</kbd>.</p>
        </section>
      </div>
      <div className="gb-modal-foot">
        <button className="gb-btn gb-btn-primary" onClick={onClose}>Got it</button>
      </div>
    </Modal>
  )
}
