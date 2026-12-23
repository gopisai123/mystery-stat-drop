# PROJECT NOTES

Personal notes for understanding how Mystery Stat-Drop is built and why. Not formal documentation.

> Maintenance rule: whenever a feature, architecture change, performance improvement, technology change or important bug fix is implemented, update this file (relevant sections + a new entry in **Technical Evolution**). Keep old notes; don't rewrite history.

---

## 1. What Mystery Stat-Drop is

Mystery Stat-Drop is a multiplayer cricket guessing game. A group of friends joins a private room with a four-letter code, splits into two teams, and races to name a hidden cricket player from progressively easier clues.

The core loop:

1. One player creates a room and becomes the host.
2. Others join with the room code and a display name.
3. The host assigns everyone to Team A or Team B and starts the match.
4. Each round picks a hidden player and reveals four clues over 60 seconds (one every 15 seconds): hard → medium → easy → giveaway.
5. Any eligible team can "buzz" to claim the floor. The round timer pauses and the team gets 15 seconds to collaboratively pick a player name and submit it.
6. A correct answer scores points based on how early (which clue) they answered. A wrong answer locks that team out for the rest of the round.
7. The first team to 150 points wins. The host can start a rematch from the victory screen.

The goal of the project is a complete, polished, mobile-friendly multiplayer game that can be hosted entirely on Cloudflare.

---

## 2. What is implemented

### Frontend (Next.js app)

- Landing page with game explanation, plus create-room / join-room entry modal.
- Lobby: room code (copy button), player list, team assignment controls (host only), start button with validation messages.
- Game screen: score cards, round status, clue card, timer, buzz button.
- Answer sheet (bottom sheet on mobile, inline panel on desktop):
  - search input for canonical player names,
  - scrollable result list,
  - single-tap selection on touch,
  - shared selection text for the answering team,
  - answer countdown,
  - sticky clue summary (collapsible),
  - submit button that only appears after a player is selected on mobile,
  - Enter-to-submit via the same handler as the button.
- Buzzer sound (synthesised two-tone Web Audio beep) with an ON/OFF toggle; preference kept in `sessionStorage`; audio unlocked after the first user interaction.
- Clue countdown display: per-clue 15-second countdown, four-segment progress bar, "PAUSED" state during an answer window, separate answer countdown.
- Round result screen (5 seconds), victory screen with per-team stats, rematch (host) and return-home buttons.
- Responsive/mobile work: keyboard-aware answer sheet using `visualViewport`, safe-area padding, no horizontal overflow at 360/375/390/430px.

### Backend

- Authoritative game engine: round selection, clue ladder, buzz arbitration, answer window, submission, scoring, lockouts, match completion, rematch.
- Room management: create/join/leave/close, four-letter codes, team assignment, host (creator) checks, reconnection by client identity.
- Server-authoritative timers (60-second round, 15-second clue steps, 15-second answer window, 5-second result display).
- State filtering per viewer (`safeState`): the hidden player and unrevealed clues are never sent; the selected answer is only sent to the answering team.
- Two runtimes sharing the same game code:
  - Node/Express/Socket.IO server (`backend/src/server.ts`) – legacy/local reference.
  - Cloudflare Worker + Durable Object (`backend/worker/`) – current production backend.

### Dataset

- `backend/src/data/players/`: **474 players** split into country-wise JSON files (`india.json`, `australia.json`, `england.json`, `pakistan.json`, `south-africa.json`, `new-zealand.json`, `west-indies.json`, `sri-lanka.json`, `bangladesh.json`, `afghanistan.json`) plus `others.json` for every other country. Each player keeps `id`, `name`, `country`, `role`, career status and clues for the four difficulties (usually two clues per difficulty).
- Read-only, single source of truth, bundled into the backend at build time and combined by `backend/src/data/players.ts`.

### Tests

- Backend unit/integration tests with `node:test` via `tsx`: **15 tests** covering dataset integrity, player search, round/clue timing, buzz pause, answer selection sharing, first-submission-wins, lockouts, scoring, match completion, rematch reset, host-only actions, room closure and reconnection.
- Frontend: ESLint and `next build` (TypeScript check) plus `vite build` (vinext/Cloudflare build).
- A Chrome mobile-emulation end-to-end suite exists but lives in a temporary directory (not committed).

---

## 3. Technologies and why

| Area | Technology | Why |
| --- | --- | --- |
| Frontend | Next.js 16 (App Router), React 19, TypeScript | Existing app structure; App Router gives a clean page/client-component split. |
| Styling | Tailwind CSS 4 + `tw-animate-css` | Fast utility styling; the design is custom dark cricket styling. |
| Animation | Motion | Small entrance/transition animations for panels and screens. |
| Icons | lucide-react | Consistent icon set. |
| Realtime client | Custom `GameSocket` over native WebSocket | Socket.IO cannot run on Cloudflare Workers directly; the shim keeps the component code almost unchanged. |
| Frontend hosting | Cloudflare Workers via **vinext** | The user's network blocks Vercel. vinext is Cloudflare's current recommended Next.js-on-Workers tool. |
| Backend (production) | Cloudflare Workers + Durable Objects | Workers host globally; Durable Objects provide a single stateful, WebSocket-capable instance with timers. Needed to preserve the in-memory room model. |
| Backend (legacy) | Node.js + Express 5 + Socket.IO | The original backend; still builds, runs and is covered by tests. Useful as a reference and fallback. |
| Package manager | pnpm 10 | Fast, disk-efficient, lockfiles per app. |
| Deployment CLI | `wrangler` (backend) and `cf` (frontend) | Cloudflare's official CLIs for the two deployment styles. |
| CI/CD | Cloudflare Workers Builds (GitHub integration) | Desired workflow: push to `main` → Cloudflare builds and deploys the Worker. Partially configured; see section 6. |

No database is used. Room state is in memory inside the Durable Object.

---

## 4. How the pieces work together

### The runtime picture

```
Browser (Next.js client)
   │  native WebSocket  ws(s)://<backend>/ws
   ▼
Cloudflare Worker  backend/worker/index.ts
   │  checks Upgrade header + Origin allowlist
   ▼
Durable Object "GameRoom" (single instance, name "global")
   │  holds rooms + sessions + timers in memory
   ▼
Game engine / room manager / socket handlers  (backend/src/*)
```

The frontend is a separate Worker that serves the Next.js app. It is purely the UI; all game rules live in the backend.

### Frontend

- `app/page.tsx` renders `GameApp`.
- `GameApp` owns the socket, the room state and the UI mode. It creates one `GameSocket`, registers event handlers, and renders landing / lobby / game / victory screens from `room:state`.
- `lib/game-socket.ts` is a small Socket.IO-shaped client (`on`, `emit`, ack callbacks, `timeout().emit`, `auth`, `connected`, `connect`, `close`) implemented over a native WebSocket, with automatic reconnection. It exists so the original component code needed almost no changes after leaving Socket.IO.
- The answer sheet derives its clue countdown from the server's `remainingMs` and `clueIndex`; it never runs its own round clock.

### Backend

- `worker/index.ts` is the Worker entry: `/health` (with CORS) and `/ws` (WebSocket upgrade, Origin check, forward to the Durable Object).
- `worker/game-room.ts` is the Durable Object. It accepts the WebSocket and registers the existing socket handlers.
- `worker/ws-adapter.ts` implements the small subset of the Socket.IO server API the handlers use (`io.on("connection")`, `socket.on/emit/join/leave/disconnect`, `io.to(...).emit`, `io.sockets.sockets.get`, handshake auth). Wire protocol is JSON text frames: `{ e: event, d: payload, a: ackId }`.
- `src/sockets/socket-handler.ts` is the original event logic, unchanged. It handles room creation/joining, team assignment, starting, buzzing, searching, selecting, submitting, leaving and disconnecting.
- `src/game/game-engine.ts` contains the rules: `startRound`, `buzz`, `chooseAnswer`, `submitAnswer`, `safeState`, timers and scoring.
- `src/rooms/room-manager.ts` keeps a `Map` of rooms and generates codes from an alphabet without ambiguous letters (no I/O).
- `src/types/game.ts` holds the shared types and tuning constants: 60s round, 15s clue, 15s answer window, 5s result, 150 winning score, 40/30/20/10 points.

### Why one Durable Object owns every room

The original Node server was one process holding one `Map` of rooms and one `Map` of sessions. The simplest faithful migration is one Durable Object instance that holds exactly the same maps. A DO is single-threaded and globally addressable, so behaviour matches the old process. The trade-off is scalability (see section 7).

### Realtime flow

1. Client connects to `/ws?clientId=...` (clientId comes from `localStorage`).
2. Worker validates Origin and forwards to the DO.
3. DO adapter fires the `connection` handler; on reconnect the handler finds the saved session and re-attaches the player to their room.
4. Client emits events; the DO runs the game logic and emits `room:state` (filtered per player) or other events to the right sockets.
5. Disconnects mark the player offline but keep the room/session so a reconnect restores them.

### Dataset

Each country file is imported as a JSON module (`import indiaPlayers from "./players/india.json" with { type: "json" }`) and concatenated in `players.ts`. Workers have no filesystem, so bundling at build time is the portable approach. The dataset stays read-only and out of the frontend. Country assignment comes from each player's `country` field (international side, not IPL franchise); countries without a dedicated file go to `others.json`.

---

## 5. Important decisions (and why)

1. **Server-authoritative game state.** Clients only send intentions (buzz, select, submit); the server decides everything. Prevents cheating and keeps all clients consistent. Alternative: client-side logic with peer sync – rejected because it breaks fairness and is much harder to keep consistent.

2. **Keep 60s round / 15s clue windows on the server.** The UI shows a per-clue countdown but derives it from server `remainingMs` + `clueIndex`. Alternative: a client timer – rejected because pauses, reconnects and clock drift would desynchronise players.

3. **In-memory room state in one Durable Object.** Preserves the existing model exactly, including timers and reconnect behaviour, with the smallest change. Alternative: DO per room – better scale but requires reworking the session map, room registry and broadcasts.

4. **A Socket.IO-shaped adapter instead of rewriting the handlers.** The game logic and event handling are the valuable, tested part. The adapter isolates the transport change. Alternative: rewrite all handlers to raw WebSocket – more churn and risk.

5. **A Socket.IO-shaped client shim instead of rewriting the UI.** Same idea on the frontend: one small file replaces the library, and the React components keep their existing `socket.on/emit` calls.

6. **Keep the Node/Express backend in the repo.** It is still tested, still runs, and documents the original design. It is not used by the current frontend (different transport), but it is a useful reference and rollback point.

7. **vinext instead of OpenNext for the frontend.** OpenNext's build failed on this Windows machine with a symlink `EPERM` error. vinext is Cloudflare's recommended current path and built successfully. Trade-off: vinext is newer and its `cacheComponents` support is partial, but this app is essentially a single static client page.

8. **Bundle the dataset as JSON modules** rather than copying it into a runtime path. Keeps one source of truth; no runtime filesystem needed. Alternative: generate a TS module from it at build time – rejected as duplicated data. The dataset was later split by country for easier browsing and maintenance; `players.ts` still exposes the same combined `players`, `playersById` and `searchPlayers` API.

9. **Web Crypto and portable timer types.** Workers don't have `node:crypto`'s `randomBytes` or `NodeJS.Timeout`. `crypto.getRandomValues` and `ReturnType<typeof setTimeout>` work in both runtimes.

10. **Synthesised buzzer sound (Web Audio) instead of an audio file.** No asset, no dependency, tiny code. Trade-off: autoplay policies require a user gesture first.

11. **Sound triggered by state transitions, not a new event.** An accepted buzz is already visible as `buzzingTeam` changing within the same round, so no new socket event was needed. It also guarantees the sound only plays for accepted buzzes and only once per buzz.

12. **Answer visibility per team.** `safeState` includes the selected answer only for the team with the floor; opponents get `null`. Prevented leaking the answer while still letting teammates collaborate.

13. **Origin allowlist instead of open CORS.** The Worker checks the browser Origin for WebSocket upgrades and echoes allowed origins for `/health`. It is not full authentication, but it stops arbitrary sites from opening game sockets.

14. **Production URL pinned by a build wrapper.** Vite does not override variables already present in `process.env`, so a stray `NEXT_PUBLIC_GAME_SERVER_URL=http://localhost:4000` silently won over `.env.production` and shipped a broken production build. `scripts/build-vinext.mjs` now sets the production URL explicitly before running the Vite CLI. Alternative: rely on `.env.production` – rejected because it already failed once.

15. **Separate local and production origins.** `backend/wrangler.jsonc` holds the production frontend origin; `backend/.dev.vars` (gitignored) holds `localhost` origins for local development. Wrangler loads `.dev.vars` for local dev and it overrides the config vars.

16. **IPv4 for local development.** `localhost` on Windows can resolve to IPv6 `::1`, while `wrangler dev` listens on `127.0.0.1`. Using `http://127.0.0.1:4000` avoids a confusing "connecting forever" state.

---

## 6. Problems encountered and lessons

- **Socket.IO cannot run on Workers.** Solved with the WS adapter + client shim. Lesson: isolate a transport change behind a thin compatibility layer instead of rewriting business logic.
- **No filesystem in Workers.** The dataset was read with `node:fs`; switched to a JSON module import.
- **Node-only APIs in shared code.** `node:crypto`, `NodeJS.Timeout` → Web Crypto and portable types.
- **OpenNext build failure on Windows** (`EPERM` while creating symlinks). Switched to vinext.
- **`cacheComponents` / turbopack rules partly unsupported by vinext.** The app doesn't depend on them; PostCSS handles Tailwind under vinext.
- **Vite env precedence.** Existing `process.env` values beat `.env.*` files. Reproduced by exporting `localhost:4000` and watching the production bundle contain it. Solved with the deterministic build wrapper. Lesson: verify the *deployed bundle*, not just the build command.
- **Two CLIs with different auth.** `wrangler` uses OAuth; `cf` asks for a very broad OAuth scope set (its default is essentially the whole API, ~479 scopes). Wrangler already had a narrow token. Recommended a narrowly scoped API token via `CLOUDFLARE_API_TOKEN` shared by both CLIs instead of the broad OAuth consent.
- **Workers Builds is per Worker, not per repo.** The first `play` build ran at the repository root with the default `npx wrangler deploy` and failed ("could not detect static files"). Fix: set Root directory to `frontend`, deploy command `pnpm deploy:vinext` (and for the backend: root `backend`, deploy `pnpm cf:deploy`). CI/CD is not fully verified yet.
- **Local Windows workerd instability.** Multiple stale dev servers sharing `.wrangler` state caused `SQLITE_BUSY` crashes and a silently unresponsive server. Fix: kill all project node/workerd processes, delete `backend/.wrangler`, start one instance of each. Lesson: clear local runtime state before blaming the code.
- **`localhost` vs `127.0.0.1` on Windows.** See decision 16.
- **Flaky browser E2E against production over this network.** Protocol-level tests passed repeatedly; the browser suite occasionally timed out at different points. Local browser runs pass consistently. Not fully explained; suspected network/timing or DO restarts.

---

## 7. Current limitations and possible improvements

**Implemented but limited**

- **Single Durable Object for all rooms**: simple and faithful, but one instance is one bottleneck and a single point of failure. Possible improvement: one DO per room plus a lightweight registry DO.
- **In-memory state**: a DO restart (or deployment) clears rooms. Players can reconnect while the room exists, but nothing survives a restart. Possible improvement: persist room state in DO storage / SQLite.
- **Orphaned rooms**: if every player disconnects without leaving, the room and its 100ms round ticker keep running. Possible improvement: an alarm/cleanup that ends rooms when all players are disconnected for a while.
- **No authentication**: identity is a UUID in `localStorage`; anyone with the room code can join, and host status depends on that identity. Appropriate for a friends game; not for public matchmaking.
- **No rate limiting / abuse protection** on room creation or events.
- **Search returns at most 8 players** with simple substring matching. Could add fuzzy matching or pagination.
- **Clue quality inconsistency in the dataset**: many "hard" clues name the player's country or are record statements that give it away. This is content work, not a logic bug, and the dataset is intentionally left untouched.
- **No committed end-to-end test suite**: the Chrome mobile suite lives in a temp folder. Could be added to the repo with a test runner.
- **Two frontend toolchains**: `next dev`/`next build` for local Next.js development and vinext/Vite for Cloudflare. This is deliberate (both work) but adds cognitive overhead.
- **vinext is young** and has partial Next.js parity, especially around Cache Components. This app is simple enough that it doesn't matter today.

**Deployment-related**

- Vercel and Render deployments still exist; they must be removed only after Cloudflare is fully verified (per the user's rules).
- Workers Builds CI/CD is configured per Worker and was still being fixed (root directory / deploy command) at the time of writing.
- The `play` Worker URL is `https://play.circverse.workers.dev`; the backend is `https://mystery-stat-drop-api.circverse.workers.dev`. A custom domain would look nicer and could replace the `workers.dev` URLs.
- Frontend deploy uses `cf`; backend uses `wrangler`. A shared, narrowly scoped API token is the recommended way to avoid two OAuth logins.

---

## Technical Evolution

### Phase 1 – Original game

Next.js frontend + Express/Socket.IO backend in one repo. Rooms in memory, server-authoritative rules, `players.json` dataset. Works locally; suitable for a Node host.

### Phase 2 – Mobile and gameplay polish

Reworked the mobile answer UI (bottom sheet above the keyboard, sticky clue summary, scrollable results, single-tap selection), added Enter-to-submit with duplicate guards, a buzzer sound with toggle and session persistence, a per-clue 15s countdown with a four-segment indicator, a separate answer countdown, and responsive tuning across 360–430px. Backend gained team-only selected-answer visibility and tests for it.

Why: the game was playable on desktop but awkward on phones, and the single 60-second timer made the clue cadence hard to read.

### Phase 3 – Move hosting to Cloudflare

Motivation: Vercel is unreachable on the user's college Wi-Fi. Requirements: keep the game identical, only move hosting.

- Backend: added a Worker entry, a `GameRoom` Durable Object and a native-WebSocket adapter that mimics Socket.IO; reused the game engine, room manager and handlers unchanged. Adapted the dataset loading, randomness and timer types for Workers.
- Frontend: migrated to vinext after OpenNext failed on Windows; replaced `socket.io-client` with a small `GameSocket` shim.
- Verified with the backend test suite, Workers typecheck, Next build, vinext build, a protocol-level e2e script against `wrangler dev`, and the Chrome mobile suite against the full local Workers stack.

### Phase 4 – Production deployments

- Backend deployed to `mystery-stat-drop-api.circverse.workers.dev`.
- Frontend deployed to `cricverse.circverse.workers.dev`, then renamed to the `play` Worker for a cleaner URL: `play.circverse.workers.dev`.
- Backend `FRONTEND_ORIGIN` updated to the frontend origin and redeployed.
- Old Vercel/Render deployments intentionally kept for now.

### Phase 5 – Environment and auth hardening

- Found and fixed the Vite env precedence bug (production bundle embedded `localhost:4000`). Added `scripts/build-vinext.mjs` and made `deploy:vinext` use it with `--skip-build`.
- Investigated Cloudflare auth: `cf`'s default OAuth asks for nearly every API scope. Recommended a narrowly scoped API token via `CLOUDFLARE_API_TOKEN` shared by `cf` and `wrangler`.
- Set up (in progress) Workers Builds for GitHub-based CI/CD with per-Worker root directories.

### Phase 6 – UI refinement and local dev fixes

- Removed the redundant "Start typing to find the player." box.
- Mobile submit button now appears only after a player is selected, so it no longer covers the search results.
- Local dev now targets `127.0.0.1:4000` to avoid the Windows IPv6/`localhost` mismatch.
- Investigated a local WebSocket failure: root cause was stale workerd processes locking local Durable Object SQLite state, not the handshake code. Clearing processes and `backend/.wrangler` restored it; verified SERVER CONNECTED in the browser.

### Phase 7 – Country-wise dataset

Moved the single root `players.json` into `backend/src/data/players/`, one file per major cricket country plus `others.json` for the rest (Ireland, Nepal, Zimbabwe, Netherlands, United States, Scotland, Namibia). `players.ts` now imports the eleven files and concatenates them, keeping the same exported API.

Why: the dataset is large (474 players, 3,614 clues) and one flat file is hard to browse, review or extend by country. Splitting it keeps each country's content together without changing how the game consumes it.

How we ensured nothing changed: a one-off script grouped players by their existing `country` field, wrote the files, then re-read the union and deep-compared every player against the original by `id`, including clue text, difficulty and source URLs. It also checked duplicate IDs, duplicate names and missing clue categories. Result: 474 players and 3,614 clues before and after. The original root file was deleted only after this check passed. All 15 backend tests, backend typecheck/build, Workers typecheck, `wrangler deploy --dry-run`, and frontend lint/build still pass.

Trade-off: `players.ts` must keep the import list in sync when a new country file is added. A missing import would silently drop players, so the dataset integrity test remains the safety net.

### Planned / under consideration

- Per-room Durable Objects for scale.
- Persistence of rooms across DO restarts.
- Cleanup of abandoned rooms.
- Committing the browser E2E suite.
- Custom domain for frontend and backend.
- Finally decommissioning Vercel and Render once Cloudflare is fully verified.
