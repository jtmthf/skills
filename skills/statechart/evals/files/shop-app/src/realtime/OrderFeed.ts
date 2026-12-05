type Listener = (msg: unknown) => void;

/** Keeps a websocket open to the order feed and reconnects with backoff. */
export class OrderFeed {
  private socket: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private retries = 0;
  private disposed = false;
  private listeners = new Set<Listener>();

  constructor(private readonly url: string) {}

  connect() {
    if (this.socket) return;
    const ws = new WebSocket(this.url);
    this.socket = ws;
    ws.onopen = () => {
      this.retries = 0;
    };
    ws.onmessage = (e) => this.listeners.forEach((l) => l(JSON.parse(e.data)));
    ws.onclose = () => {
      this.socket = null;
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect() {
    const delay = Math.min(30_000, 500 * 2 ** this.retries);
    this.retries++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  dispose() {
    this.disposed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.socket?.close();
    this.listeners.clear();
  }
}
