// Size limits, checked by the browser before sending and by the realtime service on
// arrival. They keep one board loadable (its whole content is sent to everyone who
// opens it) and keep an open, anonymous service from being used as free storage.

export const LIMITS = {
  /** Pages per board. */
  maxPages: 20,
  /** Points in one stroke. Longer strokes are split into several by the browser. */
  maxStrokePoints: 2000,
  /** Rings (an outline and its holes), and points in all of them, in one fill. */
  maxFillRings: 100,
  maxFillPoints: 5000,
  /** Items (strokes, shapes, stamps, stickies, text) on one board. */
  maxBoardItems: 10_000,
  /** Stored size of one board, in bytes of JSON. Everyone who opens the board downloads it. */
  maxBoardBytes: 5_000_000,
  /** Characters in a sticky note or a text box. */
  maxTextLength: 1000,
  /** Characters in a board title. */
  maxTitleLength: 80,
  /** Items in one `add` or `update` message; ids in one `del`. */
  maxItemsPerMessage: 200,
  maxIdsPerMessage: 500,
  /** Coordinates in one live-ink message. */
  maxLivePoints: 400,
  /** Stroke and shape width, in logical px (a highlighter is 4× the chosen size). */
  maxSize: 100,
  /** Font size of a text box, in logical px. */
  minFontSize: 10,
  maxFontSize: 96,
  /** Size of a stamp, in logical px. */
  minStampSize: 8,
  maxStampSize: 200,
  /** How far off the page a coordinate may be (strokes may run off the edge). */
  coordinateMargin: 1000,
  /** How far ahead of the server's clock an item's time may be. */
  maxClockSkewMs: 3600_000,
  /** People on one board at once. */
  maxPeersPerBoard: 40,
  /** Open connections from one IP address (a whole classroom can share one). */
  maxConnectionsPerIp: 50,
  /** Messages one connection may send per rate window (bursts allowed). */
  rateWindowSeconds: 10,
  maxMessagesPerWindow: 200,
  /** Days a board is kept after it was last opened or changed. */
  retentionDays: 30,
  /** Days a deleted board stays in its owner's trash before it is deleted for good. */
  trashDays: 30,
  /** Boards on one account's list (the oldest go when it is full), and boards in one
   * request to the accounts API (shared/src/account.ts). */
  maxAccountBoards: 1000,
  maxBoardsPerRequest: 100,
} as const
