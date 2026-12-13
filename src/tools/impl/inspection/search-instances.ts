import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";

export const searchInstancesTool = defineUnifiedTool({
  name: "search-instances",
  title: "Search for instances in the game",
  description:
    "Search Roblox instances with QueryDescendants selector syntax (with pure-Luau fallback when QueryDescendants is unavailable). Supports class, .Tag, #Name, [Prop = val], [$Attr], >, >>.",
  inputShape: {
    selector: z
      .string()
      .describe(
        "Selector query: class (Part), tag (.Tagged), name (#HumanoidRootPart), property ([CanCollide = false]), attribute ([$QuestId]), combinators (> >>), OR (,)."
      ),
    root: z
      .string()
      .describe("Root instance path (default: 'game').")
      .optional()
      .default("game"),
    limit: z
      .number()
      .describe("Maximum number of results (default: 20, max: 100).")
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
  truncationHint: "Rerun search-instances with a narrower selector, tighter root, or lower limit.",
  async execute({ selector, root, limit, clientId, maxOutputChars }, ctx) {
    const clampedLimit = Math.min(Math.max(Math.floor(limit), 1), 100);
    const mcp = await sendAndWait({
      type: "search-instances",
      data: { selector, root, limit: clampedLimit },
      clientId,
      callerId: ctx.callerId,
      maxOutputChars,
      stampClient: true,
      truncationHint: "Rerun search-instances with a narrower selector, tighter root, or lower limit.",
      failureMessage: (response) =>
        "Failed to search instances: " + describeResponse(response),
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, searchInstancesTool, callerId);
}
