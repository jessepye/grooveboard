// Routes (lib/route.ts): / is the landing page, /new starts a board, /b/<board id> opens
// that board. Moving between them changes the address without reloading the page.
//
// The account (account/account.ts) is app-wide: signed in, the boards list and the
// settings are the account's, kept in step with it from here.

import { useCallback, useEffect, useState } from 'react'
import { newBoardId } from '@grooveboard/shared'
import { appAccount, type Account } from './account/account'
import { Landing } from './components/Landing'
import { Whiteboard } from './components/Whiteboard'
import { loadPrefs, savePrefs, type BoardList, type Prefs } from './lib/prefs'
import { HOME_PATH, boardPath, currentRoute, type Route } from './lib/route'
import { useBoardSession } from './realtime/useBoardSession'

export function App({ account = appAccount() }: { account?: Account }) {
  const [route, setRoute] = useState<Route>(currentRoute)
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs)

  useEffect(() => account.start(), [account])
  // Signing in on this device brings the account's settings with it.
  useEffect(() => account.onPrefs(setPrefs), [account])

  useEffect(() => {
    const onPop = () => setRoute(currentRoute())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme
    savePrefs(prefs)
    account.prefsChanged(prefs)
  }, [prefs, account])

  const open = useCallback((id: string) => {
    window.history.pushState(null, '', boardPath(id))
    setRoute({ kind: 'board', id })
  }, [])
  const newBoard = useCallback(() => {
    const id = newBoardId()
    account.startBoard(id) // its creator key: so this account (or the next to sign in here) owns it
    open(id)
  }, [open, account])
  const home = useCallback(() => {
    window.history.pushState(null, '', HOME_PATH)
    setRoute({ kind: 'home' })
  }, [])

  if (route.kind === 'home') {
    return <Landing account={account} me={prefs} onOpenBoard={open} onNewBoard={newBoard} />
  }
  return (
    <BoardScreen
      key={route.id} boardId={route.id} prefs={prefs} onPrefs={setPrefs} boards={account.boards}
      creatorKey={account.creatorKey(route.id)}
      onOpenBoard={open} onNewBoard={newBoard} onHome={home}
    />
  )
}

interface BoardScreenProps {
  boardId: string
  prefs: Prefs
  onPrefs(prefs: Prefs): void
  boards: BoardList
  creatorKey?: string
  onOpenBoard(id: string): void
  onNewBoard(): void
  onHome(): void
}

function BoardScreen({ boardId, prefs, onPrefs, boards, creatorKey, onOpenBoard, onNewBoard, onHome }: BoardScreenProps) {
  // The key as the board opened: claiming it later doesn't open the board again.
  const [key] = useState(creatorKey)
  const { session, snapshot } = useBoardSession(boardId, prefs, key)
  return (
    <Whiteboard
      boardId={boardId} session={session} snapshot={snapshot} prefs={prefs} boards={boards}
      onPrefs={onPrefs} onOpenBoard={onOpenBoard} onNewBoard={onNewBoard} onHome={onHome}
    />
  )
}
