import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  type UnifiedToolResult,
} from "../../../core/dispatcher.js";
import {
  isWindowCaptureSupported,
  performScreenshot,
  type ScreenshotResult,
} from "../../../platform/index.js";
import type { ToolTextResponse } from "../../factory.js";

function renderScreenshotResult(result: ScreenshotResult): UnifiedToolResult {
  if (result.error) {
    const hint = result.permissionHint ? `\nHint: ${result.permissionHint}` : "";
    const mcp: ToolTextResponse = {
      content: [{ type: "text", text: `${result.error}${hint}` }],
      isError: true,
    };
    return { mcp, http: { error: `${result.error}${hint}` } };
  }

  if (result.needsDisambiguation && result.windows) {
    const listing = result.windows
      .map((w) => `  • PID ${w.pid} | windowId=${w.windowId} — "${w.title}"`)
      .join("\n");
    const text =
      "Multiple Roblox windows were found. Re-call screenshot-window with `pid` or `windowId`:\n\n" +
      listing;
    return {
      mcp: { content: [{ type: "text", text }] },
      http: { needsDisambiguation: true, windows: result.windows, result: text },
    };
  }

  if (result.imageBase64) {
    const mimeType = result.mimeType ?? "image/jpeg";
    return {
      mcp: {
        content: [{ type: "image", data: result.imageBase64, mimeType }],
      },
      http: {
        imageBase64: result.imageBase64,
        mimeType,
        width: result.width,
        height: result.height,
        platform: result.platform,
      },
    };
  }

  const errText = "Screenshot failed: unexpected empty result.";
  return {
    mcp: { content: [{ type: "text", text: errText }], isError: true },
    http: { error: errText },
  };
}

export const screenshotWindowTool = defineUnifiedTool({
  name: "screenshot-window",
  title: "Take a screenshot of a Roblox window",
  description:
    "Capture an OS screenshot of a Roblox window on macOS or Windows without stealing focus. Returns a downscaled JPEG/PNG. Provide pid or windowId when multiple Roblox windows are open.",
  inputShape: {
    pid: z
      .number()
      .describe("Process ID (PID) of the Roblox window to capture.")
      .optional(),
    windowId: z
      .string()
      .describe("Specific OS windowId (CGWindowNumber on macOS, HWND on Windows).")
      .optional(),
    maxWidth: z
      .number()
      .describe("Maximum width in pixels (default: 1280, range: 320-3840).")
      .optional()
      .default(1280),
    quality: z
      .number()
      .describe("JPEG quality 30-95 (default: 75).")
      .optional()
      .default(75),
    format: z
      .enum(["jpeg", "png"])
      .describe("Output image format (default: jpeg).")
      .optional()
      .default("jpeg"),
    restoreIfMinimized: z
      .boolean()
      .describe("Windows only: restore a minimized window before capture (default: false).")
      .optional()
      .default(false),
  },
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  async execute(input) {
    if (!isWindowCaptureSupported()) {
      const msg = `The screenshot-window tool is supported on macOS and Windows. Current platform: ${process.platform}`;
      return {
        mcp: { content: [{ type: "text", text: msg }], isError: true },
        http: { error: msg },
      };
    }

    const result = await performScreenshot(input);
    return renderScreenshotResult(result);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, screenshotWindowTool, callerId);
}
