// React's view of the account and of a boards list (account.ts, lib/prefs.ts).

import { useSyncExternalStore } from 'react'
import type { BoardList } from '../lib/prefs'
import type { Account, AccountState } from './account'

export const useAccount = (account: Account): AccountState => useSyncExternalStore(account.subscribe, account.getState)

export const useBoards = (boards: BoardList) => useSyncExternalStore(boards.subscribe, boards.list)

/** Boards in the list's trash (only an account has one). */
export const useTrash = (boards: BoardList) => useSyncExternalStore(boards.subscribe, boards.trash)
