// Routes: /b/<board id> opens that board; anything else starts a new board.

import { useCallback, useEffect, useState } from 'react'
import { newBoardId } from '@grooveboard/shared'
import { Whiteboard } from './components/Whiteboard'
import { loadPrefs, savePrefs, type Prefs } from './lib/prefs'
import { boardPath, ensureBoardId } from './lib/route'
import { useBoardSession } from './realtime/useBoardSession'

export function App() {
  // main.tsx has already put a board in the address bar.
  const [boardId, setBoardId] = useState(ensureBoardId)
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs)

  useEffect(() => {
    const onPop = () => setBoardId(ensureBoardId())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme
    savePrefs(prefs)
  }, [prefs])

  const open = useCallback((id: string) => {
    window.history.pushState(null, '', boardPath(id))
    setBoardId(id)
  }, [])

  return <BoardScreen key={boardId} boardId={boardId} prefs={prefs} onPrefs={setPrefs} onOpenBoard={open} onNewBoard={() => open(newBoardId())} />
}

interface BoardScreenProps {
  boardId: string
  prefs: Prefs
  onPrefs(prefs: Prefs): void
  onOpenBoard(id: string): void
  onNewBoard(): void
}

function BoardScreen({ boardId, prefs, onPrefs, onOpenBoard, onNewBoard }: BoardScreenProps) {
  const { session, snapshot } = useBoardSession(boardId, prefs)
  return (
    <Whiteboard
      boardId={boardId} session={session} snapshot={snapshot} prefs={prefs}
      onPrefs={onPrefs} onOpenBoard={onOpenBoard} onNewBoard={onNewBoard}
    />
  )
}
