import { getFrontendOrigins } from "../src/config/frontend-origins.js";
import { GameRoom, type Env } from "./game-room.js";

export { GameRoom };

function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  const allowOrigin = origin && allowed.includes(origin) ? origin : allowed[0] ?? "*";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origins = getFrontendOrigins(env.FRONTEND_ORIGIN);

    if (url.pathname === "/health") {
      return Response.json({ ok: true }, { headers: corsHeaders(request.headers.get("Origin"), origins) });
    }

    if (url.pathname !== "/ws") return new Response("Not found", { status: 404 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const origin = request.headers.get("Origin");
    if (origin && !origins.includes(origin)) {
      return new Response("Origin not allowed", { status: 403 });
    }

    const id = env.GAME_ROOM.idFromName("global");
    return env.GAME_ROOM.get(id).fetch(request);
  },
} satisfies ExportedHandler<Env>;
