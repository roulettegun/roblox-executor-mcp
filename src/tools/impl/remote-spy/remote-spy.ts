import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";

const looseNumber = z.preprocess(
  (value) => (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value)) ? Number(value) : value),
  z.number()
);
const looseBoolean = z.preprocess(
  (value) => (value === "true" ? true : value === "false" ? false : value),
  z.boolean()
);

const inputShape = {
  operation: z
    .enum(["status", "list", "clear", "block", "unblock", "ignore", "unignore", "configure"])
    .describe(
      "status: active modes and rules. list: logged remotes. clear: drop logs (rules stay). " +
        "block/unblock, ignore/unignore: rule for remoteName + direction. configure: change spy settings."
    ),
  direction: z
    .enum(["Incoming", "Outgoing", "Both"])
    .describe("list: direction to show (default Both). block/ignore: Incoming or Outgoing (required)")
    .optional(),
  nameFilter: z.string().describe("list: case-insensitive substring filter on remote names").optional(),
  limit: looseNumber.describe("list: maximum remotes to return (default 5, max 100)").optional(),
  maxCallsPerRemote: looseNumber
    .describe("list: recent calls per remote when summaryOnly is false (default 1, max 20)")
    .optional(),
  summaryOnly: looseBoolean
    .describe("list: names, state and counts only, without arguments (default true)")
    .optional(),
  remoteName: z
    .string()
    .describe("block/unblock/ignore/unignore: exact remote name. Applies before the remote first fires")
    .optional(),
  enabled: looseBoolean.describe("configure: pause (false) or resume (true) the spy").optional(),
  includeBindables: looseBoolean
    .describe("configure: also log BindableEvent:Fire and BindableFunction:Invoke (default false)")
    .optional(),
  includeExecutorCalls: looseBoolean
    .describe("configure: also log and block calls from executor scripts, including replays (default false)")
    .optional(),
  clientId: clientIdSchema,
  maxOutputChars: maxOutputCharsSchema,
};

export const remoteSpyTool = defineUnifiedTool({
  name: "remote-spy",
  title: "Inspect and control the remote spy",
  description:
    "Built-in remote spy; starts automatically on first use. Use operation=list with summaryOnly=true first; summaryOnly=false includes arguments, calling script, and a Replay snippet.",
  inputShape,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  truncationHint:
    "Rerun remote-spy list with summaryOnly=true, a nameFilter, a lower limit, or fewer calls per remote.",
  maxOutputCharsForRelay: (input) => (input.operation === "list" ? input.maxOutputChars : undefined),
  validate(input) {
    const rule = ["block", "unblock", "ignore", "unignore"].includes(input.operation);
    if (rule && !input.remoteName) return `remoteName is required for operation=${input.operation}.`;
    if (rule && input.direction !== "Incoming" && input.direction !== "Outgoing") {
      return `direction must be Incoming or Outgoing for operation=${input.operation}.`;
    }
    return null;
  },
  async execute(input, ctx) {
    const { clientId, ...rest } = input;
    const data: Record<string, unknown> =
      input.operation === "list"
        ? {
            ...rest,
            direction: input.direction ?? "Both",
            limit: input.limit ?? 5,
            maxCallsPerRemote: input.maxCallsPerRemote ?? 1,
            summaryOnly: input.summaryOnly ?? true,
          }
        : { ...rest };

    const maxOutputChars = input.operation === "list" ? input.maxOutputChars : undefined;
    const mcp = await sendAndWait({
      type: "remote-spy",
      data,
      clientId,
      callerId: ctx.callerId,
      maxOutputChars,
      stampClient: true,
      truncationHint:
        "Rerun remote-spy list with summaryOnly=true, a nameFilter, a lower limit, or fewer calls per remote.",
      failureMessage: (response) =>
        "Failed to use remote spy: " + describeResponse(response),
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, remoteSpyTool, callerId);
}
