// A hybrid logical clock: wall-clock milliseconds that never repeat and never fall
// behind any time this browser has seen. An item drawn after you saw another one always
// gets a later time, even if the other person's computer clock runs ahead of yours, so
// every screen agrees on the drawing order without asking a server.

export interface Clock {
  /** A fresh time, later than every time returned or observed so far. */
  next(): number
  /** Note a time seen on someone else's item. */
  observe(t: number): void
}

export function createClock(now: () => number = Date.now): Clock {
  let last = 0
  return {
    next() {
      last = Math.max(now(), last + 1)
      return last
    },
    observe(t) {
      if (t > last) last = t
    },
  }
}
