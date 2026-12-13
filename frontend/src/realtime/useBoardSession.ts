import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { WS_URL } from '../config'
import { boardCopies } from '../lib/boardCopies'
import { BoardSession, type SessionSnapshot } from './session'

/** Opens a board for as long as the component is on screen. Changing your name opens
 * it again, so others see the new name. `creatorKey`: this browser started the board;
 * `fresh`: just now, so it is empty. */
export function useBoardSession(boardId: string, identity: { name: string; color: string }, creatorKey?: string, fresh = false) {
  const { name, color } = identity
  const session = useMemo(
    () => new BoardSession({ url: WS_URL, boardId, identity: { name, color }, creatorKey, fresh, copies: boardCopies }),
    [boardId, name, color, creatorKey, fresh],
  )

  useEffect(() => {
    session.start()
    const retry = () => session.retryNow()
    // Hidden or closing (a phone may not wake the tab again): this device's copy, now.
    const save = () => session.saveCopyNow()
    const onVisible = () => (document.visibilityState === 'visible' ? retry() : save())
    window.addEventListener('online', retry)
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', retry)
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', onVisible)
      session.stop()
    }
  }, [session])

  return { session, snapshot: useSessionSnapshot(session) }
}

export function useSessionSnapshot(session: BoardSession): SessionSnapshot {
  return useSyncExternalStore(session.subscribe, session.getSnapshot)
}
