// Accounts are for people 13 and older (docs/roadmap.md, "Audience"). Creating one asks
// when you were born, the same way for everyone and without saying what answer is
// needed; the answer is used for this check only, never sent or kept. A "no" is
// remembered on the device, so going back and changing the answer doesn't work.

const KEY = 'grooveboard:account-age'
const MIN_AGE = 13

/** Old enough, counting whole months, so nobody is let in a few days early. `month` is 0-11. */
export function oldEnough(year: number, month: number, now = new Date()): boolean {
  const months = (now.getFullYear() - year) * 12 + (now.getMonth() - month)
  return months > MIN_AGE * 12
}

export function refusedHere(): boolean {
  try {
    return localStorage.getItem(KEY) === 'no'
  } catch {
    return false
  }
}

export function refuseHere() {
  try {
    localStorage.setItem(KEY, 'no')
  } catch {
    // can't remember it: still refused now
  }
}
