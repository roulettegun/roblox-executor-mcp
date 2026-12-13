import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { sendAndWait } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";

export const getConsoleOutputTool = defineUnifiedTool({
  name: "get-console-output",
  title: "Get the roblox developer console output from the Roblox Game Client",
  description:
    "Read recent Roblox developer console logs from a connected client. Use limit, filter, and logsOrder to control volume.",
  inputShape: {
    limit: z
      .number()
      .describe("Maximum number of results to return (default: 10, max: 200)")
      .optional()
      .default(10),
    logsOrder: z
      .enum(["NewestFirst", "OldestFirst"])
      .describe("The order of the logs to return (default: NewestFirst)")
      .optional()
      .default("NewestFirst"),
    filter: z
      .string()
      .describe("Optional string filter; only logs containing this text are returned")
      .optional(),
    summaryOnly: z
      .boolean()
      .describe("When true, return log counts by level instead of individual log lines.")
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
  truncationHint: "Rerun get-console-output with a filter, lower limit, or summaryOnly=true.",
  async execute({ limit, logsOrder, filter, summaryOnly, clientId, maxOutputChars }, ctx) {
    const clampedLimit = Math.min(Math.max(Math.floor(limit), 1), 200);
    const mcp = await sendAndWait({
      type: "get-console-output",
      data: { limit: clampedLimit, logsOrder, filter, summaryOnly },
      clientId,
      callerId: ctx.callerId,
      maxOutputChars,
      stampClient: true,
      truncationHint: "Rerun get-console-output with a filter, lower limit, or summaryOnly=true.",
      failureMessage: () => "Failed to get console output.",
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, getConsoleOutputTool, callerId);
}
