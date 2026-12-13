# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

GrooveBoard is a simple, real-time collaborative whiteboard designed for ease of use (even for younger users; audience 13+). It is in **Phase 1**: the full app and a serverless realtime service are built, tested and live at `grooveboard.online` (every merge to `main` deploys); Milestone 1's last checks are open (`docs/todo.md`). Design: `docs/architecture.md`. Plans: `docs/roadmap.md`.

## Current Repo State

npm workspaces (root `package.json`), Node 26 (`.nvmrc`; `engines` + `engine-strict` in the root `.npmrc`), TypeScript 6 strict, Vitest, ESLint (root `eslint.config.js`).

- `shared/` — the board model (`model.ts`), wire protocol and validation (`protocol.ts`), board reducer (`board.ts`), hybrid logical clock, ids, generated names, limits (`limits.ts`), what an account keeps and the accounts API's routes and checks (`account.ts`). Imported as `@grooveboard/shared` by both sides, straight from source.
- `backend/` — the realtime service and the accounts API. `src/realtime/app.ts` is the logic (connect, disconnect, messages), independent of AWS; `lambda.ts` adapts it to API Gateway WebSocket events; `sender.ts` posts to connections. Storage behind the `Store` interface (`src/store/`): `DynamoStore` (single table, layout in `dynamo.ts`) and `MemoryStore`, both run through the same contract tests. `src/account/` is the accounts API (`app.ts` the logic, `lambda.ts` for API Gateway's HTTP API; the account's id comes from the Cognito token API Gateway checked), storing through `AccountStore` (`src/store/accounts.ts`: memory and DynamoDB, same contract tests). `src/signup/` is Cognito's pre sign-up trigger (links a first Google sign-in to the email account with the same address; refuses a password sign-up for an address that uses Google). `src/cleanup/` deletes boards whose TTL expired; `src/breaker/` is the cost breaker (ported from the wnit project). `src/local/server.ts` runs the same apps on one local port (the WebSocket, the accounts API at `/api/`, and a stand-in for Cognito at `/cognito/` from `src/local/cognito.ts`, which prints the email codes and has a pretend Google), in memory or on DynamoDB Local with `DYNAMODB_ENDPOINT`. `build.mjs` bundles each Lambda with esbuild into `dist/<name>/index.mjs`.
- `frontend/` — Vite 8 + React 19, Vitest + React Testing Library (jsdom). `src/realtime/session.ts` (`BoardSession`) is the protocol client: joining, outbox, reconnects, batching, pacing by room size, per-person undo; React reads it with `useSyncExternalStore` (`useBoardSession.ts`). `src/drawing/` is pure, tested logic: `gestures.ts` turns press-drag-release into board changes per tool (including the move tool's selection), `transform.ts` moves/resizes/turns groups of items, `recognize.ts` snaps held pen strokes to shapes, `render.ts` draws items on a canvas. `src/components/` is the UI ported from the prototype: `Landing` is the page at `/` (new here, or coming back with this device's boards; `/new` starts a board; Sign in, Create account and Your account open `AccountModal`, the account forms), `Whiteboard` composes the board screen. `src/account/` is accounts: `cognito.ts` calls Cognito's API from the browser (no SDK) and its OAuth endpoints for "Continue with Google" (back at `/signed-in`), `account.ts` (`Account`) holds who is signed in and keeps the account's boards list and settings (saved locally, sent in batches, merged on read; React reads it with `useAccount.ts`), claims the boards started in this browser and deletes, restores and empties the trash, `age.ts` the 13-and-up check. `src/lib/`: geometry, undo history, routes (`route.ts`), the creator keys of boards started in this browser (`creatorKeys.ts`), localStorage prefs and the list of your boards (`BoardList`: this device's, or the account's from `account.boards`), which fingers and pens are down (`pointers.ts`: palm, pinch or drawing finger). Styles: `src/styles/app.css` (the prototype's tokens and themes). Plain HTML pages for search and link previews (`about/`, `jamboard-alternative/`, styled by `src/site/site.css`, no JavaScript) are listed in `vite.config.ts`, the CloudFront router and `public/sitemap.xml`; `src/site/site.test.ts` checks they agree. `VITE_WS_URL` points it at the realtime service (default `ws://<host>:3001`); `VITE_API_URL`, `VITE_COGNITO_URL`, `VITE_COGNITO_CLIENT_ID` and `VITE_COGNITO_DOMAIN` (Google sign-in; `off` hides it) at the accounts API and Cognito (defaults: the local server, `src/config.ts`).
- `infra/` — `template.yaml` (SAM: S3 + CloudFront site, API Gateway WebSocket API, Cognito user pool (and Google sign-in, when the deploy has a Google client), accounts HTTP API, Lambdas, DynamoDB, ACM, Route 53, breaker), `deploy.sh` (settings live here), `github-deploy-role.yaml` (OIDC role trusting only `main`), `README.md` (setup, accounts, breaker, costs).
- `.github/workflows/` — `ci.yml` (every push: lint, types, tests with DynamoDB Local, builds, cfn-lint), `deploy.yml` (merge to `main` deploys, through the `AWS_DEPLOY_ROLE_ARN` secret), `breaker.yml` (status/off/on by hand).
- `grooveboard-claude-design/` — the original **design prototype** (open `GrooveBoard.html`; React UMD + in-browser Babel). Reference only; not built or deployed.
- `docs/` — architecture, roadmap, todo.

The repository is public: never commit the AWS account ID, credentials, or personal details (deploy logs mask the account ID; the role ARN and notify email are GitHub secrets).

### Prototype files (`grooveboard-claude-design/`)

- `GrooveBoard.html` — entry point; loads React, Babel, and the JSX files
- `GrooveBoard - Variants.html` — gallery rendering multiple states side-by-side
- `styles.css` — design tokens via CSS custom properties (`--gb-paper`, `--gb-ink`, etc.)
- `whiteboard.jsx` — main editor screen (state lives here: tool, color, paths, stickies, page, history)
- `whiteboard-parts.jsx` — `DrawCanvas`, `Sticky`, `LiveCursor`, `Toolbar`
- `home.jsx` — board picker / home screen
- `boards-drawer.jsx` — side drawer for saved boards
- `tweaks-panel.jsx` — live design-tweaks UI (theme, toolbar position, page size, etc.)
- `icons.jsx` — inline SVG icons
- `design-canvas.jsx` — scaffolding used **only** by `GrooveBoard - Variants.html`; not part of the runtime app

### Prototype caveats

- No imports/exports — files share state by attaching to `window.X` globals.
- No TypeScript — plain JSX.
- No tests — this is a design artifact.
- "Collaborators" are fake cursors animated by `setInterval`. No WebSocket connection.
- State is local React state; nothing persists.

## Data Model (in the prototype; the app's model is in `shared/src/model.ts`)

A page's strokes live in `paths[pageIndex]`, an array of:

```js
{
  id: string,
  tool: 'pen' | 'highlighter' | 'shape',
  points: { x: number, y: number }[],   // page-logical coords, not screen coords
  color: string,
  size: number,
}
```

Stickies are stored separately: `stickies[pageIndex]` is an array of `{ id, x, y, color, rot, text }`.

Coordinates are **logical page coordinates** (page is 1100×850 logical px for letter); the page DOM is `transform: scale(activeScale)` to fit the viewport. Click handlers divide by `activeScale` to recover logical coords.

## Development Commands

Prototype (no build step):
```bash
cd grooveboard-claude-design && python3 -m http.server 8000   # open /GrooveBoard.html
```

The app (from the repository root):
```bash
npm install
npm run dev            # realtime service (ws://localhost:3001, in memory) + Vite (http://localhost:5173)
npm run dev -- --host  # the same, reachable from a phone or tablet on the same Wi-Fi
npm run check          # lint + typecheck + all tests
npm test               # all workspaces' tests; or: npm test -w @grooveboard/frontend
npm run build          # Lambda bundles (backend/dist) + website (frontend/dist)
```

DynamoDB tests and local runs against DynamoDB Local:
```bash
docker run -d -p 8000:8000 amazon/dynamodb-local
DYNAMODB_ENDPOINT=http://localhost:8000 npm test -w @grooveboard/backend
```

Deploy (normally GitHub Actions does this on merge to `main`; setup in `infra/README.md`):
```bash
./infra/deploy.sh      # needs AWS credentials, the AWS CLI and the SAM CLI
```

## Patterns to keep

1. **Board state lives in `BoardSession`**, not React; `Whiteboard` holds only what's local (tool, page, zoom, selection, panels); children get props.
2. **Logical vs screen coordinates** — items are stored in page units (1100×850); the page is `transform: scale()`d, and pointer positions are divided back.
3. **Per-person undo with inverse operations** (`lib/history.ts`), restamped with a fresh `u` on undo/redo. Never snapshot undo: it would undo other people's work.
4. **Every client message is validated in `shared/`** before the service acts on it; add a field there first, with a test.
5. **Mind the per-message bill:** anything sent often (cursors, live ink, drags) is batched or paced by room size and skipped when nobody else is on the board.
6. **`useLayoutEffect` for layout reads** — fit-zoom is computed before paint, to avoid one-frame flashes.
7. **An account's data goes through `Account`** (`frontend/src/account/account.ts`): screens take a `BoardList` and never read the account's storage or call the API themselves.
8. **CSS-variable theming** — `data-theme="x"` on `<html>` swaps the whole palette.

## Checking layout changes

After any change to layout or styles, look at every screen it touches in a real browser (Playwright's Chromium, against `npm run dev`) at these sizes before calling it done. Check the landing page in all its versions (new here, with boards on the device, and signed in), a board, and any panel you changed:

- Phones: iPhone SE 320×568, iPhone 13 390×664 (Playwright device presets: they set touch and the pixel ratio)
- iPads: iPad mini 768×1024 and 1024×768, iPad Pro 11" 834×1194 and 1194×834 (presets)
- Chromebooks, where many students are: 1366×657 (a 1366×768 screen less Chrome's bars) and 1536×754 (1920×1080 at 125%), with touch
- Desktop: 1280×800

Look for things cut off, squeezed or scrolling sideways, controls overlapping (toolbar, top bar, page and zoom controls), and the main button below the fold. Measure what you can (bounding boxes, `scrollWidth`), then look at the screenshots.

## Planning docs

- `docs/roadmap.md`: vision, the current milestone in detail, decisions, later phases sketched
- `docs/todo.md`: the task list (Now / Next / Risks / Someday / Done)
- `docs/architecture.md`: how it works and why (sync model, costs, limits, retention)
- `infra/README.md`: AWS setup, the cost breaker, what it costs

Don't copy plan content into this file; point to those instead.

## Pull request descriptions

Open every PR with a short opener a human can read in ten seconds, and fold the rest away:

```markdown
One to three plain sentences: what changed and why it matters, in words a user
or reviewer recognizes. Add a screenshot when the change is visible.

<details>
<summary>Details (written by Claude Code)</summary>

The full description: summary of changes, verification, caveats, follow-ups.

</details>
```

- The opener is a draft for the owner's judgement. Make it the one thing worth reading; leave file lists, test counts and caveats for the details.
- Nothing inside `<details>` may be something the reader must know before merging (a breaking change, a manual step, a risk). Put that in the opener.
- Leave a blank line after `<summary>` and before `</details>` so GitHub renders the Markdown inside.

## Wire protocol

JSON messages over one WebSocket per board (`wss://ws.grooveboard.online/?board=<uuid>`), defined and validated in `shared/src/protocol.ts` (the comment at its top is the summary):
- Browser → service: `hello {name, color, page?, key?}` (`key`: the creator key of a board this browser started, so an account can claim it), `add {page, items}`, `update {page, items}`, `del {page, ids}`, `clear {page}`, `meta {meta}`, `cursor {page, x, y}`, `live {page, ink}`, `page {page}`, `ping`
- Service → browser: `welcome {you, peers, meta}`, `state {items, done}` (the board, in chunks, after `welcome`), `add` / `update` / `del` / `meta` (someone's change), `join {peer}`, `leave {id}`, `page {from, page}` (peers carry `page` too, for follow mode), `cursor {from, …}`, `live {from, page, ink}`, `error {code, message}` (`board-deleted` is followed by the service closing the connection)
- Items carry `t` (creation time: drawing order) and `u` (last change: last writer wins per item). `clear` is answered with `del` to everyone, sender included.

The accounts API (HTTPS at `api.grooveboard.online`, a Cognito access token as `Authorization: Bearer`) is listed at the top of `shared/src/account.ts`, which also validates its bodies; how accounts work: `docs/architecture.md`, "Accounts".
