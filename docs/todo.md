# Todo: GrooveBoard

Task tracking for the current milestone. The plan behind it (phases, decisions) is in `roadmap.md`.

**Current goal:** Milestone 1. Two anonymous users on different networks draw on the same board at `grooveboard.online`.

---

## Now

The site is live; what's left of Milestone 1. Steps: `infra/README.md`, "Deploy from GitHub", step 5.

- [ ] Confirm the breaker's SNS email (if `NOTIFY_EMAIL` is set)
- [ ] Activate the `project` cost allocation tag
- [ ] Verify two people on different networks (one on a phone) can draw together
- [ ] Try it on an iPad (Safari, with an Apple Pencil if there is one) and a touch-screen Chromebook: draw with a hand resting on the screen, pinch, tap a note and type with the on-screen keyboard, double-tap and hold still with the Pencil, rotate the screen
- [ ] Run Actions → AWS breaker → `status` once, to see the estimates
- [ ] After the accounts deploy: create an account on `grooveboard.online` (the code email arrives, maybe in spam), sign in on a second device and see the same boards and name, reset the password, delete the account
- [ ] After the trash deploy: check the `owner` index finished building (DynamoDB → Tables → Indexes), start a board signed in, open it in a second browser, delete it (the second browser is sent away), restore it from the trash, delete it forever; delete an account that has boards and check they're gone

---

## Next

- [ ] End-to-end test in CI: two browsers on the local stack draw, erase, undo, reload (Playwright; today a manual script)
- [ ] Read-only share links
- [ ] Export a page as PNG
- [ ] QR code in the share dialog
- [ ] Maybe: a temporary join code (a few digits, good for ~10 minutes) for a class to type, with strict limits on wrong guesses
- [ ] Google Search Console: verify `grooveboard.online` (DNS record in Route 53) and submit `/sitemap.xml` (by hand)
- [ ] Get listed where teachers look for Jamboard replacements (AlternativeTo, teacher communities, roundup posts)
- [ ] Accounts' email through SES from `grooveboard.online`: Cognito's own sender allows ~50 emails a day and comes from `no-reply@verificationemail.com`, which school email may filter (`infra/README.md`, "Accounts")
- [ ] A privacy page (what an account keeps, the age question, deleting an account), linked from the sign-up form and the footer
- [ ] Sign in with Google (most school accounts are Google's): Cognito's hosted sign-in or Google Identity Services

---

## Risks & Mitigations

### AWS bill surprises
- [x] Cost breaker: realtime service off at $3/hour or $10/day estimated, or $50/month actual (tagged `project=grooveboard`)
- [x] Browser paces cursors and ink-in-progress by room size; they switch off in big rooms
- [x] Log groups keep 14 days
- [x] Everything tagged `project=grooveboard` (stack tags)
- [ ] Activate the `project` cost allocation tag (see Now)
- [ ] CloudFront itself has no breaker; if the site is ever flooded, consider CloudFront's flat-rate plan or a WAF rate rule

### Abuse of an open anonymous real-time service
- [x] Validation of every message (`shared/src/protocol.ts`): types, sizes, coordinates, colors, text lengths
- [x] Rate limit per connection: 200 messages per 10 s
- [x] 50 connections per IP address (salted hash; raw IPs never stored); 40 people per board
- [x] Board caps: 10,000 items, 5 MB, 20 pages
- [x] Unguessable board ids (10 random characters, `shared/src/ids.ts`); no list of boards anywhere
- [x] Generated names only (no free text that could be abusive)
- [x] Origin check on connect
- [x] Kill switch: `RealtimeDisabled=1`
- [x] Boards expire 30 days after the last visit

### Accounts
- [x] Cognito does passwords, codes and lockouts; the accounts API only sees the account id from a signed token
- [x] "Wrong email or password" whether or not the account exists; sign-up under 13 refused (asked the same way for everyone, not kept)
- [x] Accounts API: validated bodies (`shared/src/account.ts`), 1,000 boards a list, stage throttle, and the cost breaker switches it off with the realtime service
- [x] The user pool is kept if the stack goes (Retain, deletion protection)
- [x] Only the account that made a board can delete it: its claim needs the board's creator key, which only the browser that started it has (the service keeps a hash)
- [ ] Sign-up spam: Cognito's 50-a-day email cap bounds it today; add a CAPTCHA or a WAF rate rule before moving email to SES

### Credential leaks
- [x] No AWS keys anywhere: GitHub Actions uses OIDC, and the role trusts only `main`
- [x] Account ID kept out of public logs (role ARN is a secret, ID masked, outputs without it)
- [x] Never commit `.env` or `samconfig.toml`
- [x] GitHub secret scanning on

---

## Someday / Maybe

- Board history and restore
- Keep the boards on an account's list past 30 days (today a board on someone's list still expires 30 days after it was last opened)
- Change an account's email or password while signed in (today: "Forgot your password?")
- Delete a board made signed out without signing in (today the creator has to sign in on that browser, which claims it; boards from before accounts belong to nobody and can only come off a list)
- Hand a board to another account, or let a group own it (a class's teacher)
- Monetization (no ads before accounts)
- Move the realtime service to one small always-on server (Lightsail, ~$5–12/month flat; EC2 later if needed), when real use makes API Gateway's per-message bill the main cost. API Gateway bills every copy sent to the others on a board, so a class of 25 costs ~$1–1.50 an hour, and one class a day would reach the $50/month breaker. On a server the messages are free. Small change: `backend/src/local/server.ts` already runs the same `app.ts` on `ws`; add Caddy for HTTPS on `ws.grooveboard.online` and a systemd service; keep S3 + CloudFront and DynamoDB (boards stay in DynamoDB, so moving again is a DNS change). Break-even ~5–10 class-hours a month. Serverless stays while traffic is near zero (Dec 2026). Alternative to compare: Cloudflare Durable Objects (outgoing WebSocket messages free).
- Metrics and tracing (logs are structured JSON already)
- Images on the board
- More page sizes (A4, square) from the prototype
- Pressure-sensitive ink for styluses (Apple Pencil, Chromebook pens): strokes would carry a width per point
- Installable app (web app manifest and icons): its own window on a Chromebook, full screen from an iPad's home screen
- Touch-only ways to do what Shift does today (add to a selection, square shapes, turn in steps), for tablets without a keyboard

---

## Done

- Short board links (Dec 2026): a new board's address is `grooveboard.online/k7m-x4tn-p2q` instead of `/b/` and a UUID: short enough to type from a classroom screen (capitals and dashes don't matter, and there are no look-alike characters), still too many to guess. A mistyped link, or an expired board, says "No board here" instead of opening an empty board. Older links keep working. robots.txt now lists what crawlers may read, as boards are at the top of the site
- No second you, and who's here shows over the toolbar (Dec 2026): a phone that lost its connection without the service hearing (asleep, or changing network) showed up twice on the board after reconnecting, for minutes, and the other copy was sent everyone's messages. Each open page now has a seat it keeps across reconnects, and a reconnect replaces the lost connection at once. The who's-here list opens over the toolbar (it opened under a toolbar along the top), and on phones it opens under the top bar, at its right edge, rather than off the left of the screen
- Tools as they are (Dec 2026): a tap on a tool picks it with its settings, the eraser too (it used to open its menu each time). A tap on the tool in hand opens its menu, as before, and now so does pressing and holding any tool, or a right click, which picks it too. The eraser takes whole lines unless you pick the pixel eraser; that choice was saved for everyone from the first visit on, so it starts over at whole lines once
- Toolbar on a phone's top or bottom edge (Dec 2026): a toolbar put along the top no longer hangs off both sides of a phone (wider than the screen, it let the whole screen slide sideways, as on a folded Galaxy Z Fold); like the bottom one, its tools scroll sideways inside it. On phones the menus of a toolbar along the top or bottom open centered on it, instead of being cut off by the scrolling, so they show again
- Boards open at once (Dec 2026): a board opened before on this device shows straight away from a copy kept in the browser, instead of a blank page for a second or two while the service sends it; the service's copy replaces it when it arrives (changes by others appear then). A board the device hasn't opened says "Loading the board…" after half a second, so an empty page isn't taken for an empty board. Copies are deleted with the board, when it's taken off your list, and on signing out
- Deleting boards, and the trash (Dec 2026): a board belongs to the account that made it (claimed with a creator key from the browser that started it, at once or at the next sign-in there). Its owner can delete it from its card on the landing page or in the drawer: it goes to the trash, where nobody can open it (anyone on it is sent away, and sees "This board was deleted"), with Undo and a Trash dialog to restore it or delete it for good; the trash empties itself after 30 days. Deleting an account deletes every board it made. Boards from before this belong to nobody and can only be taken off a list
- Accounts (Dec 2026): Create an account and Sign in work. Email and password through Amazon Cognito, with a code by email to confirm and to reset a forgotten password; under 13 can't sign up (a birth month and year asked of everyone, not kept). An account keeps your boards list and settings (made-up name and color, theme, toolbar, switches), so they're the same on every device; signing in moves this device's boards into it. "Your account" on the landing page signs out or deletes the account. Built as the app's own forms calling Cognito, and an accounts API (`api.grooveboard.online`, HTTP API + Lambda, in the boards' table); the breaker covers it; `npm run dev` stands in for Cognito and prints the codes
- Landing page (Dec 2026): `/` no longer starts a board straight away. New here: what GrooveBoard is, a big "Start a new board" button and how it works. Coming back: "Welcome back, anonymous user", the same button, the boards opened on this device (search once the list is long; a note when one may have expired), and a note that the list is only on this device, with Create an account and Sign in. Sign in and Create account are in the header too; accounts aren't built, so they say "coming soon". `/new` starts a board (the about and Jamboard pages link there; robots.txt keeps crawlers off it). A home button on the board's top bar (and the drawer's logo) goes back to `/`. On a phone the top bar takes two rows, so the title and the settings button are no longer squeezed off the screen
- Toolbar on its best side (Dec 2026): "Auto", the new default, puts the toolbar down the left or along the bottom, whichever leaves the page more room with every tool in reach (along the bottom on a tablet held upright or a phone held sideways), and moves it when the screen turns. A side picked in Settings stays. Settings saved before then keep a side picked by hand; the old default, left, becomes Auto. The bottom toolbar only scrolls sideways on screens narrower than it, so its menus are no longer cut off on screens 500 to 720px wide
- More colors (Dec 2026): twelve drawing colors in two rows of six, each column a family, strong above and light below (new: Forest, Navy, Stone and Lavender), and eight sticky-note colors in two rows of four (new: Coral and Lime), so the color menus have no empty corner. On 320px phones the drawing colors and the shape and stamp buttons are a little smaller, so those menus fit on the screen
- Offline warning (Dec 2026): offline with changes not sent yet, the status chip turns red and says "Offline · not saved yet"; its hint says to stay on the board until GrooveBoard is back (changes wait in the tab, and leaving or closing it loses them)
- Tablets and Chromebooks (Dec 2026): a hand resting on the screen while a stylus draws no longer cancels the stroke, scrolls or zooms the page, or drags notes; a pen put down while a hand is drawing takes over; a pinch that starts on a note zooms without moving it or drawing; no browser menu on a long press or right click; a trackpad pinch anywhere on the board (Safari's gesture events too) zooms the board, not the whole site; a slightly wobbly finger tap opens a note; a fingertip near a thin line picks it with the move tool; a pen's eraser end erases; controls stay clear of the iPad home bar and notches; no stuck hover look, tap flash or Pencil magnifier on touch screens; the boards list's remove buttons show on touch screens. Stamps are 16 to 50 across (24 to start). Snapping a box is more forgiving: drawn a little off level (it snaps level), long and thin, small, with lines run on past the corners or a little slanted; trapezoids, parallelograms and a house outline stay as drawn
- First deploy (Dec 2026): deploy role stack and `AWS_DEPLOY_ROLE_ARN` secret set up; `grooveboard.online` and `ws.grooveboard.online` live; GitHub Actions deploys every merge to `main`
- Move tool works on groups (Dec 2026): drag a box to select, Shift+click to add or remove, drag to move, corners to resize, a handle to turn (rectangles, circles and stamps turned at an angle become fills; sticky notes and text stay upright). Ctrl+A selects the page. `update` now carries several items, so a group change is one message
- Filled rectangles and circles (Dec 2026): Outline / Filled in the shape options; filled shapes are hit, selected and erased across their inside
- Shape recognition (Dec 2026): with "Snap pen drawings to shapes" turned on in Settings (off by default), a rough line, circle or box drawn with the pen and held still for a moment snaps to a clean shape. Settings got a gear icon
- Follow mode (Dec 2026): tap the faces in the top bar to see who's here and on which page, and follow someone; the service keeps each connection's page for newcomers
- Panning with a mouse (Dec 2026): Space+drag, middle-button drag, or dragging the grey mat; a help panel (`?`) explains moving around, the hidden tricks and the shortcuts

- Initial design prototype committed (`grooveboard-claude-design/`, May 2026)
- Roadmap drafted; reorganized to plan one milestone in detail (Oct 2026)
- Zoom: Fit keeps the page clear of the toolbar and bars; a slider and pinch zoom from fit to 200%, never further out than fit (Dec 2026)
- Panning: zoomed in, the page can be panned until a quarter of the board is margin, so its edges are not pinned to the screen's (Dec 2026)
- First version: React frontend with the drawing surface and toolbar, and a Socket.IO relay meant for one EC2 instance (Jun–Oct 2026)
- Rewrite for serverless AWS (Dec 2026): npm workspaces (`shared`, `backend`, `frontend`); per-item sync protocol with validation; realtime service on API Gateway + Lambda + DynamoDB with a local dev server; every prototype feature in the app; cost breaker; retention; SAM template, deploy script, CI and deploy workflows. Checked with two browsers on the local stack (in memory and on DynamoDB Local), on a simulated tablet, and through a service restart with offline changes.
- Pixel eraser cuts ink into pieces instead of drawing over it (Dec 2026): a rubbed gap moves with the ink, pieces move on their own, and rubbing can bite into the edge of a thick stroke
- Stamps tool (Dec 2026): tap to put down a check, cross, star, heart, dot or arrow in any color and size. Stamps are a new item kind (`stamp`), drawn as filled outlines, so they move, erase and cut like ink
