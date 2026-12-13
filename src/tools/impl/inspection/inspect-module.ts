import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";

export const inspectModuleTool = defineUnifiedTool({
  name: "inspect-module",
  title: "Inspect a ModuleScript's exported API",
  description:
    "Inspect a ModuleScript's exported return shape (table keys, value types, function arities via debug.info). Set requireIfNeeded=true to invoke require(module).",
  inputShape: {
    scriptPath: z
      .string()
      .describe("Instance path to the ModuleScript or '<ScriptProxy: debugId>'."),
    requireIfNeeded: z
      .boolean()
      .describe("Whether to call require() on the ModuleScript (default: true). Caution: may run module initialization if not already required.")
      .optional()
      .default(true),
    maxDepth: z
      .number()
      .describe("Maximum table traversal depth (default: 2, max: 5).")
      .optional()
      .default(2),
    maxKeys: z
      .number()
      .describe("Maximum keys per table (default: 40, max: 100).")
      .optional()
      .default(40),
    clientId: clientIdSchema,
    maxOutputChars: maxOutputCharsSchema,
  },
  annotations: {
    readOnlyHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  async execute({ scriptPath, requireIfNeeded, maxDepth, maxKeys, clientId, maxOutputChars }, ctx) {
    const scriptProxyMatch = scriptPath.match(/^<ScriptProxy: (.+)>$/);
    const mcp = await sendAndWait({
      type: "inspect-module",
      data: {
        ...(scriptProxyMatch ? { debugId: scriptProxyMatch[1] } : { path: scriptPath }),
        requireIfNeeded,
        maxDepth: Math.min(Math.max(Math.floor(maxDepth), 1), 5),
        maxKeys: Math.min(Math.max(Math.floor(maxKeys), 1), 100),
      },
      clientId,
      callerId: ctx.callerId,
      maxOutputChars,
      stampClient: true,
      failureMessage: (response) =>
        "Failed to inspect module: " + describeResponse(response),
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, inspectModuleTool, callerId);
}
