import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import crypto from "crypto";
import { WebSocket } from "ws";
import { z } from "zod";
import {
  getInstanceRole,
  getRelaySocket,
  GetResponseOfIdFromClient,
} from "../../../bridge/handlers/shared/communication.js";
import {
  resolveTargetClientForCaller,
  setActiveClientId,
} from "../../../bridge/handlers/shared/registry.js";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { NO_CLIENT_ERROR } from "../../errors.js";
import { toolTextResponse } from "../../factory.js";

export const setActiveClientTool = defineUnifiedTool({
  name: "set-active-client",
  title: "Set active Roblox client",
  description:
    "Bind future tool calls in this session to a specific connected Roblox clientId (or unique prefix). Use list-clients first to view available clientIds.",
  inputShape: {
    clientId: z
      .string()
      .describe(
        "The client ID (or unique prefix) to set as active for this session."
      ),
  },
  annotations: {
    readOnlyHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  async execute({ clientId }, ctx) {
    const normalizedClientId = clientId.trim();

    if (getInstanceRole() === "secondary" && ctx.source === "mcp") {
      const id = crypto.randomUUID();
      const socket = getRelaySocket();
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            id,
            type: "set-active-client",
            targetClientId: normalizedClientId,
          })
        );
        const response = await GetResponseOfIdFromClient(id);
        if (response?.error || !response?.output) {
          return unifiedFromMcp(
            toolTextResponse(response?.error ?? "Failed to set active client.", {}, true)
          );
        }
        const selectedClientId =
          typeof response.clientId === "string" ? response.clientId : normalizedClientId;
        setActiveClientId(selectedClientId, { remote: true, callerId: ctx.callerId });
        return unifiedFromMcp(toolTextResponse(response.output), { clientId: selectedClientId });
      }
      return unifiedFromMcp(NO_CLIENT_ERROR);
    }

    const resolved = resolveTargetClientForCaller(ctx.callerId, normalizedClientId);
    if (!resolved.ok) {
      return unifiedFromMcp(
        toolTextResponse(
          `Invalid or inactive client ID: ${normalizedClientId}. Use list-clients to get active client IDs.`,
          {},
          true
        )
      );
    }

    const target = resolved.client;
    setActiveClientId(target.clientId, { callerId: ctx.callerId });
    return unifiedFromMcp(
      {
        content: [
          {
            type: "text",
            text:
              `Active client set to ${target.clientId} ` +
              `(${target.username} @ ${target.placeName}, ${target.transport}).`,
          },
        ],
      },
      { clientId: target.clientId }
    );
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, setActiveClientTool, callerId);
}
