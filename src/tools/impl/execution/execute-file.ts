import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import fs from "node:fs/promises";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait, sendFireAndForget, toolTextResponse } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema, threadContextSchema } from "../../schemas.js";

export const executeFileTool = defineUnifiedTool({
  name: "execute-file",
  title: "Execute a Luau file in the Roblox Game Client",
  description:
    "Execute a local .luau or .lua file in the active Roblox client. Set waitForCompletion=true to receive compile/runtime errors and captured output in one round-trip.",
  inputShape: {
    filePath: z
      .string()
      .describe("The absolute path to the .luau or .lua file to execute"),
    threadContext: threadContextSchema,
    waitForCompletion: z
      .boolean()
      .describe("When true, waits for execution to finish and returns errors/logs (default: false).")
      .optional()
      .default(false),
    captureConsoleMs: z
      .number()
      .describe("Milliseconds to capture console output after completion when waitForCompletion=true (default: 150, max: 5000).")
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
  async execute({ filePath, threadContext, waitForCompletion, captureConsoleMs, timeout, clientId, maxOutputChars }, ctx) {
    let code: string;
    try {
      code = await fs.readFile(filePath, "utf8");
    } catch {
      return unifiedFromMcp(toolTextResponse(`File not found or unreadable: ${filePath}`, {}, true));
    }

    if (!waitForCompletion) {
      return unifiedFromMcp(
        sendFireAndForget({
          type: "execute",
          data: { source: code, threadContext },
          clientId,
          callerId: ctx.callerId,
          successMessage: `File scheduled: ${filePath} (requested thread context ${threadContext}; uses existing permissions if unsupported).`,
        })
      );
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
        `Failed to execute ${filePath}: ` + describeResponse(response),
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, executeFileTool, callerId);
}
