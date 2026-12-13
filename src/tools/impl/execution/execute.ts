import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait, sendFireAndForget } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema, threadContextSchema } from "../../schemas.js";

export const executeTool = defineUnifiedTool({
  name: "execute",
  title: "Execute Code in the Roblox Game Client",
  description:
    "Execute Luau in a Roblox client. By default schedules execution cleanly; set waitForCompletion=true to wait and receive compile/runtime errors plus captured console output in one round-trip.",
  inputShape: {
    code: z
      .string()
      .describe(
        "The Luau code to execute in the Roblox Game Client."
      ),
    threadContext: threadContextSchema,
    waitForCompletion: z
      .boolean()
      .describe(
        "When true, waits for execution to finish and returns compile/runtime errors and captured print/warn output (default: false)."
      )
      .optional()
      .default(false),
    captureConsoleMs: z
      .number()
      .describe(
        "Optional milliseconds to continue capturing LogService.MessageOut after chunk() returns when waitForCompletion=true (default: 150, max: 5000)."
      )
      .optional()
      .default(150),
    timeout: z
      .number()
      .describe("Timeout in milliseconds when waitForCompletion=true (default: 15000, max: 120000).")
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
  async execute({ code, threadContext, waitForCompletion, captureConsoleMs, timeout, clientId, maxOutputChars }, ctx) {
    if (!waitForCompletion) {
      const mcp = sendFireAndForget({
        type: "execute",
        data: { source: code, threadContext },
        clientId,
        callerId: ctx.callerId,
        successMessage: `Code scheduled (requested thread context ${threadContext}; uses existing permissions if unsupported).`,
      });
      return unifiedFromMcp(mcp);
    }

    const clampedTimeout = Math.min(Math.max(timeout, 1000), 120000);
    const clampedCaptureMs = Math.min(Math.max(Math.floor(captureConsoleMs), 0), 5000);
    const mcp = await sendAndWait({
      type: "execute",
      data: {
        source: code,
        threadContext,
        waitForCompletion: true,
        captureConsoleMs: clampedCaptureMs,
      },
      clientId,
      callerId: ctx.callerId,
      timeoutMs: clampedTimeout,
      maxOutputChars,
      stampClient: true,
      failureMessage: (response) =>
        "Execution failed: " + describeResponse(response),
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, executeTool, callerId);
}
