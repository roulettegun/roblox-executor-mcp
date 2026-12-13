import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import crypto from "crypto";
import { WebSocket } from "ws";
import {
  getInstanceRole,
  getRelaySocket,
  GetResponseOfIdFromClient,
} from "../../../bridge/handlers/shared/communication.js";
import { formatActiveClientListForTool } from "../../../bridge/handlers/shared/registry.js";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { NO_CLIENT_ERROR } from "../../errors.js";
import { toolTextResponse } from "../../factory.js";

export const listClientsTool = defineUnifiedTool({
  name: "list-clients",
  title: "List connected Roblox clients",
  description:
    "List connected Roblox game clients with clientId, place, transport, executor, and latency metadata. Use before set-active-client or pass clientId directly on any tool.",
  inputShape: {},
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  async execute(_input, ctx) {
    if (getInstanceRole() === "secondary" && ctx.source === "mcp") {
      const id = crypto.randomUUID();
      const socket = getRelaySocket();
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ id, type: "list-clients" }));
        const response = await GetResponseOfIdFromClient(id);
        if (response?.error || !response?.output) {
          return unifiedFromMcp(
            toolTextResponse(response?.error ?? "Failed to list clients.", {}, true)
          );
        }
        return unifiedFromMcp(toolTextResponse(response.output));
      }
      return unifiedFromMcp(NO_CLIENT_ERROR);
    }

    return unifiedFromMcp({
      content: [{ type: "text", text: formatActiveClientListForTool(ctx.callerId) }],
    });
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, listClientsTool, callerId);
}
