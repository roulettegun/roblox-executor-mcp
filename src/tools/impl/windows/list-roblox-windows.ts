import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { enumRobloxWindows, isWindowCaptureSupported } from "../../../platform/index.js";
import { toolTextResponse } from "../../factory.js";

export const listRobloxWindowsTool = defineUnifiedTool({
  name: "list-roblox-windows",
  title: "List visible Roblox windows",
  description:
    "List Roblox OS windows with PIDs, windowIds, titles, bounds, and minimized status on macOS and Windows. Use before screenshot-window when multiple Roblox windows are open.",
  inputShape: {},
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  async execute() {
    if (!isWindowCaptureSupported()) {
      return unifiedFromMcp(
        toolTextResponse(
          `Window enumeration is supported on macOS and Windows. Current platform: ${process.platform}`,
          {},
          true
        )
      );
    }

    const wins = await enumRobloxWindows();
    if (wins.length === 0) {
      return unifiedFromMcp(toolTextResponse("No visible Roblox windows found."), { windows: [] });
    }

    const listing = wins
      .map((w) => {
        const dims = w.bounds ? ` (${w.bounds.width}x${w.bounds.height})` : "";
        const state = w.minimized ? " [minimized/offscreen]" : "";
        return `PID ${w.pid} | windowId=${w.windowId} — "${w.title}"${dims}${state}`;
      })
      .join("\n");

    return unifiedFromMcp(toolTextResponse(listing), { windows: wins });
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, listRobloxWindowsTool, callerId);
}
