import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait } from "../../factory.js";
import { clientIdSchema } from "../../schemas.js";

export const clickButtonTool = defineUnifiedTool({
  name: "click-button",
  title: "Click a GuiButton",
  description:
    "Click a Roblox TextButton or ImageButton via firesignal, or a virtual mouse click when firesignal is absent.",
  inputShape: {
    path: z.string().describe("The instance path (or <DebugId:...>) to the Button"),
    action: z
      .string()
      .describe(
        "The signal to fire. Without firesignal, only Activated, MouseButton1Click, MouseButton2Click or omitted action support virtual click."
      )
      .optional(),
    clientId: clientIdSchema,
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  async execute({ path, action, clientId }, ctx) {
    const mcp = await sendAndWait({
      type: "click-button",
      data: { path, action },
      clientId,
      callerId: ctx.callerId,
      failureField: "error",
      failureMessage: (response) =>
        "Failed to click Button: " + describeResponse(response),
      successMessage: (response) =>
        (response.output as string | undefined) || "Successfully fired click signals on Button.",
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, clickButtonTool, callerId);
}
