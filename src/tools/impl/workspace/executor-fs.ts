import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { describeResponse, sendAndWait } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";

function validateRelativeWorkspacePath(relPath: string): string | null {
  const normalized = relPath.replace(/\\/g, "/").trim();
  if (
    normalized.startsWith("/") ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.split("/").some((seg) => seg === "..")
  ) {
    return "Path must stay relative to the executor workspace (no absolute paths or '..' traversal).";
  }
  return null;
}

export const executorFsTool = defineUnifiedTool({
  name: "executor-fs",
  title: "Access executor workspace files",
  description:
    "Capability-gated access to the Roblox executor's sandboxed workspace directory (list, read, write, exists, mkdir, delete) using listfiles/readfile/writefile.",
  inputShape: {
    operation: z
      .enum(["list", "read", "write", "exists", "mkdir", "delete"])
      .describe("Workspace file operation."),
    path: z
      .string()
      .describe("Relative path inside the executor workspace (empty or '.' for workspace root when listing).")
      .optional()
      .default(""),
    content: z
      .string()
      .describe("File content when operation='write'.")
      .optional(),
    clientId: clientIdSchema,
    maxOutputChars: maxOutputCharsSchema,
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  },
  validate({ operation, path, content }) {
    const err = validateRelativeWorkspacePath(path);
    if (err) return err;
    if (operation !== "list" && !path.trim()) {
      return `path is required for operation=${operation}.`;
    }
    if (operation === "write" && content === undefined) {
      return "content is required for operation=write.";
    }
    return null;
  },
  async execute({ operation, path, content, clientId, maxOutputChars }, ctx) {
    const cleanPath = path.replace(/\\/g, "/").replace(/^\/+/, "").trim();
    const mcp = await sendAndWait({
      type: "executor-fs",
      data: {
        operation,
        path: cleanPath === "." ? "" : cleanPath,
        ...(content !== undefined ? { content } : {}),
      },
      clientId,
      callerId: ctx.callerId,
      maxOutputChars,
      stampClient: true,
      failureMessage: (response) =>
        "Executor workspace operation failed: " + describeResponse(response),
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, executorFsTool, callerId);
}
