// The board screen (from the prototype's Whiteboard): page, toolbar, top bar, page
// tabs, zoom, and the share/settings/boards panels. Board contents live in the
// BoardSession; this component holds only what's local to you (tool, page, zoom,
// selection, open panels).

import { useCallback, useEffect, useRef, useState } from 'react'
import { LIMITS, STAMP_KINDS, boardTitle, defaultBoardTitle, pageItems, type Background } from '@grooveboard/shared'
import { DEFAULT_SETTINGS, STICKY_COLORS, type EraserMode, type SizeTool, type Tool, type ToolSettings } from '../drawing/gestures'
import { Pointers } from '../lib/pointers'
import { deviceBoards, type BoardList, type Prefs } from '../lib/prefs'
import { boardUrl } from '../lib/route'
import type { BoardSession, SessionSnapshot } from '../realtime/session'
import { useTrash } from '../account/useAccount'
import { BoardsDrawer } from './BoardsDrawer'
import { HelpModal } from './HelpModal'
import { BoardDeleted, NoBoard, RoomFull, Toast } from './Notices'
import { PageNav, ZoomControl } from './PageControls'
import { SIZE_RANGE, TOOLS } from './constants'
import { PageSurface } from './PageSurface'
import { SettingsModal } from './SettingsModal'
import { ShareModal } from './ShareModal'
import { Toolbar } from './Toolbar'
import { TopBar } from './TopBar'
import { useToolbarSide } from './useToolbarSide'
import { useZoom } from './useZoom'

interface WhiteboardProps {
  boardId: string
  session: BoardSession
  snapshot: SessionSnapshot
  prefs: Prefs
  onPrefs(prefs: Prefs): void
  /** Your boards: this device's, or the signed-in account's. */
  boards?: BoardList
  onOpenBoard(id: string): void
  onNewBoard(): void
  /** Back to the landing page. */
  onHome(): void
}

const SETTINGS_KEY = 'grooveboard:tools'

/** Saved sizes, each kept within its slider's range (ranges can shrink: stamps once went to 160). */
function loadSizes(saved: Partial<Record<SizeTool, unknown>> = {}): Record<SizeTool, number> {
  const sizes = { ...DEFAULT_SETTINGS.sizes }
  for (const tool of Object.keys(SIZE_RANGE) as SizeTool[]) {
    const [min, max] = SIZE_RANGE[tool]
    const v = saved[tool]
    if (typeof v === 'number' && Number.isFinite(v)) sizes[tool] = Math.min(max, Math.max(min, v))
  }
  return sizes
}

/** The tool settings as saved: the eraser's kind is saved as `eraser`. It used to be
 *  `eraserMode`, saved as 'pixel' (the default then) from the first visit on: a saved
 *  'pixel' can't be told from never choosing, so it gives way to the new default, whole
 *  strokes, as does a saved 'stroke'. An `eraser` was picked since, and stays. */
type SavedToolSettings = Partial<Omit<ToolSettings, 'eraserMode'>> & { eraser?: unknown; eraserMode?: unknown }

const isEraserMode = (v: unknown): v is EraserMode => v === 'pixel' || v === 'stroke'

/** Your colors, sizes and choices per tool, as you left them; but a board always opens
 *  with the pen in hand, whatever tool you last used. */
function loadToolSettings(): ToolSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as SavedToolSettings | null
    if (saved && typeof saved === 'object') {
      const { eraser, eraserMode: _old, ...rest } = saved
      return {
        ...DEFAULT_SETTINGS,
        ...rest,
        tool: DEFAULT_SETTINGS.tool,
        eraserMode: isEraserMode(eraser) ? eraser : DEFAULT_SETTINGS.eraserMode,
        colors: { ...DEFAULT_SETTINGS.colors, ...saved.colors },
        stickyColor: STICKY_COLORS.some(c => c.value === saved.stickyColor) ? saved.stickyColor! : DEFAULT_SETTINGS.stickyColor,
        stamp: STAMP_KINDS.includes(saved.stamp!) ? saved.stamp! : DEFAULT_SETTINGS.stamp,
        shapeFill: saved.shapeFill === true,
        sizes: loadSizes(saved.sizes),
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS
}

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')

export function Whiteboard({ boardId, session, snapshot, prefs, onPrefs, boards = deviceBoards, onOpenBoard, onNewBoard, onHome }: WhiteboardProps) {
  const [toolSettings, setSettings] = useState(loadToolSettings)
  // Shape snapping is a setting of yours (Settings), not of the toolbar.
  const settings = { ...toolSettings, snapShapes: prefs.snapShapes }
  const [pageWanted, setPage] = useState(0)
  const [selection, setSelection] = useState<string[]>([])
  const [following, setFollowing] = useState<string | null>(null)
  const [panel, setPanel] = useState<'share' | 'settings' | 'boards' | 'help' | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [pointers] = useState(() => new Pointers())
  useEffect(() => pointers.listen(window), [pointers])
  const { board, status } = snapshot
  const trash = useTrash(boards)
  const pages = Math.max(1, board.meta.pages)
  const page = Math.min(pageWanted, pages - 1)
  const toolbarSide = useToolbarSide(wrapRef, prefs.toolbarSide)
  const zoom = useZoom(wrapRef, toolbarSide, pointers)
  const { scale, padding } = zoom

  useEffect(() => {
    try {
      const { tool: _tool, eraserMode, ...kept } = toolSettings
      const saved: SavedToolSettings = { ...kept, eraser: eraserMode }
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(saved))
    } catch {
      // ignore
    }
  }, [toolSettings])

  // Deleted: maybe from your other device, into your trash. Ask the account.
  useEffect(() => {
    if (status === 'deleted') boards.refresh()
  }, [boards, status])

  // Remember this board in your boards list, with its current title.
  useEffect(() => {
    if (status === 'live') boards.remember({ id: boardId, title: board.meta.title, openedAt: Date.now() })
  }, [boards, boardId, status, board.meta.title])

  useEffect(() => {
    document.title = `${boardTitle(board.meta.title, boardId)} · GrooveBoard`
  }, [board.meta.title, boardId])

  /** Changing page yourself stops following someone. */
  const goToPage = useCallback((p: number) => {
    setFollowing(null)
    setPage(Math.max(0, Math.min(pages - 1, p)))
    setSelection([])
  }, [pages])

  // Others can follow you: tell them which page you're on. Your cursor stays behind.
  useEffect(() => {
    session.setPage(page)
    session.cursorGone()
  }, [session, page])

  // Following someone: go where they go (once that page exists here too). Once they
  // leave, you're not following anyone.
  const leader = following ? snapshot.peers.find(p => p.id === following) : undefined
  const leaderPage = leader?.page !== undefined && leader.page < pages ? leader.page : null
  const [followedTo, setFollowedTo] = useState<number | null>(null)
  if (leaderPage !== followedTo) {
    setFollowedTo(leaderPage)
    if (leaderPage !== null && leaderPage !== page) {
      setPage(leaderPage)
      setSelection([])
    }
  }

  const setTool = useCallback((tool: Tool) => setSettings(s => ({ ...s, tool })), [])

  const deleteSelected = useCallback(() => {
    if (!selection.length) return
    session.remove(page, selection)
    setSelection([])
  }, [selection, session, page])

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || panel) return
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      if (mod && key === 'z') {
        e.preventDefault()
        if (e.shiftKey) session.redo()
        else session.undo()
      } else if (mod && key === 'y') {
        e.preventDefault()
        session.redo()
      } else if (mod && key === 'a') {
        // Select everything on the page, with the move tool.
        e.preventDefault()
        setSettings(s => ({ ...s, tool: 'select' }))
        setSelection(pageItems(session.getSnapshot().board, page).map(i => i.id))
      } else if (mod || e.altKey) {
        return
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selection.length) {
          e.preventDefault()
          deleteSelected()
        }
      } else if (e.key === 'Escape') {
        setSelection([])
      } else if (e.key === '?') {
        setPanel('help')
      } else if (e.key === 'PageDown') {
        goToPage(page + 1)
      } else if (e.key === 'PageUp') {
        goToPage(page - 1)
      } else {
        const tool = TOOLS.find(t => t.key.toLowerCase() === key)
        if (tool) setTool(tool.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panel, session, selection, deleteSelected, goToPage, page, setTool])

  const closePanel = useCallback(() => setPanel(null), [])

  return (
    <div
      className="gb-board"
      onContextMenu={e => {
        // No browser menu over the board (a right click, a long press on a touch screen,
        // a stylus button), except on text and links, where copy and paste are wanted.
        if (!(e.target instanceof Element && e.target.closest('input, textarea, a'))) e.preventDefault()
      }}
    >
      <div
        className="gb-canvas-wrap"
        ref={wrapRef}
        onPointerDown={e => {
          if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('gb-canvas-mat')) setSelection([])
        }}
      >
        <div
          className="gb-canvas-mat"
          style={{ paddingLeft: padding.left, paddingTop: padding.top, paddingRight: padding.right, paddingBottom: padding.bottom }}
        >
          <PageSurface
            session={session}
            snapshot={snapshot}
            page={page}
            scale={scale}
            settings={settings}
            background={board.meta.background}
            showCursors={prefs.showCursors}
            selection={selection}
            onSelect={setSelection}
            scrollRef={wrapRef}
            pointers={pointers}
          />
        </div>
      </div>

      <TopBar
        title={board.meta.title}
        defaultTitle={defaultBoardTitle(boardId)}
        onTitle={title => session.setMeta({ title })}
        status={status === 'room-full' || status === 'deleted' || status === 'missing' ? 'offline' : status}
        pending={snapshot.pending}
        canUndo={snapshot.canUndo}
        canRedo={snapshot.canRedo}
        onUndo={() => session.undo()}
        onRedo={() => session.redo()}
        me={prefs}
        peers={snapshot.peers}
        following={leader ? following : null}
        onHome={onHome}
        onFollow={id => setFollowing(f => (f === id ? null : id))}
        onBoards={() => setPanel('boards')}
        onShare={() => setPanel('share')}
        onSettings={() => setPanel('settings')}
        onHelp={() => setPanel('help')}
      />

      {leader && (
        <div className="gb-follow-banner gb-panel" role="status" style={{ borderColor: leader.color }}>
          <span className="gb-dot" style={{ background: leader.color }} />
          Following {leader.name}
          <button className="gb-btn gb-btn-small" onClick={() => setFollowing(null)}>Stop</button>
        </div>
      )}

      <Toolbar
        settings={settings}
        onChange={next => {
          if (next.tool !== settings.tool) setSelection([])
          setSettings(next)
        }}
        position={toolbarSide}
        onClearPage={() => {
          session.clear(page)
          setSelection([])
        }}
      />

      <PageNav
        pages={pages}
        current={page}
        onChange={goToPage}
        onAdd={() => {
          if (pages >= LIMITS.maxPages) return
          session.setMeta({ pages: pages + 1 })
          setFollowing(null)
          setPage(pages)
          setSelection([])
        }}
      />
      <ZoomControl scale={scale} fit={zoom.fit} fitted={zoom.fitted} onFit={zoom.toFit} onZoom={s => zoom.zoomTo(s)} />

      {snapshot.notice && <Toast notice={snapshot.notice} onDismiss={() => session.dismissNotice()} />}

      {panel === 'share' && <ShareModal title={boardTitle(board.meta.title, boardId)} url={boardUrl(boardId)} onClose={closePanel} />}
      {panel === 'settings' && (
        <SettingsModal
          prefs={prefs}
          onPrefs={onPrefs}
          background={board.meta.background}
          onBackground={(background: Background) => session.setMeta({ background })}
          onClose={closePanel}
        />
      )}
      {panel === 'help' && <HelpModal onClose={closePanel} />}
      {panel === 'boards' && (
        <BoardsDrawer
          currentId={boardId}
          boards={boards}
          onOpen={id => {
            setPanel(null)
            if (id !== boardId) onOpenBoard(id)
          }}
          onNew={() => {
            setPanel(null)
            onNewBoard()
          }}
          onHome={onHome}
          onClose={closePanel}
        />
      )}

      {status === 'room-full' && <RoomFull onRetry={() => session.rejoin()} onNewBoard={onNewBoard} />}
      {status === 'missing' && (
        <NoBoard
          onForget={boards.list().some(b => b.id === boardId) ? () => {
            boards.forget(boardId)
            onHome()
          } : undefined}
          onHome={onHome}
          onNewBoard={onNewBoard}
        />
      )}
      {status === 'deleted' && (
        <BoardDeleted
          inYourTrash={trash.find(t => t.id === boardId)}
          onRestore={async () => {
            await boards.restoreBoard(boardId)
            session.rejoin()
          }}
          onForget={() => {
            boards.forget(boardId)
            onHome()
          }}
          onHome={onHome}
          onNewBoard={onNewBoard}
        />
      )}
    </div>
  )
}
