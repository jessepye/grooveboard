# How GrooveBoard works

The short version: a static React app, and a realtime service made of one Lambda function
behind an API Gateway WebSocket API, keeping boards in DynamoDB. AWS details and costs are
in `infra/README.md`; this file is about the design.

## Packages

| | |
|---|---|
| `shared/` | The board model, the wire protocol and its validation, the board reducer, limits. Used by both sides, so they can't disagree. |
| `backend/` | The realtime service (`src/realtime/`), storage (`src/store/`: DynamoDB, and in-memory for tests and local dev), board retention (`src/cleanup/`), the cost breaker (`src/breaker/`), and a local WebSocket server that runs the same code (`src/local/`). |
| `frontend/` | The app. `src/realtime/session.ts` is the client side of the protocol; `src/drawing/` turns pointer input into board changes and draws them; `src/components/` is the UI, ported from `grooveboard-claude-design/`. |
| `infra/` | The CloudFormation (SAM) template, the deploy script, the GitHub deploy role. |

## A board

A board is pages of **items**: strokes (pen, highlighter), shapes, fills, sticky notes
and text boxes, plus settings (title, page count, paper). Every item has an `id`, `t`
(when it was made: drawing order) and `u` (when it was last changed). Coordinates are
page units (1100×850), whatever the zoom.

**The pixel eraser cuts items** (`frontend/src/drawing/cut.ts`). While rubbing, the rub
is only drawn over the page. When the pointer lifts, each stroke, shape or fill the rub
touched is turned into its outline, the rub's area is taken out of it (Clipper2), and
the item is replaced by one **fill** per piece left, keeping its `t`, as one undo step.
The pieces are ordinary items, so a gap moves with the ink and each piece moves on its
own, and a rub can bite into the edge of a thick stroke. Ink stays a compact centre
line until it is rubbed. If two people rub the same item at the same moment, both
replace it, so one rub's gap can come back (the same last-writer-wins trade as
elsewhere, just visible as ink).

## Sync model: one item, one write

Changes are small operations on items: `add`, `update`, `del`, `clear`, `meta`. An
`update` carries one or more items of a page, so a group moved, resized or turned together
with the move tool is one message, not one per item. The service checks each one (`shared/src/protocol.ts`), stores it, and sends it to the board's
other connections. Concurrent edits settle by **last writer wins per item**, using `u`,
which comes from a hybrid logical clock (`shared/src/clock.ts`) so it moves forward even
when computers' clocks disagree. Every operation is safe to repeat, so a browser that lost
its connection simply sends its recent changes again.

Why not Yjs, the CRDT the roadmap had picked: on Lambda the service holds no memory
between messages, so every change would mean loading, merging and saving the board's
whole Yjs document, which also outgrows DynamoDB's 400 KB item limit. Whiteboard items
rarely conflict below the item level (two people dragging the same sticky is the case,
and last-writer-wins is what anyone expects there), so per-item operations give the same
result for a fraction of the cost: one small DynamoDB write per change.

**Joining:** `hello` (with the page you're on) → `welcome` (who's here, and the page each
is on) → `state` in chunks (the board). Changes
that arrive meanwhile are held until the last chunk. Then the browser's unsent changes
(the outbox, kept while offline) are applied on top and sent.

**Following:** each browser says which page it is looking at (`page`, sent when it
changes, even alone on the board, because the service keeps it on the connection for
newcomers). Following someone just changes your page when theirs changes; nothing is sent
for it, and changing page yourself stops it.

**Undo** is per person (`frontend/src/lib/history.ts`): it undoes your own changes with
inverse operations, never other people's work. An undone or redone item gets a fresh `u`,
so it wins over the version it replaces.

## Costs shape the protocol

API Gateway bills every message, including every copy the service sends out, and Lambda
runs once per incoming message. So:

- cursors and ink-in-progress are sent only when someone else is on the board, and paced
  by room size (`pace` in `session.ts`): a room's total stays near 40 copies a second;
- deletes from one erasing gesture, and drag positions, are batched, and the updates
  waiting to go out are sent as one `update` message per page;
- `clear` is one message, answered with the deleted ids;
- the browser pings every 5 minutes (API Gateway closes idle connections at 10) and
  reconnects after the 2-hour connection limit.

## Limits (`shared/src/limits.ts`)

Per board: 20 pages, 10,000 items, 5 MB, 40 people. Per message: 128 KB (API Gateway's
limit), 200 items, 2,000 points a stroke. Per connection: 200 messages per 10 seconds.
Per IP address: 50 connections (stored only as a salted hash). Names are made up by the
app from word lists ("Brave Otter"); there is no free-text name, and there are no accounts.

## Retention

A board's settings item carries `expiresAt`, 30 days after the board was last opened or
changed. DynamoDB's TTL deletes it; the deletion arrives on the table's stream, and the
cleanup function deletes the rest of the board.
