import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";

export const getDescendantsTreeTool = defineUnifiedTool({
  name: "get-descendants-tree",
  title: "Get the descendants tree of a Roblox instance",
  description:
    "Explore the structure under a Roblox instance. Defaults to a compact summary (child/class counts); set summaryOnly=false for the full tree.",
  inputShape: {
    root: z
      .string()
      .describe("The instance path to inspect (e.g. 'game.Workspace', 'game.ReplicatedStorage')."),
    maxDepth: z
      .number()
      .describe("Maximum depth to traverse (default: 2, max: 5).")
      .optional()
      .default(2),
    classFilter: z
      .string()
      .describe("Optional IsA class filter (e.g. 'BasePart', 'Model').")
      .optional(),
    maxChildren: z
      .number()
      .describe("Maximum children per node (default: 20, max: 30).")
      .optional()
      .default(20),
    summaryOnly: z
      .boolean()
      .describe("Return compact child/class counts (default: true).")
      .optional()
      .default(true),
    clientId: clientIdSchema,
    maxOutputChars: maxOutputCharsSchema,
  },
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  truncationHint:
    "Rerun get-descendants-tree with summaryOnly=true, lower maxDepth, lower maxChildren, or a classFilter.",
  async execute({ root, maxDepth, classFilter, maxChildren, summaryOnly, clientId, maxOutputChars }, ctx) {
    const clampedDepth = Math.min(Math.max(Math.floor(maxDepth), 0), 5);
    const clampedChildren = Math.min(Math.max(Math.floor(maxChildren), 1), 30);
    const mcp = await sendAndWait({
      type: "get-descendants-tree",
      data: {
        root,
        maxDepth: clampedDepth,
        classFilter: classFilter || "",
        maxChildren: clampedChildren,
        summaryOnly,
      },
      clientId,
      callerId: ctx.callerId,
      maxOutputChars,
      stampClient: true,
      truncationHint:
        "Rerun get-descendants-tree with summaryOnly=true, lower maxDepth, lower maxChildren, or a classFilter.",
      failureMessage: (response) =>
        "Failed to get descendants tree: " + describeResponse(response),
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, getDescendantsTreeTool, callerId);
}
