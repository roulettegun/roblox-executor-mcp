import { EventEmitter } from "node:events";

export type BridgeEvent =
  | { type: "client:connected"; timestamp: number; client: Record<string, unknown> }
  | { type: "client:updated"; timestamp: number; client: Record<string, unknown> }
  | { type: "client:disconnected"; timestamp: number; clientId: string; reason: string }
  | { type: "console:log"; timestamp: number; clientId: string; entry: Record<string, unknown> }
  | { type: "remote-spy:event"; timestamp: number; clientId: string; event: Record<string, unknown> }
  | { type: "script:progress"; timestamp: number; clientId: string; progress: Record<string, unknown> }
  | { type: "server:log"; timestamp: number; level: "error" | "warn" | "info"; message: string };

class BridgeEventBus extends EventEmitter {
  publish(event: BridgeEvent): void {
    this.emit("event", event);
  }

  subscribe(listener: (event: BridgeEvent) => void): () => void {
    this.on("event", listener);
    return () => {
      this.off("event", listener);
    };
  }
}

export const eventBus = new BridgeEventBus();
eventBus.setMaxListeners(100);
