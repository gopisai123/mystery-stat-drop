/**
 * Minimal Socket.IO-compatible surface over a native WebSocket.
 *
 * The existing game handlers are written against Socket.IO. Rather than
 * rewriting the authoritative game logic, this adapter implements the small
 * subset of the Socket.IO server API that the handlers actually use.
 *
 * Wire protocol (JSON text frames):
 *   client -> server: { e: event, d?: payload, a?: ackId }
 *   server -> client: { e: event, d?: payload }
 *   server -> client: { a: ackId, d: [...callbackArgs] }
 */

type Listener = (...args: unknown[]) => void;

export interface WsLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  accept?: () => void;
  addEventListener(type: string, listener: (event: { data?: unknown }) => void, options?: { once?: boolean }): void;
}

type IncomingMessage = { e?: unknown; d?: unknown; a?: unknown };

export class GameSocket {
  readonly id: string;
  data: Record<string, unknown> = {};
  handshake: { auth: { clientId?: string } };
  connected = true;
  readonly rooms = new Set<string>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly ws: WsLike;
  private closed = false;
  onClose: (() => void) | null = null;

  constructor(id: string, ws: WsLike, clientId: string) {
    this.id = id;
    this.ws = ws;
    this.handshake = { auth: { clientId } };
    ws.addEventListener("message", (event) => this.receive(event.data));
    ws.addEventListener("close", () => this.finish());
    ws.addEventListener("error", () => this.finish());
  }

  on(event: string, listener: Listener) {
    const existing = this.listeners.get(event) ?? new Set<Listener>();
    existing.add(listener);
    this.listeners.set(event, existing);
    return this;
  }

  emit(event: string, ...args: unknown[]) {
    this.send({ e: event, d: args[0] });
    return this;
  }

  join(room: string) {
    this.rooms.add(room);
  }

  leave(room: string) {
    this.rooms.delete(room);
  }

  disconnect(close = false) {
    if (close) {
      try {
        this.ws.close(1000, "disconnect");
      } catch {
        // The socket is already gone; the disconnect handler still runs.
      }
    }
    this.finish();
  }

  private send(message: Record<string, unknown>) {
    if (!this.connected) return;
    try {
      this.ws.send(JSON.stringify(message));
    } catch {
      this.finish();
    }
  }

  private receive(raw: unknown) {
    if (typeof raw !== "string") return;
    let message: IncomingMessage;
    try {
      message = JSON.parse(raw) as IncomingMessage;
    } catch {
      return;
    }
    if (typeof message.e !== "string") return;
    const handlers = this.listeners.get(message.e);
    if (!handlers?.size) return;
    const ack = typeof message.a === "number"
      ? (...args: unknown[]) => this.send({ a: message.a as number, d: args })
      : undefined;
    const args: unknown[] = [];
    if (message.d !== undefined) args.push(message.d);
    if (ack) args.push(ack);
    for (const handler of [...handlers]) handler(...args);
  }

  private finish() {
    if (this.closed) return;
    this.closed = true;
    this.connected = false;
    this.rooms.clear();
    for (const listener of this.listeners.get("disconnect") ?? []) listener("transport close");
    this.onClose?.();
  }
}

export class GameServer {
  private readonly socketsById = new Map<string, GameSocket>();
  private readonly connectionListeners: Listener[] = [];
  readonly sockets = { sockets: this.socketsById };

  on(event: string, listener: Listener) {
    if (event === "connection") this.connectionListeners.push(listener);
    return this;
  }

  to(target: string) {
    return {
      emit: (event: string, ...args: unknown[]) => {
        const direct = this.socketsById.get(target);
        if (direct) {
          direct.emit(event, ...args);
          return;
        }
        for (const socket of this.socketsById.values()) {
          if (socket.rooms.has(target)) socket.emit(event, ...args);
        }
      },
    };
  }

  accept(ws: WsLike, clientId: string) {
    ws.accept?.();
    const socket = new GameSocket(crypto.randomUUID(), ws, clientId);
    this.socketsById.set(socket.id, socket);
    socket.onClose = () => this.socketsById.delete(socket.id);
    for (const listener of this.connectionListeners) listener(socket);
    return socket;
  }
}
