// Which fingers and pens are on the screen, to tell what a touch means: a finger that
// draws, a second finger that pinches, or a hand resting on the screen while a stylus
// draws. It listens on the window while capturing, so it sees every pointer before the
// board does, whatever it lands on and wherever it is lifted.

export interface PointerLike {
  pointerId: number
  pointerType: string
  isPrimary?: boolean
}

export class Pointers {
  private readonly touchIds = new Set<number>()
  private readonly penIds = new Set<number>()
  /** Whether a pen (stylus) has been used: from then on fingers only move the view, so
   * a hand resting on the screen doesn't draw. */
  penSeen = false

  /** How many fingers are on the screen. */
  get touches(): number {
    return this.touchIds.size
  }

  /** Whether a pen is on the screen. */
  get penDown(): boolean {
    return this.penIds.size > 0
  }

  /** Whether a touch moves the view instead of drawing or dragging: a second finger (a
   * pinch), a finger while a pen is down (a resting hand), or any finger once a pen has
   * been used. */
  pans(e: PointerLike): boolean {
    return e.pointerType === 'touch' && (this.penSeen || this.penDown || this.touches >= 2)
  }

  down(e: PointerLike): void {
    if (e.pointerType === 'touch') {
      // The first finger of a new touch: any left over from before were lifted unseen.
      if (e.isPrimary) this.touchIds.clear()
      this.touchIds.add(e.pointerId)
    } else if (e.pointerType === 'pen') {
      this.penIds.clear() // one pen at a time
      this.penIds.add(e.pointerId)
      this.penSeen = true
    }
  }

  up(e: PointerLike): void {
    this.touchIds.delete(e.pointerId)
    this.penIds.delete(e.pointerId)
  }

  /** Follows the pointers on `win`. Returns a function that stops. */
  listen(win: Window): () => void {
    const down = (e: PointerEvent) => this.down(e)
    const up = (e: PointerEvent) => this.up(e)
    win.addEventListener('pointerdown', down, true)
    win.addEventListener('pointerup', up, true)
    win.addEventListener('pointercancel', up, true)
    return () => {
      win.removeEventListener('pointerdown', down, true)
      win.removeEventListener('pointerup', up, true)
      win.removeEventListener('pointercancel', up, true)
    }
  }
}
