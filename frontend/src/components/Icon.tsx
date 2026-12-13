// Line icons, from the design prototype (grooveboard-claude-design/icons.jsx).

import type { ReactNode } from 'react'

export type IconName =
  | 'select' | 'pen' | 'highlighter' | 'eraser' | 'text' | 'sticky' | 'shape' | 'stamp' | 'laser'
  | 'undo' | 'redo' | 'share' | 'trash' | 'plus' | 'chevL' | 'chevR' | 'x' | 'copy'
  | 'people' | 'globe' | 'search' | 'menu' | 'settings' | 'shuffle' | 'rect' | 'ellipse'
  | 'line' | 'arrow' | 'cloudOff' | 'check' | 'zoomIn' | 'zoomOut' | 'home' | 'user'

const PATHS: Record<IconName, ReactNode> = {
  select: <path d="M5 3l4 16 3-7 7-3z" />,
  pen: <><path d="M4 20l3-1 11-11-2-2L5 17l-1 3z" /><path d="M14 6l4 4" /></>,
  highlighter: <><path d="M5 19h6l3-3-6-6-3 3v6z" /><path d="M14 10l5-5-3-3-5 5" /></>,
  eraser: <><path d="M14 3l7 7-9 9H5l-2-2 11-11z" /><path d="M9 9l7 7" /></>,
  text: <path d="M5 5h14M12 5v14M9 19h6" />,
  sticky: <><path d="M4 4h12l4 4v12H4z" /><path d="M16 4v4h4" /></>,
  shape: <><rect x="3" y="3" width="11" height="11" rx="1.5" /><circle cx="16" cy="16" r="5" /></>,
  stamp: <><path d="M9 3h6v4l-1.5 4h-3L9 7z" /><path d="M4 14h16v4H4z" /><path d="M6 21h12" /></>,
  laser: <><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" /><path d="M12 4v3M12 17v3M4 12h3M17 12h3M6 6l2 2M16 16l2 2M6 18l2-2M16 8l2-2" /></>,
  undo: <><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>,
  redo: <><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></>,
  share: <><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="M8 11l8-4M8 13l8 4" /></>,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />,
  plus: <path d="M12 5v14M5 12h14" />,
  chevL: <path d="M14 6l-6 6 6 6" />,
  chevR: <path d="M10 6l6 6-6 6" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>,
  people: <><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3 3-5 6-5s6 2 6 5" /><circle cx="17" cy="9" r="2.5" /><path d="M14 20c0-2 2-4 4-4s4 2 4 4" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>,
  search: <><circle cx="11" cy="11" r="6" /><path d="M16 16l5 5" /></>,
  menu: <><circle cx="5" cy="7" r="1.6" fill="currentColor" stroke="none" /><circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="5" cy="17" r="1.6" fill="currentColor" stroke="none" /><path d="M10 7h10M10 12h10M10 17h6" /></>,
  // A gear (Feather's "settings" shape, MIT licence).
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></>,
  shuffle: <><path d="M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4" /><path d="M18 4l3 3-3 3M18 14l3 3-3 3" /></>,
  rect: <rect x="4" y="6" width="16" height="12" rx="1" />,
  ellipse: <ellipse cx="12" cy="12" rx="8.5" ry="6.5" />,
  line: <path d="M5 19L19 5" />,
  arrow: <><path d="M5 19L19 5" /><path d="M10 5h9v9" /></>,
  cloudOff: <><path d="M7 18h10a4 4 0 0 0 .7-7.9A6 6 0 0 0 6.3 9.1 4.5 4.5 0 0 0 7 18z" /><path d="M4 4l16 16" /></>,
  check: <path d="M5 12l5 5 9-10" />,
  zoomIn: <><circle cx="11" cy="11" r="6" /><path d="M16 16l5 5M8.5 11h5M11 8.5v5" /></>,
  zoomOut: <><circle cx="11" cy="11" r="6" /><path d="M16 16l5 5M8.5 11h5" /></>,
  home: <><path d="M3.5 11L12 4l8.5 7" /><path d="M6 9.5V20h12V9.5" /><path d="M10 20v-5.5h4V20" /></>,
  user: <><circle cx="12" cy="8.5" r="4" /><path d="M4.5 20.5c0-4 3.4-6.5 7.5-6.5s7.5 2.5 7.5 6.5" /></>,
}

interface IconProps {
  name: IconName
  size?: number
}

export function Icon({ name, size = 24 }: IconProps) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"
    >
      {PATHS[name]}
    </svg>
  )
}
