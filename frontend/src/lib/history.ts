// Per-person undo. Each step holds the changes that undo it and the changes that redo
// it. Steps pushed with the same `group` (one erasing gesture, one drag) merge into one.
// Other people's changes never enter it, so undo never takes away someone else's work.

export interface HistoryEntry<T> {
  undo: T[]
  redo: T[]
  group?: string
}

const MAX_STEPS = 100

export class History<T> {
  private past: HistoryEntry<T>[] = []
  private future: HistoryEntry<T>[] = []

  push(entry: HistoryEntry<T>) {
    this.future = []
    const last = this.past[this.past.length - 1] as HistoryEntry<T> | undefined // not .at(): Safari before 15.4
    if (entry.group && last?.group === entry.group) {
      // Undo the newest part first; redo in the original order.
      this.past[this.past.length - 1] = {
        group: entry.group,
        undo: [...entry.undo, ...last.undo],
        redo: [...last.redo, ...entry.redo],
      }
      return
    }
    this.past.push({ undo: [...entry.undo], redo: [...entry.redo], group: entry.group })
    if (this.past.length > MAX_STEPS) this.past.shift()
  }

  /** The changes to apply to undo the last step, or undefined if there is none. */
  undo(): T[] | undefined {
    const entry = this.past.pop()
    if (!entry) return undefined
    this.future.push({ ...entry, group: undefined })
    return entry.undo
  }

  redo(): T[] | undefined {
    const entry = this.future.pop()
    if (!entry) return undefined
    this.past.push(entry)
    return entry.redo
  }

  get canUndo() {
    return this.past.length > 0
  }

  get canRedo() {
    return this.future.length > 0
  }
}
