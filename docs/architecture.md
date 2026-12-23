# How GrooveBoard works

The short version: a static React app, and a realtime service made of one Lambda function
behind an API Gateway WebSocket API, keeping boards in DynamoDB. Optional accounts (Amazon
Cognito, and a small HTTP API) keep a person's boards list and settings. AWS details and
costs are in `infra/README.md`; this file is about the design.

## Packages

| | |
|---|---|
| `shared/` | The board model, the wire protocol and its validation, the board reducer, limits, and what an account keeps (`account.ts`). Used by both sides, so they can't disagree. |
| `backend/` | The realtime service (`src/realtime/`), the accounts API (`src/account/`), storage (`src/store/`: DynamoDB, and in-memory for tests and local dev), board retention (`src/cleanup/`), the cost breaker (`src/breaker/`), and a local server that runs the same code, with a stand-in for Cognito (`src/local/`). |
| `frontend/` | The app. `src/realtime/session.ts` is the client side of the protocol; `src/account/` signs in and keeps the account's boards and settings; `src/drawing/` turns pointer input into board changes and draws them; `src/components/` is the UI, ported from `grooveboard-claude-design/`. |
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

## Board links

A board is at `grooveboard.online/k7m-x4tn-p2q`: 10 random characters, meant to be typed.
The link is all that protects a board, so the length is a trade: with 10,000 boards live,
guessing at the service's full message rate (500 a second) would take about two years to
find any one of them, and the cost breaker would trip long before. With 8 characters it
would take a day, with 6 a couple of minutes. The 28 characters leave out look-alikes
(0/o, 1/l/i) and vowels (so no words). Capitals and dashes don't matter when typed
(`parseBoardId`); the id is stored and sent in lowercase without dashes.

Typed links get mistyped, so a short id nobody has started is refused: only a `hello` with
the creator key (see "Accounts") starts a board, and anyone else gets the error `no-board`
and sees "No board here", as they do for a board that has expired. Boards from before
Dec 2026 have UUIDs at `/b/<uuid>`; those links work as they always have, and an expired
one opens empty. Names people choose were left out: they would be easy to guess.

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

**Reconnecting replaces the lost connection.** A phone that sleeps or changes network
can lose its connection without API Gateway hearing; the service keeps it (and sends it
everyone's messages) until API Gateway gives up on it, so the person who reconnects would
show up twice meanwhile. So each open page sends a seat in its `hello`: a random id it
keeps across reconnects. A `hello` with the seat of another connection on the board
replaces that connection (forgotten, closed, and `leave` sent to the others). Seats are
kept with the connection and never sent to other browsers, since a seat could push its
page off the board.

Joining takes a second or two (a Lambda that may be starting cold, then several DynamoDB
calls one after another), so meanwhile the browser shows its own copy of the board from last time,
if it has one (`frontend/src/lib/boardCopies.ts`, in IndexedDB: a board can be up to
5 MB, more than localStorage holds). Most boards haven't changed since, and one that has
is put right when the service's copy arrives, the same way as after being offline: the
service's copy replaces it, with anything drawn meanwhile on top. The copy is saved only
while connected (on joining, a few seconds after changes, and on leaving), so it is the
board as the service has it. A board the device has no copy of says "Loading the board…"
if it takes more than half a second; a board just started doesn't wait at all. The
device keeps the 20 boards saved last. Taking a board off your list, deleting it and
signing out delete copies too, so on a shared Chromebook the next person finds nothing of
yours.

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
app from word lists ("Brave Otter"); there is no free-text name, with or without an account.
An account's boards list keeps up to 1,000 boards (the ones opened longest ago go).

## Retention

A board's settings item carries `expiresAt`, 30 days after the board was last opened or
changed. DynamoDB's TTL deletes it; the deletion arrives on the table's stream, and the
cleanup function deletes the rest of the board.
A board in its owner's trash expires 30 days after it was deleted, and one deleted for
good expires at once (see "Accounts"); the same TTL and cleanup remove them.

## Accounts

Accounts are optional: everything works without one, as before. An account keeps two
things, so they follow you to another device, and nothing about what is on the boards
(and it owns the boards it made: below):

- **your boards**: each board's id, title and when you last opened it ("Your boards" on
  the landing page and in the drawer);
- **your settings**: the made-up name and color others see, theme, toolbar side, and the
  switches in Settings.

Whoever has a board's link can open it, signed in or not, and a board still goes 30 days
after it was last opened, even if it is on someone's list. The list remembers it, and says
it may have expired.

**A board belongs to the account that made it.** Starting a board (`/new`) makes a random
**creator key** in that browser (`frontend/src/lib/creatorKeys.ts`, kept 60 days). The
board's first `hello` carries it, and the service keeps only its SHA-256 hash on the board.
The account then claims the board with the key (`POST /me/claims`): at once if signed in,
or at the next sign-in in that browser, so a board made signed out is still yours once you
sign in there. The key is then forgotten. A claim succeeds only with the board's key and
only if nobody owns it yet; boards made before this (no key) belong to nobody, and can
only be taken off a list. The owner is `ownerId` on the board's settings item, and a
sparse index on it (`owner`) lists an account's boards.

**Deleting a board puts it in the owner's trash.** Only its owner can delete a board
(the trash button on its card; others' boards have the × that takes them off your list).
While it is in the trash (`trashedAt` on the settings item) nobody can open it: the
service answers `hello` with the error `board-deleted` and closes the connection, and the
accounts API closes the connections of anyone on it at that moment, through the WebSocket
API's management endpoint. Its expiry is set to 30 days after deleting (`trashDays`), so
the trash empties itself. Restoring takes `trashedAt` off and gives it 30 days from then.
"Delete forever" leaves only a tombstone (no owner, no key, `trashedAt` kept, expired at
once): nobody can open or claim it again, and the TTL and the cleanup function remove it
and its items within a day or two. Opening a deleted board shows why (the owner sees
"in your trash" and can restore it there). `GET /me` returns the boards the account owns
and its trash, read from the index.

**Signing in is Amazon Cognito's.** Email and password, the email confirmed with a
6-digit code, and a code to reset a forgotten password. The app has its own forms and
calls Cognito's API straight from the browser (`frontend/src/account/cognito.ts`), so there
is no hosted sign-in page to style or redirect to, and no SDK to ship. Cognito answers
"wrong email or password" whether or not the account exists. The browser keeps the tokens
in localStorage and stays signed in for a year, or until you sign out (which revokes the
refresh token). Creating an account asks for a birth month and year, the same way for
everyone, and refuses under 13 (the audience is 13 and up); the date is not sent or kept,
and a refusal is remembered on the device so the form can't simply be tried again.

**The accounts API** (`backend/src/account/`, routes at the top of `shared/src/account.ts`)
is one Lambda function behind an API Gateway HTTP API at `api.<domain>`. API Gateway
checks the Cognito token before the function runs, and the function only ever learns the
account's id (the token's `sub`): no email, no password. It keeps the list and the settings
in the boards' DynamoDB table, under `U#<id>` (`backend/src/store/accounts.ts`); a board on
the list is updated only by a copy opened later, so devices can send in any order.
"Delete my account" deletes every board the account owns, open or in the trash (as
"Delete forever" does, and closing the connections of anyone on them), then what the
table keeps for the account, then the Cognito user.

**In the browser** (`frontend/src/account/account.ts`) the boards list and the settings
are saved locally at once, and sent shortly after (opens and renames close together go as
one request); offline, they wait in localStorage and go when the connection is back.
Reading the list merges the account's copy with what hasn't been sent yet, newest open
per board. Signing in moves this device's boards list into the account and adopts the
account's settings (a new account takes this device's settings instead); signing out
leaves nothing of the account on the device. The board screens get the list through
`BoardList` (`frontend/src/lib/prefs.ts`): the account's when signed in, the device's
otherwise.

**Running it locally:** `npm run dev`'s server answers the accounts API at `/api/` and
stands in for Cognito at `/cognito/` (`backend/src/local/cognito.ts`, same requests and
error codes), printing the codes it would have emailed.
