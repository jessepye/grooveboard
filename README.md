# GrooveBoard

A simple whiteboard to draw on together. Open a link, share it, and everyone on it sees
each other's drawing as it happens. No account needed; with one, your boards and settings
follow you to every device.

Pen, highlighter, eraser, shapes, sticky notes, text, a laser pointer, pages, and live
cursors, on a fixed page that works with a mouse, a finger or a stylus.

## Run it on your computer

Needs Node 26 (`.nvmrc`).

```bash
npm install
npm run dev        # the realtime service on :3001 and the app on http://localhost:5173
```

Open http://localhost:5173 in two windows (the second with the first one's address) and
draw. Boards are kept in memory until you stop it. To try accounts, Create an account
there: the confirmation code is printed where `npm run dev` runs, instead of emailed.

```bash
npm run check      # lint, types, and every test
npm run build      # the Lambda bundles and the website
```

## How it's put together

- `frontend/`: the React app (from the design prototype in `grooveboard-claude-design/`)
- `backend/`: the realtime service, which runs on AWS Lambda behind an API Gateway WebSocket API, and the accounts API (Lambda behind an HTTP API; sign-in is Amazon Cognito)
- `shared/`: the board model and wire protocol both sides use
- `infra/`: the AWS stack and how to deploy it ([infra/README.md](infra/README.md))

More: [docs/architecture.md](docs/architecture.md) (design), [docs/roadmap.md](docs/roadmap.md) (plans).
