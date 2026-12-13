import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";

export const getInstancePropertiesTool = defineUnifiedTool({
  name: "get-instance-properties",
  title: "Inspect Roblox instance properties, attributes, and tags",
  description:
    "Read ClassName, FullName, DebugId, Attributes, CollectionService Tags, child count, and requested (or common) properties of a Roblox instance.",
  inputShape: {
    path: z
      .string()
      .describe("Instance path (e.g. 'game.Players.LocalPlayer.Character.Humanoid') or '<DebugId: ...>'."),
    properties: z
      .array(z.string())
      .describe("Optional explicit list of property names to read. Omit for common class-aware properties.")
      .optional(),
    includeAttributes: z
      .boolean()
      .describe("Include GetAttributes() map (default: true).")
      .optional()
      .default(true),
    includeTags: z
      .boolean()
      .describe("Include CollectionService:GetTags() list (default: true).")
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
  async execute({ path, properties, includeAttributes, includeTags, clientId, maxOutputChars }, ctx) {
    const mcp = await sendAndWait({
      type: "get-instance-properties",
      data: {
        path,
        properties: properties ?? [],
        includeAttributes,
        includeTags,
      },
      clientId,
      callerId: ctx.callerId,
      maxOutputChars,
      stampClient: true,
      failureMessage: (response) =>
        "Failed to inspect instance properties: " + describeResponse(response),
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, getInstancePropertiesTool, callerId);
}
