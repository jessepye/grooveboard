// The board model: what a board is made of, in the shape it travels and is stored in.
//
// Coordinates are logical page coordinates: every page is PAGE_WIDTH × PAGE_HEIGHT
// whatever the screen, and the page is scaled to fit. Strokes keep their points as one
// flat list [x0, y0, x1, y1, …] because it is about half the size of {x, y} objects on
// the wire and in DynamoDB, and it is what the canvas wants anyway.
//
// Every item carries two times from a hybrid logical clock (clock.ts):
//   t  when it was made: fixes the drawing order, the same on every screen
//   u  when it last changed: the newer version of a sticky or a text box wins

export const PAGE_WIDTH = 1100
export const PAGE_HEIGHT = 850

/** Tools that leave a stroke. */
export type InkTool = 'pen' | 'highlighter'
export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow'
export type Background = 'blank' | 'dots' | 'grid' | 'lines'
export type StampKind = 'check' | 'x' | 'star' | 'heart' | 'dot' | 'arrow'

export const INK_TOOLS: readonly InkTool[] = ['pen', 'highlighter']
export const SHAPE_KINDS: readonly ShapeKind[] = ['rect', 'ellipse', 'line', 'arrow']
export const STAMP_KINDS: readonly StampKind[] = ['check', 'x', 'star', 'heart', 'dot', 'arrow']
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
  /** A rectangle or circle filled in with its color. Absent means just the outline;
   * lines and arrows never have it. */
  filled?: true
}

/** What is left of a stroke or shape after the pixel eraser rubbed part of it out: its
 * outline, filled. The browser that rubbed replaces the item with one fill per piece left
 * (keeping its `t`, so it stays in the same place in the drawing order), and each piece
 * then moves on its own. */
export interface Fill extends ItemBase {
  kind: 'fill'
  /** A highlighter's fill is see-through; anything else ('pen') is solid. */
  tool: InkTool
  color: string
  /** Closed rings, each a flat point list: the outline, then any holes in it. Filled
   * with the even-odd rule. */
  rings: number[][]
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

/** A ready-made mark (a check, a star, an arrow…) put down with one tap. Drawn as a
 * filled outline, so the pixel eraser cuts it like ink. */
export interface Stamp extends ItemBase {
  kind: 'stamp'
  stamp: StampKind
  color: string
  /** Its middle. */
  x: number
  y: number
  /** Width of the box it fits in, in logical px. Always upright (an arrow points right). */
  size: number
}

export type Item = Stroke | Shape | Fill | Sticky | TextBox | Stamp
export type ItemKind = Item['kind']

/** An item together with the page it lives on. */
export interface PagedItem {
  page: number
  item: Item
}

export interface BoardMeta {
  /** Empty means unnamed: the app shows defaultBoardTitle(id) (names.ts) instead. */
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
  /** The page they are looking at (for following them), once known. */
  page?: number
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
