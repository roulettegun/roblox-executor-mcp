import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";

export const debugInspectTool = defineUnifiedTool({
  name: "debug-inspect",
  title: "Bounded debug inspection (connections, upvalues, constants, function info)",
  description:
    "Capability-gated bounded runtime inspection. Inspect signal connections via getconnections(instance[signalName]), or inspect a function's debug.info, getupvalues, or getconstants.",
  inputShape: {
    operation: z
      .enum(["connections", "upvalues", "constants", "info"])
      .describe("connections: inspect signal connections on an instance. upvalues/constants/info: inspect a Lua function returned by functionGetterSource."),
    instancePath: z
      .string()
      .describe("connections: instance path (or '<DebugId: ...>').")
      .optional(),
    signalName: z
      .string()
      .describe("connections: signal property name (e.g. 'Activated', 'Changed', 'OnClientEvent').")
      .optional(),
    functionGetterSource: z
      .string()
      .describe("upvalues/constants/info: short Luau snippet returning the target function.")
      .optional(),
    limit: z
      .number()
      .describe("Maximum items to return (default: 20, max: 60).")
      .optional()
      .default(20),
    clientId: clientIdSchema,
    maxOutputChars: maxOutputCharsSchema,
  },
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  validate({ operation, instancePath, signalName, functionGetterSource }) {
    if (operation === "connections") {
      if (!instancePath || !signalName) {
        return "instancePath and signalName are required for operation=connections.";
      }
      return null;
    }
    if (!functionGetterSource) {
      return `functionGetterSource is required for operation=${operation}.`;
    }
    return null;
  },
  async execute(
    { operation, instancePath, signalName, functionGetterSource, limit, clientId, maxOutputChars },
    ctx
  ) {
    const clampedLimit = Math.min(Math.max(Math.floor(limit), 1), 60);
    const mcp = await sendAndWait({
      type: "debug-inspect",
      data: {
        operation,
        instancePath,
        signalName,
        functionGetterSource,
        limit: clampedLimit,
      },
      clientId,
      callerId: ctx.callerId,
      maxOutputChars,
      stampClient: true,
      failureMessage: (response) =>
        "Debug inspection failed: " + describeResponse(response),
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, debugInspectTool, callerId);
}
