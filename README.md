# Mystery Stat-Drop

Multiplayer cricket guessing game with a Next.js client and server-authoritative Express/Socket.IO game server.

## Project overview

Mystery Stat-Drop lets friends join a four-letter room, split into two teams, and race to identify cricket players from progressively easier clues. The backend owns membership, teams, rounds, buzz arbitration, answers, scoring, timers, and match completion. The country-wise dataset in `backend/src/data/players/` is the sole player and clue source.

## Technology stack

- Frontend: Next.js 16, React 19, TypeScript, Tailwind CSS 4, Motion
- Frontend hosting: Cloudflare Workers via vinext (Vite)
- Backend hosting: Cloudflare Workers with a Durable Object holding the authoritative room state
- Transport: native WebSockets (a small Socket.IO-shaped adapter keeps the existing handlers unchanged)
- Legacy Node server: Express 5 + Socket.IO, kept in `backend/src` for local reference and tests
- State: in-memory room state inside one Durable Object instance (same single-process model as before)

## Project structure

- `frontend/` - Next.js user interface
- `backend/` - Express and Socket.IO game server
- `backend/src/data/players/` - read-only player and clue dataset, split by country
- `backend/src/game/` - clue, buzz, answer, and scoring logic
- `backend/src/rooms/` - room membership and lifecycle
- `backend/src/sockets/` - Socket.IO events and server authority

## Prerequisites

- Node.js 22 or newer
- pnpm 10

## Run locally

Use two terminals from the repository root. The Cloudflare Workers backend:

```powershell
cd backend
pnpm install
pnpm cf:dev
```

The frontend:

```powershell
cd frontend
pnpm install
pnpm dev
```

Open `http://localhost:3000`.

The Cloudflare backend runs on `http://127.0.0.1:4000` in local dev (configured in `backend/wrangler.jsonc`), which is the frontend's development default. `127.0.0.1` is used instead of `localhost` because on Windows `localhost` can resolve to IPv6 `::1` while Wrangler listens on IPv4 only. To use another backend URL, set `NEXT_PUBLIC_GAME_SERVER_URL` before building/running the frontend. In production, set this to the absolute public backend origin; it is embedded in the frontend build, so redeploy after changing it. The frontend connects to `<backend origin>/ws`. To use another frontend origin, set `FRONTEND_ORIGIN` before running the backend.

The Vite-based Cloudflare frontend can also be run directly:

```powershell
cd frontend
pnpm dev:vinext   # Vite dev server on http://localhost:3001
pnpm build:vinext # production Workers build
pnpm start:vinext # preview the built Worker locally
```

`vinext` loads `cloudflare.config.ts`, which needs Node.js 22.18 or newer. On Node 22.17 set `NODE_OPTIONS=--experimental-strip-types`.

The original Node/Express/Socket.IO server still runs with `pnpm dev` in `backend`, but the frontend now speaks the Cloudflare WebSocket protocol, so the two are not interchangeable.

The player dataset lives in `backend/src/data/players/` (one JSON file per country plus `others.json`) and is bundled read-only into the backend Worker by `backend/src/data/players.ts`. Do not expose it through the frontend or a public static route.

## How to play

1. One player creates a room.
2. Share the four-letter room code.
3. The room creator assigns every player to Team A or Team B.
4. The creator starts the match.
5. Read clues as they arrive every 15 seconds during the 60-second round.
6. Buzz as a team, collaboratively select a canonical player name, and submit within 15 seconds.
7. A wrong answer locks that team out of the current round.
8. The first team to reach 150 points wins.
9. Review the five-second round result; the next round starts automatically. The host can start a rematch from the victory screen.

## Validate

```powershell
cd frontend; pnpm lint; pnpm build; pnpm build:vinext
cd ..\backend; pnpm typecheck; pnpm build; pnpm cf:typecheck
```

## Test

The backend test suite covers dataset integrity, player search, 60-second rounds and 15-second clue steps, buzz pauses, answer-selection timeout behavior, scoring and match completion, lockouts, rematch timer/state reset, Socket.IO match-state synchronization, host-only actions, room closure, and reconnection identity.

```powershell
cd backend
pnpm test
```

## Environment variables

- `PORT` - legacy Node backend HTTP and Socket.IO port (default: `4000`)
- `FRONTEND_ORIGIN` - comma-separated allowed frontend origins. Production value lives in `backend/wrangler.jsonc`; local development overrides it in `backend/.dev.vars` (gitignored).
- `NEXT_PUBLIC_GAME_SERVER_URL` - absolute frontend backend origin (development fallback: `http://localhost:4000`; production value in `frontend/.env.production`). The client appends `/ws`.
- `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` - only needed to deploy to Cloudflare.

## Deploy to Cloudflare

Both pieces run on Cloudflare Workers. The backend is a Worker with one Durable Object instance (`GameRoom`) that owns every room, exactly like the old single Node process. The frontend is the existing Next.js app deployed with vinext.

| Piece | Worker name | URL |
| --- | --- | --- |
| Backend | `mystery-stat-drop-api` | https://mystery-stat-drop-api.circverse.workers.dev |
| Frontend | `play` | https://play.circverse.workers.dev |

Backend (applies the `FRONTEND_ORIGIN` allowlist from `backend/wrangler.jsonc`):

```powershell
cd backend
pnpm cf:deploy
```

Frontend (`NEXT_PUBLIC_GAME_SERVER_URL` is inlined at build time from `frontend/.env.production`):

```powershell
cd frontend
pnpm deploy:vinext
```

The Durable Object keeps rooms in memory, like the previous Node process, so a Worker/DO restart clears active rooms. Players reconnect to their room and player identity while the room still exists.

### Deployment readiness

Cloudflare Workers is the production target for both frontend and backend. The Durable Object preserves the single-process, in-memory room model and the authoritative timers. Keep the previous Vercel/Render deployments available until the Cloudflare deployment has been verified end to end.
