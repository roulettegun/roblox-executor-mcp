import crypto from "crypto";
import { WebSocket } from "ws";
import {
  clearActiveClientId,
  formatActiveClientListForTool,
  resolveTargetClientForCaller,
  setActiveClientId,
} from "../../bridge/handlers/shared/registry.js";
import {
  GetResponseOfIdFromClient,
  httpResponseResolvers,
  relayClients,
  relayRequestOrigin,
  SendToClient,
} from "../../bridge/handlers/shared/communication.js";

interface RelayMessage {
  id?: string;
  type?: string;
  targetClientId?: string;
  [key: string]: unknown;
}

const RELAY_RESPONSE_TIMEOUT_MS = 120_000;

function sendIfOpen(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

function failPendingRequestsFrom(ws: WebSocket, reason: string): void {
  for (const [transportId, origin] of [...relayRequestOrigin]) {
    if (origin !== ws) continue;
    relayRequestOrigin.delete(transportId);
    httpResponseResolvers.get(transportId)?.({ id: transportId, output: undefined, error: reason });
  }
}

export function WS(ws: WebSocket): void {
  const relayCallerId = `relay:${crypto.randomUUID()}`;
  console.error(`[Primary] Relay client connected (${relayCallerId}). Total: ${relayClients.size + 1}`);
  relayClients.add(ws);

  ws.on("message", (rawData) => {
    try {
      const message: RelayMessage = JSON.parse(rawData.toString());

      if (message.type === "list-clients" && message.id) {
        ws.send(
          JSON.stringify({
            id: message.id,
            output: formatActiveClientListForTool(relayCallerId),
          })
        );
        return;
      }

      if (message.type === "set-active-client" && message.id) {
        const requestedClientId =
          typeof message.targetClientId === "string" ? message.targetClientId : "";
        const resolved = resolveTargetClientForCaller(relayCallerId, requestedClientId);
        if (!resolved.ok) {
          ws.send(
            JSON.stringify({
              id: message.id,
              output: undefined,
              error: `Invalid or inactive client ID: ${requestedClientId}. Use list-clients to get active client IDs.`,
            })
          );
          return;
        }

        const target = resolved.client;
        setActiveClientId(target.clientId, { callerId: relayCallerId });
        ws.send(
          JSON.stringify({
            id: message.id,
            output:
              `Active client set to ${target.clientId} ` +
              `(${target.username} @ ${target.placeName}, ${target.transport}).`,
            clientId: target.clientId,
          })
        );
        return;
      }

      const targetClientId =
        typeof message.targetClientId === "string" ? message.targetClientId : undefined;
      if ("targetClientId" in message) {
        delete message.targetClientId;
      }

      const resolved = resolveTargetClientForCaller(relayCallerId, targetClientId);
      if (resolved.ok) {
        const target = resolved.client;
        const originalId = message.id;
        if (!originalId) {
          SendToClient(target, JSON.stringify(message));
          return;
        }

        const transportId = `relay:${crypto.randomUUID()}`;
        relayRequestOrigin.set(transportId, ws);
        void GetResponseOfIdFromClient(transportId, RELAY_RESPONSE_TIMEOUT_MS).then((response) => {
          relayRequestOrigin.delete(transportId);
          sendIfOpen(ws, { ...response, id: originalId });
        });
        SendToClient(target, JSON.stringify({ ...message, id: transportId }), transportId);
      } else if (message.id) {
        const errorText =
          resolved.reason === "ambiguous_client"
            ? "Multiple Roblox clients are connected. Call set-active-client or pass clientId first."
            : resolved.reason === "invalid_client"
              ? `Invalid or inactive client ID: ${targetClientId}.`
              : "No active Roblox client connected.";
        ws.send(
          JSON.stringify({
            id: message.id,
            output: undefined,
            error: errorText,
          })
        );
      }
    } catch (e) {
      console.error("[Primary] Error parsing relay message:", e);
    }
  });

  ws.on("close", () => {
    relayClients.delete(ws);
    clearActiveClientId(relayCallerId);
    console.error(`[Primary] Relay client disconnected. Total: ${relayClients.size}`);
    failPendingRequestsFrom(ws, "Relay client disconnected.");
  });

  ws.on("error", (err) => {
    console.error("[Primary] Relay client error:", err.message);
    relayClients.delete(ws);
    clearActiveClientId(relayCallerId);
    failPendingRequestsFrom(ws, `Relay client error: ${err.message}`);
  });
}
