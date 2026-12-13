# Project Roadmap: GrooveBoard

**Vision:** An extremely simple, instant-access, real-time collaborative whiteboard: open a link and draw together, no account needed. Simple enough that a child could figure it out without help; intended for ages 13 and up. Optional accounts keep your boards and settings across devices; later, a way to pay for it. Built cloud-native on AWS.

How this file works: the current milestone is planned in detail, the rest of the current phase is listed, and later phases are only sketched. Task-level tracking lives in `todo.md`.

---

## Phase 1: Real-time anonymous collaboration

### Milestone 1 — people draw together on a deployed board (deployed; last checks open)

**Done when:** two anonymous users on different networks open the same board URL at `grooveboard.online` and see each other's work live, and the board survives a refresh.

Built in December 2026, as a rewrite on a serverless design (`docs/architecture.md`):
- The whole prototype as a typed, tested React app: pen, highlighter, pixel and whole-stroke eraser, shapes, sticky notes, text, laser pointer, move tool, pages, zoom (fit to 200%: slider, pinch), live cursors, themes, the toolbar on whichever side leaves the page most room (or one you pick), share link, boards drawer, touch and stylus input; a landing page at `/` with the boards opened on this device
- Realtime service: API Gateway WebSocket API + one Lambda function + DynamoDB, with validation, rate limits, board caps, a kill switch and a cost breaker
- Per-item sync with per-person undo; offline changes kept and sent on reconnect
- 30-day retention through DynamoDB TTL
- Deploys from GitHub Actions through OIDC (no stored keys); CI on every push
- Optional accounts, brought forward from Phase 3: Cognito sign-in, and the boards list and settings kept per account (`docs/architecture.md`, "Accounts")

Deployed in December 2026: `grooveboard.online` is live, and every merge to `main` deploys. Remaining: checking two people on different networks, and the after-deploy steps (`todo.md`).

### Decided

- **Hosting: serverless on AWS (Dec 2026).** Replaces the one-EC2-plus-Netlify plan: S3 + CloudFront for the site, API Gateway WebSockets + Lambda + DynamoDB for the realtime service, the same GitHub Actions → AWS setup as the wnit project. Idle cost is the hosted zone only; use is billed per message (`infra/README.md`, "What it costs").
- **Sync model: per-item operations, last writer wins per item (Dec 2026).** Replaces the Oct 2026 Yjs decision, which assumed a long-running server holding each board in memory. Why: `docs/architecture.md`, "Sync model". Per-user undo and presence, the reasons for Yjs, are covered.
- **Audience: 13 and up.** Not directed at under-13s, which keeps COPPA out of scope. No ads before accounts exist. Names are generated, never typed.
- **Accounts: Amazon Cognito, in the app's own forms (Dec 2026).** Email and password with an emailed code; the Lite tier is free for the first 10,000 people a month and stays in the one AWS stack. Sign-up asks everyone's birth month and year and refuses under 13, without keeping it. An account keeps the boards list and settings; a board is still open to anyone with its link, and still goes after 30 days. Continue with Google followed (Dec 2026, also through Cognito, at no extra cost): a new account is asked the same age question before it is used, and one email is one account (Google links to an email account with the same address).
- **Board retention: 30 days** after the board was last opened or changed (DynamoDB TTL).
- **Boards belong to the account that made them; deleting goes through a trash (Dec 2026).** Only the maker can delete a board (proved by a creator key from the browser that started it, so no board can be taken over by someone who only has its link). A deleted board stays in the trash for 30 days, closed to everyone, then goes; deleting an account deletes the boards it made. Boards made without an account stay deletable by nobody, until their maker signs in on that browser. How: `docs/architecture.md`, "Accounts".
- **Cost limits:** the breaker switches the realtime service off at $3 an hour or $10 a day (estimated), or $50 in a month (actual bill, the earlier kill line).

### Next in Phase 1

- An end-to-end browser test in CI (two browsers on the local stack; the check exists as a manual script)
- Image paste and export a page as PNG
- Read-only share links
- A QR code in the share dialog, for joining from a tablet

---

## Later phases (sketch)

- **Phase 2: Scale and durability.** Memorable board URLs. Board history and restore. If per-message pricing becomes the main cost, compare a small always-on WebSocket service (Lightsail, EC2 or Fargate) against API Gateway at the usage seen (notes in `todo.md`, Someday). Initial monetization (no ads before accounts; see the audience decision above).
- **Phase 3: A paid tier.** Optional sign-in is built (Dec 2026); next to it: boards kept as long as an account wants them, a dashboard, and a subscription (Stripe or Paddle).
- **Phase 4: Production readiness.** Observability (structured logs are in; metrics, tracing), performance work, WAF, security audits, cost review.
