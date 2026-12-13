import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait } from "../../factory.js";
import { clientIdSchema } from "../../schemas.js";

export const setInstancePropertiesTool = defineUnifiedTool({
  name: "set-instance-properties",
  title: "Set Roblox instance properties or attributes",
  description:
    "Safely set client-side properties and/or attributes on a resolved Roblox instance. Supports primitives plus {type:'Vector3',x,y,z}, {type:'Color3',r,g,b}, {type:'UDim2',xs,xo,ys,yo}, {type:'Enum',enum:'...',item:'...'}.",
  inputShape: {
    path: z.string().describe("Instance path or '<DebugId: ...>'."),
    properties: z
      .record(z.string(), z.unknown())
      .describe("Key-value map of properties to assign.")
      .optional(),
    attributes: z
      .record(z.string(), z.unknown())
      .describe("Key-value map of attributes to assign via SetAttribute.")
      .optional(),
    clientId: clientIdSchema,
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  validate({ properties, attributes }) {
    const hasProps = properties && Object.keys(properties).length > 0;
    const hasAttrs = attributes && Object.keys(attributes).length > 0;
    if (!hasProps && !hasAttrs) {
      return "Provide at least one entry in `properties` or `attributes`.";
    }
    return null;
  },
  async execute({ path, properties, attributes, clientId }, ctx) {
    const mcp = await sendAndWait({
      type: "set-instance-properties",
      data: {
        path,
        properties: properties ?? {},
        attributes: attributes ?? {},
      },
      clientId,
      callerId: ctx.callerId,
      stampClient: true,
      failureMessage: (response) =>
        "Failed to set instance properties: " + describeResponse(response),
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, setInstancePropertiesTool, callerId);
}
