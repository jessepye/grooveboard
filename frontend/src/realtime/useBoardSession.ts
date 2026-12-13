import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { WS_URL } from '../config'
import { BoardSession, type SessionSnapshot } from './session'

/** Opens a board for as long as the component is on screen. Changing your name opens
 * it again, so others see the new name. `creatorKey`: this browser started the board. */
export function useBoardSession(boardId: string, identity: { name: string; color: string }, creatorKey?: string) {
  const { name, color } = identity
  const session = useMemo(
    () => new BoardSession({ url: WS_URL, boardId, identity: { name, color }, creatorKey }),
    [boardId, name, color, creatorKey],
  )

  useEffect(() => {
    session.start()
    const retry = () => session.retryNow()
    const onVisible = () => document.visibilityState === 'visible' && retry()
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', onVisible)
      session.stop()
    }
  }, [session])

  return { session, snapshot: useSessionSnapshot(session) }
}

export function useSessionSnapshot(session: BoardSession): SessionSnapshot {
  return useSyncExternalStore(session.subscribe, session.getSnapshot)
}
