// The board as a browser holds it, and the one function that changes it. Local edits,
// other people's edits and the snapshot sent on joining all go through applyOp, so
// every screen ends up the same whatever order the messages arrive in:
//   - adding something twice is harmless (the newer `u` wins),
//   - an update only touches an item that is still there (no resurrecting deleted
//     stickies) and only if it is newer,
//   - deleting something already gone does nothing.

import { DEFAULT_META, type BoardMeta, type Item, type PagedItem } from './model'

export interface BoardState {
  meta: BoardMeta
  /** page → item id → item */
  pages: Readonly<Record<number, Readonly<Record<string, Item>>>>
}

export type BoardOp =
  | { type: 'add'; page: number; items: Item[] }
  | { type: 'update'; page: number; items: Item[] }
  | { type: 'del'; page: number; ids: string[] }
  | { type: 'clear'; page: number }
  | { type: 'meta'; meta: Partial<BoardMeta> }
  | { type: 'load'; items: PagedItem[] }

export const emptyBoard = (): BoardState => ({ meta: { ...DEFAULT_META }, pages: {} })

/** Applies one change. Returns the same object when nothing changed. */
export function applyOp(state: BoardState, op: BoardOp): BoardState {
  switch (op.type) {
    case 'add':
      return upsert(state, op.items.map(item => ({ page: op.page, item })), false)
    case 'load':
      return upsert(state, op.items, false)
    case 'update':
      return upsert(state, op.items.map(item => ({ page: op.page, item })), true)
    case 'del': {
      const current = state.pages[op.page]
      if (!current || !op.ids.some(id => id in current)) return state
      const next = { ...current }
      for (const id of op.ids) delete next[id]
      return { ...state, pages: { ...state.pages, [op.page]: next } }
    }
    case 'clear': {
      const current = state.pages[op.page]
      if (!current || Object.keys(current).length === 0) return state
      return { ...state, pages: { ...state.pages, [op.page]: {} } }
    }
    case 'meta': {
      const meta = { ...state.meta, ...op.meta }
      const same = (Object.keys(meta) as (keyof BoardMeta)[]).every(k => meta[k] === state.meta[k])
      return same ? state : { ...state, meta }
    }
  }
}

function upsert(state: BoardState, entries: PagedItem[], onlyExisting: boolean): BoardState {
  let pages: Record<number, Record<string, Item>> | null = null
  for (const { page, item } of entries) {
    const existing = (pages ?? state.pages)[page]?.[item.id]
    if (onlyExisting && !existing) continue
    if (existing && existing.u > item.u) continue
    pages ??= { ...state.pages }
    if (pages[page] === state.pages[page]) pages[page] = { ...state.pages[page] }
    pages[page] ??= {}
    pages[page][item.id] = item
  }
  return pages ? { ...state, pages } : state
}

/** Drawing order: by creation time, ties broken by id, identical on every screen. */
export const byDrawingOrder = (a: Item, b: Item): number => a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** A page's items in drawing order. */
export function pageItems(state: BoardState, page: number): Item[] {
  const items = state.pages[page]
  return items ? Object.values(items).sort(byDrawingOrder) : []
}

export function findItem(state: BoardState, id: string): PagedItem | undefined {
  for (const [page, items] of Object.entries(state.pages)) {
    const item = items[id]
    if (item) return { page: Number(page), item }
  }
  return undefined
}
