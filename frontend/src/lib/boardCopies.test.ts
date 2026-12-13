import { describe, expect, it } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { applyOp, emptyBoard, type BoardState } from '@grooveboard/shared'
import { indexedDbCopies, MAX_COPIES } from './boardCopies'

const id = (n: number) => `6f1c2a4e-8b3d-4c5e-9f70-${String(n).padStart(12, '0')}`
const board = (title: string): BoardState => applyOp(
  { ...emptyBoard(), meta: { ...emptyBoard().meta, title } },
  { type: 'add', page: 0, items: [{ kind: 'stroke', id: 's1', t: 1, u: 1, tool: 'pen', color: '#2A2118', size: 4, pts: [1, 2, 3, 4] }] },
)

/** Writes straight into the database, the way another version of the app might have. */
async function writeRaw(idb: IDBFactory, record: object) {
  const db = await new Promise<IDBDatabase>(resolve => {
    const req = idb.open('grooveboard', 1)
    req.onsuccess = () => resolve(req.result)
  })
  await new Promise(resolve => {
    const tx = db.transaction('boards', 'readwrite')
    tx.objectStore('boards').put(record)
    tx.oncomplete = resolve
  })
  db.close()
}

describe('copies of boards in IndexedDB', () => {
  it('keeps, reads and deletes copies', async () => {
    const copies = indexedDbCopies(new IDBFactory())
    expect(await copies.load(id(1))).toBeNull()
    await copies.save(id(1), board('Fractions'))
    await copies.save(id(2), board('Volcanoes'))
    expect(await copies.load(id(1))).toEqual(board('Fractions'))

    await copies.save(id(1), board('Fractions, page 2'))
    expect((await copies.load(id(1)))?.meta.title).toBe('Fractions, page 2')

    await copies.remove(id(1))
    expect(await copies.load(id(1))).toBeNull()
    expect(await copies.load(id(2))).toEqual(board('Volcanoes'))
    await copies.clear()
    expect(await copies.load(id(2))).toBeNull()
  })

  it('keeps only the boards saved last', async () => {
    let t = 0
    const copies = indexedDbCopies(new IDBFactory(), () => ++t)
    for (let n = 1; n <= MAX_COPIES; n++) await copies.save(id(n), board(`${n}`))
    await copies.save(id(1), board('opened again'))
    await copies.save(id(MAX_COPIES + 1), board('one more'))
    expect(await copies.load(id(2))).toBeNull() // saved longest ago
    expect((await copies.load(id(1)))?.meta.title).toBe('opened again')
    expect(await copies.load(id(3))).not.toBeNull()
    expect(await copies.load(id(MAX_COPIES + 1))).not.toBeNull()
  })

  it('ignores copies it can’t read: kept by another version of the app, or broken', async () => {
    const idb = new IDBFactory()
    const copies = indexedDbCopies(idb)
    await copies.save(id(1), board('Fine'))
    await writeRaw(idb, { id: id(2), at: 1, format: 99, board: board('Another shape') })
    await writeRaw(idb, { id: id(3), at: 1, format: 1, board: 'not a board' })
    expect(await copies.load(id(1))).toEqual(board('Fine'))
    expect(await copies.load(id(2))).toBeNull()
    expect(await copies.load(id(3))).toBeNull()
  })

  it('keeps nothing, and breaks nothing, where IndexedDB is missing or blocked', async () => {
    const blocked = { open: () => { throw new DOMException('Blocked', 'SecurityError') } } as unknown as IDBFactory
    for (const copies of [indexedDbCopies(undefined), indexedDbCopies(blocked)]) {
      await copies.save(id(1), board('Nowhere'))
      expect(await copies.load(id(1))).toBeNull()
      await copies.remove(id(1))
      await copies.clear()
    }
  })
})
