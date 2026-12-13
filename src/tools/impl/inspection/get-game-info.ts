import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { sendAndWait } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";

export const getGameInfoTool = defineUnifiedTool({
  name: "get-game-info",
  title: "Get information about the current Roblox game",
  description:
    "Get current Roblox place/universe metadata and executor capability availability.",
  inputShape: {
    includeDescription: z
      .boolean()
      .describe("When true, include the (potentially long) place description text.")
      .optional()
      .default(false),
    clientId: clientIdSchema,
    maxOutputChars: maxOutputCharsSchema,
  },
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  async execute({ includeDescription, clientId, maxOutputChars }, ctx) {
    const mcp = await sendAndWait({
      type: "get-game-info",
      data: { includeDescription },
      clientId,
      callerId: ctx.callerId,
      maxOutputChars,
      stampClient: true,
      failureMessage: () => "Failed to get game info.",
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, getGameInfoTool, callerId);
}
