// API client. Everything the game needs to talk to the Go server lives
// here — one place to look when debugging a network bug.

import type {
  ActionRequest,
  ActionResponse,
  Player,
  Reflection,
  World,
  WSMessage,
} from "./types";

const BASE = ""; // same origin (Vite proxies /api in dev, Caddy in prod)

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API ${path} ${res.status}: ${body}`);
  }
  return (await res.json()) as T;
}

export const api = {
  createPlayer: () => request<Player>("/api/player", { method: "POST" }),
  getPlayer: (id: string) => request<Player>(`/api/player/${id}`),
  getWorld: (id: string) => request<World>(`/api/world/${id}`),
  action: (req: ActionRequest) =>
    request<ActionResponse>("/api/action", {
      method: "POST",
      body: JSON.stringify(req),
    }),
  startSession: (playerID: string) =>
    request<{ session_id: number }>("/api/session/start", {
      method: "POST",
      body: JSON.stringify({ player_id: playerID }),
    }),
  endSession: (sessionID: number, playerID: string, seconds: number, reason: string) =>
    request<{ status: string }>("/api/session/end", {
      method: "POST",
      body: JSON.stringify({
        session_id: sessionID,
        player_id: playerID,
        seconds,
        reason,
      }),
    }),
  getReflections: (id: string) => request<Reflection[]>(`/api/reflections/${id}`),
};

// WebSocket manager with auto-reconnect. Exponential backoff caps at 30s —
// this is a meditation game, not a trading terminal, so reconnect pressure
// should be gentle.
export class LiveSocket {
  private ws: WebSocket | null = null;
  private backoff = 1000;
  private closed = false;
  private handlers = new Set<(msg: WSMessage) => void>();

  constructor(private playerID: string) {}

  connect() {
    if (this.closed) return;
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const url = `${scheme}://${location.host}/api/ws/${this.playerID}`;
    this.ws = new WebSocket(url);

    this.ws.onopen = () => {
      this.backoff = 1000;
    };
    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as WSMessage;
        this.handlers.forEach((h) => h(msg));
      } catch {
        // non-JSON frames get ignored (shouldn't happen from our server)
      }
    };
    this.ws.onclose = () => {
      if (this.closed) return;
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    };
    this.ws.onerror = () => {
      this.ws?.close();
    };
  }

  onMessage(handler: (msg: WSMessage) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}
