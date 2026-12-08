// The board screen (from the prototype's Whiteboard): page, toolbar, top bar, page
// tabs, zoom, and the share/settings/boards panels. Board contents live in the
// BoardSession; this component holds only what's local to you (tool, page, zoom,
// selection, open panels).

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { LIMITS, PAGE_HEIGHT, PAGE_WIDTH, boardTitle, defaultBoardTitle, type Background } from '@grooveboard/shared'
import { DEFAULT_SETTINGS, STICKY_COLORS, type Tool, type ToolSettings } from '../drawing/gestures'
import { rememberBoard, type Prefs } from '../lib/prefs'
import { boardUrl } from '../lib/route'
import type { BoardSession, SessionSnapshot } from '../realtime/session'
import { BoardsDrawer } from './BoardsDrawer'
import { RoomFull, Toast } from './Notices'
import { PageNav, ZoomControl } from './PageControls'
import { TOOLS, ZOOMS, type Zoom } from './constants'
import { PageSurface } from './PageSurface'
import { SettingsModal } from './SettingsModal'
import { ShareModal } from './ShareModal'
import { Toolbar } from './Toolbar'
import { TopBar } from './TopBar'

interface WhiteboardProps {
  boardId: string
  session: BoardSession
  snapshot: SessionSnapshot
  prefs: Prefs
  onPrefs(prefs: Prefs): void
  onOpenBoard(id: string): void
  onNewBoard(): void
}

const SETTINGS_KEY = 'grooveboard:tools'
const MAT_PADDING = 72

function loadToolSettings(): ToolSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as Partial<ToolSettings> | null
    if (saved && typeof saved === 'object') {
      return {
        ...DEFAULT_SETTINGS,
        ...saved,
        tool: TOOLS.some(t => t.id === saved.tool) ? saved.tool! : DEFAULT_SETTINGS.tool,
        colors: { ...DEFAULT_SETTINGS.colors, ...saved.colors },
        stickyColor: STICKY_COLORS.some(c => c.value === saved.stickyColor) ? saved.stickyColor! : DEFAULT_SETTINGS.stickyColor,
        sizes: { ...DEFAULT_SETTINGS.sizes, ...saved.sizes },
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS
}

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')

export function Whiteboard({ boardId, session, snapshot, prefs, onPrefs, onOpenBoard, onNewBoard }: WhiteboardProps) {
  const [settings, setSettings] = useState(loadToolSettings)
  const [pageWanted, setPage] = useState(0)
  const [zoom, setZoom] = useState<Zoom>('fit')
  const [fitScale, setFitScale] = useState(1)
  const [selected, setSelected] = useState<string | null>(null)
  const [panel, setPanel] = useState<'share' | 'settings' | 'boards' | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const { board, status } = snapshot
  const pages = Math.max(1, board.meta.pages)
  const page = Math.min(pageWanted, pages - 1)
  const scale = zoom === 'fit' ? fitScale : ZOOMS.find(z => z.id === zoom)!.scale!

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    } catch {
      // ignore
    }
  }, [settings])

  // Fit the page in the window, before paint, so it never flashes at the wrong size.
  useLayoutEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const compute = () => {
      const r = wrap.getBoundingClientRect()
      if (!r.width || !r.height) return
      const s = Math.min((r.width - 2 * MAT_PADDING) / PAGE_WIDTH, (r.height - 2 * MAT_PADDING) / PAGE_HEIGHT)
      setFitScale(Math.max(0.2, Math.min(1.5, s)))
    }
    compute()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(compute) : null
    ro?.observe(wrap)
    window.addEventListener('resize', compute)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', compute)
    }
  }, [])

  // Remember this board in the drawer, with its current title.
  useEffect(() => {
    if (status === 'live') rememberBoard({ id: boardId, title: board.meta.title, openedAt: Date.now() })
  }, [boardId, status, board.meta.title])

  useEffect(() => {
    document.title = `${boardTitle(board.meta.title, boardId)} · GrooveBoard`
  }, [board.meta.title, boardId])

  const goToPage = useCallback((p: number) => {
    setPage(Math.max(0, Math.min(pages - 1, p)))
    setSelected(null)
    session.cursorGone()
  }, [pages, session])

  const setTool = useCallback((tool: Tool) => setSettings(s => ({ ...s, tool })), [])

  const deleteSelected = useCallback(() => {
    if (!selected) return
    const found = session.find(selected)
    if (found) session.remove(found.page, [selected])
    setSelected(null)
  }, [selected, session])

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
      } else if (mod || e.altKey) {
        return
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selected) {
          e.preventDefault()
          deleteSelected()
        }
      } else if (e.key === 'Escape') {
        setSelected(null)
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
  }, [panel, session, selected, deleteSelected, goToPage, page, setTool])

  const closePanel = useCallback(() => setPanel(null), [])

  return (
    <div className="gb-board">
      <div
        className="gb-canvas-wrap"
        ref={wrapRef}
        onPointerDown={e => {
          if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('gb-canvas-mat')) setSelected(null)
        }}
      >
        <div className="gb-canvas-mat" style={{ padding: MAT_PADDING }}>
          <PageSurface
            session={session}
            snapshot={snapshot}
            page={page}
            scale={scale}
            settings={settings}
            background={board.meta.background}
            showCursors={prefs.showCursors}
            selected={selected}
            onSelect={setSelected}
            scrollRef={wrapRef}
          />
        </div>
      </div>

      <TopBar
        title={board.meta.title}
        defaultTitle={defaultBoardTitle(boardId)}
        onTitle={title => session.setMeta({ title })}
        status={status === 'room-full' ? 'offline' : status}
        pending={snapshot.pending}
        canUndo={snapshot.canUndo}
        canRedo={snapshot.canRedo}
        onUndo={() => session.undo()}
        onRedo={() => session.redo()}
        me={prefs}
        peers={snapshot.peers}
        onBoards={() => setPanel('boards')}
        onShare={() => setPanel('share')}
        onSettings={() => setPanel('settings')}
      />

      <Toolbar
        settings={settings}
        onChange={next => {
          if (next.tool !== settings.tool) setSelected(null)
          setSettings(next)
        }}
        position={prefs.toolbar}
        onClearPage={() => {
          session.clear(page)
          setSelected(null)
        }}
      />

      <PageNav
        pages={pages}
        current={page}
        onChange={goToPage}
        onAdd={() => {
          if (pages >= LIMITS.maxPages) return
          session.setMeta({ pages: pages + 1 })
          setPage(pages)
          setSelected(null)
        }}
      />
      <ZoomControl value={zoom} onChange={setZoom} />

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
      {panel === 'boards' && (
        <BoardsDrawer
          currentId={boardId}
          onOpen={id => {
            setPanel(null)
            if (id !== boardId) onOpenBoard(id)
          }}
          onNew={() => {
            setPanel(null)
            onNewBoard()
          }}
          onClose={closePanel}
        />
      )}

      {status === 'room-full' && <RoomFull onRetry={() => session.rejoin()} onNewBoard={onNewBoard} />}
    </div>
  )
}
