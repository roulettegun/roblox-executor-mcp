import type { WebSocket } from "ws";
import { handleRobloxResponse } from "../../bridge/handlers/shared/communication.js";
import {
  getClientIdByWs,
  registerClient,
  unregisterClient,
  updateClientHeartbeat,
} from "../../bridge/handlers/shared/registry.js";
import type { RobloxResponse } from "../../bridge/types.js";
import { eventBus } from "../../core/event-bus.js";

interface RegisterMessage {
  type: "register";
  username?: string;
  userId?: number;
  placeId?: number;
  jobId?: string;
  placeName?: string;
  sessionId?: string;
  executorName?: string;
  executorVersion?: string;
  osPlatform?: string;
  pid?: number;
  capabilities?: Record<string, boolean>;
}

interface PingMessage {
  type: "ping";
  ts?: number;
  pingMs?: number;
  executorName?: string;
  executorVersion?: string;
  capabilities?: Record<string, boolean>;
}

interface TelemetryEventMessage {
  type: "telemetry";
  channel?: "console" | "remote-spy" | "script-progress";
  payload?: Record<string, unknown>;
}

export function WS(ws: WebSocket): void {
  console.error("[Primary] Roblox client connected via WebSocket (awaiting registration).");

  ws.on("message", (rawData) => {
    try {
      const data = JSON.parse(rawData.toString()) as
        | RegisterMessage
        | PingMessage
        | TelemetryEventMessage
        | RobloxResponse;

      if ((data as RegisterMessage).type === "register") {
        const info = data as RegisterMessage;
        const clientId = registerClient({
          username: info.username || "Unknown",
          userId: info.userId || 0,
          placeId: info.placeId || 0,
          jobId: info.jobId || "",
          placeName: info.placeName || "Unknown",
          sessionId: info.sessionId,
          executorName: info.executorName,
          executorVersion: info.executorVersion,
          osPlatform: info.osPlatform,
          pid: info.pid,
          capabilities: info.capabilities,
          transport: "ws",
          ws,
        });
        ws.send(JSON.stringify({ type: "registered", clientId }));
        return;
      }

      if ((data as PingMessage).type === "ping") {
        const ping = data as PingMessage;
        const clientId = getClientIdByWs(ws);
        if (clientId) {
          updateClientHeartbeat(clientId, {
            pingMs: ping.pingMs,
            executorName: ping.executorName,
            executorVersion: ping.executorVersion,
            capabilities: ping.capabilities,
          });
        }
        ws.send(JSON.stringify({ type: "pong", ts: ping.ts ?? Date.now() }));
        return;
      }

      if ((data as TelemetryEventMessage).type === "telemetry") {
        const telemetry = data as TelemetryEventMessage;
        const clientId = getClientIdByWs(ws);
        if (!clientId || !telemetry.payload) return;
        if (telemetry.channel === "console") {
          eventBus.publish({
            type: "console:log",
            timestamp: Date.now(),
            clientId,
            entry: telemetry.payload,
          });
        } else if (telemetry.channel === "remote-spy") {
          eventBus.publish({
            type: "remote-spy:event",
            timestamp: Date.now(),
            clientId,
            event: telemetry.payload,
          });
        } else if (telemetry.channel === "script-progress") {
          eventBus.publish({
            type: "script:progress",
            timestamp: Date.now(),
            clientId,
            progress: telemetry.payload,
          });
        }
        return;
      }

      handleRobloxResponse(data as RobloxResponse);
    } catch (e) {
      console.error("[Primary] Error parsing Roblox WS message:", e);
    }
  });

  ws.on("close", () => {
    const clientId = getClientIdByWs(ws);
    if (clientId) unregisterClient(clientId);
    console.error("[Primary] Roblox client disconnected.");
  });
}
