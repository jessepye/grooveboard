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

// Boards nobody has named yet get a name made from their id ("Sunny Canyon"), so a list
// of boards isn't a wall of "Untitled board". It is worked out from the id rather than
// stored, so every untitled board already has one and everyone sees the same name.

export const BOARD_PLACES = [
  'Canyon', 'Meadow', 'Island', 'Galaxy', 'Garden', 'Harbor', 'Jungle', 'Lagoon',
  'Valley', 'Volcano', 'Forest', 'Glacier', 'Comet', 'Desert', 'Prairie', 'Reef',
  'Orbit', 'Summit', 'Tundra', 'Rainbow', 'Cavern', 'Canvas', 'Studio', 'Workshop',
] as const

/** A small, stable hash (FNV-1a) of a string. */
function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return h >>> 0
}

export function defaultBoardTitle(boardId: string): string {
  const h = hash(boardId.toLowerCase())
  return `${ADJECTIVES[h % ADJECTIVES.length]} ${BOARD_PLACES[Math.floor(h / ADJECTIVES.length) % BOARD_PLACES.length]}`
}

/** The name to show for a board: its title, or its made-up name when it has none. */
export const boardTitle = (title: string, boardId: string): string => title || defaultBoardTitle(boardId)
