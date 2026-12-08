// Everyone on a board gets a friendly made-up name ("Happy Panda") and a color for
// their cursor. Names come only from these lists, and the realtime service refuses any
// other name, so nobody can show an unkind name to a room full of students. You can
// shuffle for a new one.

export const ADJECTIVES = [
  'Happy', 'Brave', 'Clever', 'Gentle', 'Jolly', 'Lucky', 'Mighty', 'Quiet',
  'Speedy', 'Sunny', 'Swift', 'Witty', 'Bouncy', 'Calm', 'Cosmic', 'Curious',
  'Dizzy', 'Fuzzy', 'Giggly', 'Groovy', 'Kind', 'Merry', 'Plucky', 'Zippy',
] as const

export const ANIMALS = [
  'Panda', 'Otter', 'Fox', 'Koala', 'Penguin', 'Tiger', 'Dolphin', 'Owl',
  'Rabbit', 'Turtle', 'Llama', 'Hedgehog', 'Badger', 'Beaver', 'Bison', 'Crane',
  'Gecko', 'Lemur', 'Moose', 'Narwhal', 'Puffin', 'Raccoon', 'Sloth', 'Walrus',
] as const

/** Cursor and avatar colors: the brand swatches, strong enough for white text. */
export const PEER_COLORS = ['#F25B3A', '#E8A53D', '#5DD0A8', '#4FB3E8', '#8B6CD9', '#F08AB8', '#3F7A95', '#4F8A6D'] as const

const ADJ = new Set<string>(ADJECTIVES)
const ANI = new Set<string>(ANIMALS)
const COLORS = new Set<string>(PEER_COLORS)

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]

export function randomName(): string {
  return `${pick(ADJECTIVES)} ${pick(ANIMALS)}`
}

export function randomIdentity(): { name: string; color: string } {
  return { name: randomName(), color: pick(PEER_COLORS) }
}

export function isFriendlyName(name: unknown): name is string {
  if (typeof name !== 'string') return false
  const parts = name.split(' ')
  return parts.length === 2 && ADJ.has(parts[0]) && ANI.has(parts[1])
}

export const isPeerColor = (c: unknown): c is string => typeof c === 'string' && COLORS.has(c)

/** "Happy Panda" → "HP". */
export const initials = (name: string): string =>
  name.split(' ').map(w => w[0] ?? '').join('').slice(0, 2).toUpperCase()
