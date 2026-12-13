import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema, threadContextSchema } from "../../schemas.js";

export const getDataByCodeTool = defineUnifiedTool({
  name: "get-data-by-code",
  title: "Get data by code",
  description:
    "Execute Luau in a Roblox client and return serialized raw Lua values. Prefer specialized inspection tools first; return small targeted values.",
  inputShape: {
    code: z
      .string()
      .describe(
        "Code to run in the Roblox client (MUST return one or more values). Return small, specific values — never whole instances or large tables."
      ),
    threadContext: threadContextSchema,
    timeout: z
      .number()
      .describe("Timeout in milliseconds (default: 15000, max: 120000).")
      .optional()
      .default(15000),
    clientId: clientIdSchema,
    maxOutputChars: maxOutputCharsSchema,
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  truncationHint:
    "Rerun get-data-by-code with code that returns fewer fields or pass a smaller maxOutputChars.",
  async execute({ code, threadContext, timeout, clientId, maxOutputChars }, ctx) {
    const clampedTimeout = Math.min(Math.max(timeout, 1000), 120000);
    const mcp = await sendAndWait({
      type: "get-data-by-code",
      data: { source: code, threadContext },
      clientId,
      callerId: ctx.callerId,
      timeoutMs: clampedTimeout,
      maxOutputChars,
      stampClient: true,
      truncationHint:
        "Rerun get-data-by-code with code that returns fewer fields or pass a smaller maxOutputChars.",
      failureMessage: (response) =>
        "Failed to get data by code: " + describeResponse(response),
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, getDataByCodeTool, callerId);
}
