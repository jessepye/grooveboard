// The board model: what a board is made of, in the shape it travels and is stored in.
//
// Coordinates are logical page coordinates: every page is PAGE_WIDTH × PAGE_HEIGHT
// whatever the screen, and the page is scaled to fit. Strokes keep their points as one
// flat list [x0, y0, x1, y1, …] because it is about half the size of {x, y} objects on
// the wire and in DynamoDB, and it is what the canvas wants anyway.
//
// Every item carries two times from a hybrid logical clock (clock.ts):
//   t  when it was made: fixes the drawing order, the same on every screen, so a
//      pixel-eraser rub always cuts the ink drawn before it and never the ink after
//   u  when it last changed: the newer version of a sticky or a text box wins

export const PAGE_WIDTH = 1100
export const PAGE_HEIGHT = 850

/** Tools that leave a stroke. A pixel-eraser rub is a stroke too, drawn with
 * `destination-out`, so it cuts through the ink beneath it. */
export type InkTool = 'pen' | 'highlighter' | 'eraser'
export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow'
export type Background = 'blank' | 'dots' | 'grid' | 'lines'

export const INK_TOOLS: readonly InkTool[] = ['pen', 'highlighter', 'eraser']
export const SHAPE_KINDS: readonly ShapeKind[] = ['rect', 'ellipse', 'line', 'arrow']
export const BACKGROUNDS: readonly Background[] = ['blank', 'dots', 'grid', 'lines']

interface ItemBase {
  id: string
  /** Creation time (hybrid logical clock): drawing order. */
  t: number
  /** Last-change time (hybrid logical clock): the newer version wins. */
  u: number
}

export interface Stroke extends ItemBase {
  kind: 'stroke'
  tool: InkTool
  color: string
  size: number
  /** Flat list of points: [x0, y0, x1, y1, …]. One point is a dot. */
  pts: number[]
}

export interface Shape extends ItemBase {
  kind: 'shape'
  shape: ShapeKind
  color: string
  size: number
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface Sticky extends ItemBase {
  kind: 'sticky'
  x: number
  y: number
  color: string
  /** A slight tilt, in degrees, so a page of stickies looks hand-placed. */
  rot: number
  text: string
}

export interface TextBox extends ItemBase {
  kind: 'text'
  x: number
  y: number
  color: string
  /** Font size in logical px. */
  size: number
  text: string
}

export type Item = Stroke | Shape | Sticky | TextBox
export type ItemKind = Item['kind']

/** An item together with the page it lives on. */
export interface PagedItem {
  page: number
  item: Item
}

export interface BoardMeta {
  /** Empty means "Untitled board". */
  title: string
  pages: number
  background: Background
}

export const DEFAULT_META: BoardMeta = { title: '', pages: 1, background: 'blank' }

/** Someone else on the board right now. Names come from the word lists in names.ts. */
export interface Peer {
  id: string
  name: string
  color: string
}

/** Ink that is still being drawn (or a laser pointer trail). Sent while the pen is
 * down so others see it appear; never stored. `pts` holds only the new points. */
export interface LiveInk {
  id: string
  tool: InkTool | 'laser'
  color: string
  size: number
  pts: number[]
}

/** Sticky notes are a fixed size; they sit on the page, not off its edge. */
export const STICKY_SIZE = 180
