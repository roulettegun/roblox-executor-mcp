import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait } from "../../factory.js";
import { clientIdSchema } from "../../schemas.js";

export const typeTextBoxTool = defineUnifiedTool({
  name: "type-text-box",
  title: "Type into a TextBox",
  description:
    "Enter text into a Roblox TextBox by path. Can simulate keystrokes or set Text directly based on useKeyPress.",
  inputShape: {
    path: z.string().describe("The instance path to the TextBox"),
    text: z.string().describe("The string to type into the TextBox"),
    enter: z
      .boolean()
      .describe("Whether to press Enter after typing")
      .optional()
      .default(false),
    useKeyPress: z
      .boolean()
      .describe(
        "If true, simulates real keystrokes using VirtualInputManager / keypress. If false, directly sets the Text property."
      )
      .optional()
      .default(true),
    clientId: clientIdSchema,
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  async execute({ path, text, enter, useKeyPress, clientId }, ctx) {
    const mcp = await sendAndWait({
      type: "type-text-box",
      data: { path, text, string: text, enter, useKeyPress },
      clientId,
      callerId: ctx.callerId,
      failureField: "error",
      failureMessage: (response) =>
        "Failed to type into TextBox: " + describeResponse(response),
      successMessage: (response) =>
        (response.output as string | undefined) || "Successfully typed into TextBox.",
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, typeTextBoxTool, callerId);
}
