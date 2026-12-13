import { WebSocket } from "ws";
import { eventBus } from "../../../core/event-bus.js";

export function WS(ws: WebSocket): void {
  const unsubscribe = eventBus.subscribe((event) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  });

  ws.on("close", () => unsubscribe());
  ws.on("error", () => unsubscribe());
}
