// Barramento simples em memória para o SSE (um processo só).

export interface BusMessage {
  event: string;
  data: Record<string, unknown>;
}

type Listener = (m: BusMessage) => void;

export class Bus {
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  publish(event: string, data: Record<string, unknown> = {}) {
    for (const fn of this.listeners) {
      try {
        fn({ event, data });
      } catch {
        // listener quebrado não derruba os outros
      }
    }
  }

  get size() {
    return this.listeners.size;
  }
}
