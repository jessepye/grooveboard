// One set of tests for both AccountStores: in memory, and DynamoDB (against DynamoDB
// Local, when DYNAMODB_ENDPOINT is set), as with the board Store (store.contract.ts).

import { beforeEach, describe, expect, it } from 'vitest'
import type { SavedBoard, UserPrefs } from '@grooveboard/shared'
import type { AccountStore } from './accounts'

const NOW = Date.UTC(2026, 11, 13)
const prefs: UserPrefs = { name: 'Happy Panda', color: '#F25B3A', theme: 'ocean', toolbarSide: 'auto', showCursors: true, snapShapes: false }
const board = (title: string, openedAt: number, id: string = crypto.randomUUID()): SavedBoard => ({ id, title, openedAt })

/** makeStore(maxBoards) gives a store whose lists hold at most that many boards. */
export function accountsContract(name: string, makeStore: (maxBoards?: number) => Promise<AccountStore> | AccountStore) {
  describe(`${name}: the AccountStore contract`, () => {
    let store: AccountStore
    let user: string
    beforeEach(async () => {
      store = await makeStore()
      user = crypto.randomUUID() // a fresh account per test, so a shared table works
    })

    it('has nothing for a new account', async () => {
      expect(await store.get(user)).toEqual({ prefs: null, boards: [] })
    })

    it('keeps settings, replacing them on each save', async () => {
      await store.setPrefs(user, prefs, NOW)
      expect((await store.get(user)).prefs).toEqual(prefs)
      await store.setPrefs(user, { ...prefs, theme: 'mint' }, NOW + 1)
      expect((await store.get(user)).prefs).toEqual({ ...prefs, theme: 'mint' })
    })

    it('lists boards newest first, keeping the copy opened last', async () => {
      const a = board('A', NOW)
      const b = board('B', NOW + 10)
      await store.saveBoards(user, [a, b])
      expect((await store.get(user)).boards).toEqual([b, a])

      await store.saveBoards(user, [{ ...a, title: 'A renamed', openedAt: NOW + 20 }])
      await store.saveBoards(user, [{ ...b, title: 'B from an old tab', openedAt: NOW + 5 }])
      expect((await store.get(user)).boards).toEqual([{ ...a, title: 'A renamed', openedAt: NOW + 20 }, b])
    })

    it('takes a board off the list, and ignores one it doesn’t have', async () => {
      const a = board('A', NOW)
      const b = board('B', NOW + 1)
      await store.saveBoards(user, [a, b])
      await store.forgetBoard(user, a.id)
      await store.forgetBoard(user, crypto.randomUUID())
      expect((await store.get(user)).boards).toEqual([b])
    })

    it('keeps accounts apart', async () => {
      const other = crypto.randomUUID()
      await store.saveBoards(user, [board('Mine', NOW)])
      await store.setPrefs(user, prefs, NOW)
      expect(await store.get(other)).toEqual({ prefs: null, boards: [] })
    })

    it('lets the boards opened longest ago go when the list is full', async () => {
      const small = await makeStore(3)
      const boards = [0, 1, 2, 3, 4].map(i => board(`B${i}`, NOW + i))
      await small.saveBoards(user, boards.slice(0, 3))
      await small.saveBoards(user, boards.slice(3))
      expect((await small.get(user)).boards.map(b => b.title)).toEqual(['B4', 'B3', 'B2'])
      // Forgetting one makes room for one more.
      await small.forgetBoard(user, boards[2].id)
      await small.saveBoards(user, [board('B5', NOW + 5)])
      expect((await small.get(user)).boards.map(b => b.title)).toEqual(['B5', 'B4', 'B3'])
    })

    it('forgets everything when the account is deleted', async () => {
      await store.setPrefs(user, prefs, NOW)
      await store.saveBoards(user, [board('A', NOW), board('B', NOW + 1)])
      await store.deleteAccount(user)
      expect(await store.get(user)).toEqual({ prefs: null, boards: [] })
      await store.deleteAccount(user) // twice is fine
    })
  })
}
