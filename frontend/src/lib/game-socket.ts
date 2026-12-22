/**
 * A small Socket.IO-shaped client over a native WebSocket.
 *
 * The application only uses `on`, `emit` (with optional acknowledgement),
 * `timeout().emit`, `auth`, `connected`, `connect` and `close`, so this keeps
 * the existing component code unchanged while talking to the Cloudflare
 * Workers backend.
 *
 * Wire protocol (JSON text frames):
 *   client -> server: { e: event, d?: payload, a?: ackId }
 *   server -> client: { e: event, d?: payload }
 *   server -> client: { a: ackId, d: [...callbackArgs] }
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (...args: any[]) => void;
type AckEntry = { callback: Handler; expectsError: boolean };

const reconnectDelayMs = (attempt: number) => Math.min(5000, 400 * 2 ** attempt);

export class GameSocket {
  connected = false;
  auth: { clientId?: string };
  private ws: WebSocket | null = null;
  private readonly listeners = new Map<string, Set<Handler>>();
  private readonly acks = new Map<number, AckEntry>();
  private ackSequence = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private manualClose = false;
  private readonly url: string;

  constructor(serverUrl: string, options: { auth?: { clientId?: string } } = {}) {
    const url = new URL(serverUrl);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = "/ws";
    url.search = "";
    this.url = url.toString();
    this.auth = options.auth ?? {};
  }

  on(event: string, handler: Handler) {
    const handlers = this.listeners.get(event) ?? new Set<Handler>();
    handlers.add(handler);
    this.listeners.set(event, handlers);
    return this;
  }

  emit(event: string, ...args: unknown[]) {
    let callback: Handler | undefined;
    if (typeof args[args.length - 1] === "function") callback = args.pop() as Handler;
    this.send(event, args, callback);
    return this;
  }

  timeout(ms: number) {
    return {
      emit: (event: string, ...args: unknown[]) => {
        const callback = typeof args[args.length - 1] === "function" ? args.pop() as Handler : undefined;
        if (!callback) {
          this.send(event, args);
          return this;
        }
        let settled = false;
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          callback(new Error("timeout"));
        }, ms);
        const wrapped: Handler = (...callbackArgs: unknown[]) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          callback(null, ...callbackArgs);
        };
        this.send(event, args, wrapped, true);
        return this;
      },
    };
  }

  connect() {
    if (this.ws || typeof window === "undefined") return this;
    this.manualClose = false;
    this.open();
    return this;
  }

  close() {
    this.manualClose = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
    this.connected = false;
    return this;
  }

  private send(event: string, args: unknown[], callback?: Handler, expectsError = false) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const message: Record<string, unknown> = { e: event };
    if (args.length > 0) message.d = args[0];
    if (callback) {
      const id = ++this.ackSequence;
      this.acks.set(id, { callback, expectsError });
      message.a = id;
    }
    this.ws.send(JSON.stringify(message));
  }

  private open() {
    const url = new URL(this.url);
    if (this.auth.clientId) url.searchParams.set("clientId", this.auth.clientId);
    const ws = new WebSocket(url.toString());
    this.ws = ws;

    ws.addEventListener("open", () => {
      this.connected = true;
      this.reconnectAttempt = 0;
      this.fire("connect");
    });
    ws.addEventListener("message", (event) => this.receive(event.data));
    ws.addEventListener("close", () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.connected = false;
      for (const entry of this.acks.values()) {
        if (entry.expectsError) entry.callback(new Error("disconnect"));
      }
      this.acks.clear();
      this.fire("disconnect");
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect() {
    if (this.manualClose || this.reconnectTimer !== null) return;
    const delay = reconnectDelayMs(this.reconnectAttempt++);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualClose && !this.ws) this.open();
    }, delay);
  }

  private receive(raw: unknown) {
    if (typeof raw !== "string") return;
    let message: { e?: unknown; d?: unknown; a?: unknown };
    try {
      message = JSON.parse(raw) as { e?: unknown; d?: unknown; a?: unknown };
    } catch {
      return;
    }
    if (typeof message.a === "number") {
      const entry = this.acks.get(message.a);
      if (!entry) return;
      this.acks.delete(message.a);
      const args = Array.isArray(message.d) ? message.d : [];
      if (entry.expectsError) entry.callback(null, ...args);
      else entry.callback(...args);
      return;
    }
    if (typeof message.e === "string") this.fire(message.e, message.d);
  }

  private fire(event: string, payload?: unknown) {
    for (const handler of this.listeners.get(event) ?? []) handler(payload);
  }
}
