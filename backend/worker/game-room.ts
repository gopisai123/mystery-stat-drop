import { DurableObject } from "cloudflare:workers";
import type { Server } from "socket.io";
import { registerSockets } from "../src/sockets/socket-handler.js";
import { GameServer } from "./ws-adapter.js";

export interface Env {
  GAME_ROOM: DurableObjectNamespace;
  FRONTEND_ORIGIN?: string;
}

/**
 * A single Durable Object instance owns every room, exactly like the current
 * single-process Express server. That preserves the existing in-memory room
 * model, timers, session map and reconnect behaviour without changing the
 * authoritative game logic.
 */
export class GameRoom extends DurableObject<Env> {
  private readonly server = new GameServer();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    registerSockets(this.server as unknown as Server);
  }

  fetch(request: Request): Response {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const clientId = new URL(request.url).searchParams.get("clientId") ?? "";
    this.server.accept(server, clientId);
    return new Response(null, { status: 101, webSocket: client });
  }
}
