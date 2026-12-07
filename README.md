# Mystery Stat-Drop

Multiplayer cricket guessing game with a Next.js client and server-authoritative Express/Socket.IO game server.

## Project overview

Mystery Stat-Drop lets friends join a four-letter room, split into two teams, and race to identify cricket players from progressively easier clues. The backend owns membership, teams, rounds, buzz arbitration, answers, scoring, timers, and match completion. The root `players.json` is the sole player and clue dataset.

## Technology stack

- Frontend: Next.js 16, React 19, TypeScript, Tailwind CSS 4, Motion, Socket.IO Client
- Backend: Node.js, Express 5, TypeScript, Socket.IO
- State: in-memory room state on the backend

## Project structure

- `frontend/` - Next.js user interface
- `backend/` - Express and Socket.IO game server
- `players.json` - read-only source of player names and clues
- `backend/src/game/` - clue, buzz, answer, and scoring logic
- `backend/src/rooms/` - room membership and lifecycle
- `backend/src/sockets/` - Socket.IO events and server authority

## Prerequisites

- Node.js 22 or newer
- pnpm 10

## Run locally

Use two terminals from the repository root:

```powershell
cd backend
pnpm install
pnpm dev
```

```powershell
cd frontend
pnpm install
pnpm dev
```

Open `http://localhost:3000`.

The backend runs on `http://localhost:4000`; during development the frontend defaults to that URL. To use another backend URL, set `NEXT_PUBLIC_GAME_SERVER_URL` before building/running the frontend. In production, set this to the absolute public backend origin; it is embedded in the frontend build, so redeploy after changing it. The frontend connects using the `/socket.io/` path and starts with polling before upgrading to WebSocket. To use another frontend origin, set `FRONTEND_ORIGIN` before running the backend.

`players.json` remains at the repository root and is read only by the backend. Do not expose it through the frontend or a public static route.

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
cd frontend; pnpm lint; pnpm build
cd ..\backend; pnpm typecheck; pnpm build
```

## Test

The backend test suite covers dataset integrity, player search, 60-second rounds and 15-second clue steps, buzz pauses, answer-selection timeout behavior, scoring and match completion, lockouts, rematch timer/state reset, Socket.IO match-state synchronization, host-only actions, room closure, and reconnection identity.

```powershell
cd backend
pnpm test
```

## Environment variables

- `PORT` - backend HTTP and Socket.IO port (default: `4000`)
- `FRONTEND_ORIGIN` - comma-separated allowed frontend origins (default: `http://localhost:3000`); set this to the exact deployed frontend origin on the backend host
- `NEXT_PUBLIC_GAME_SERVER_URL` - absolute frontend Socket.IO server origin (development fallback: `http://localhost:4000`; required for production)

## Deployment readiness

Before deploying, use a continuously running Node.js host for the backend; in-memory rooms require process persistence and a persistent Socket.IO connection. Suitable choices include an Azure App Service Web App, Azure Container Apps, Render, Railway, or a VM/container. Serverless-only functions are not suitable by themselves.

Deploy Next.js as the static/dynamic frontend on Vercel or an equivalent Node.js-compatible host. Set `NEXT_PUBLIC_GAME_SERVER_URL` to the public backend URL and `FRONTEND_ORIGIN` to the exact frontend origin.
