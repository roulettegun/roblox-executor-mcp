import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { clientStampPrefix, sendAndWait, toolTextResponse } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";
import { fetchScriptSearchIndex, type ScriptSearchDocument } from "./script-sources.js";

const DEFAULT_SCRIPT_MAX_LINES = 80;
const HARD_SCRIPT_MAX_LINES = 2000;

function normalizeMaxLines(maxLines: number): number {
  if (!Number.isFinite(maxLines)) return DEFAULT_SCRIPT_MAX_LINES;
  return Math.min(HARD_SCRIPT_MAX_LINES, Math.max(1, Math.floor(maxLines)));
}

function formatSourceRange(
  source: string,
  startLine?: number,
  endLine?: number,
  maxLines: number = DEFAULT_SCRIPT_MAX_LINES
): string {
  const lines = source.split(/\r?\n/);
  const totalLines = lines.length;
  const lineBudget = normalizeMaxLines(maxLines);
  const start =
    startLine === undefined
      ? 1
      : Math.max(1, Math.min(Math.floor(startLine), totalLines));
  const requestedEnd =
    endLine === undefined
      ? totalLines
      : Math.max(start, Math.min(Math.floor(endLine), totalLines));
  const end = Math.min(requestedEnd, start + lineBudget - 1);
  const truncated = end < requestedEnd;
  const header = `-- Lines ${start}-${end} of ${totalLines}`;
  const footer = truncated
    ? `\n-- Output truncated to ${lineBudget} lines. Rerun with startLine=${end + 1} or a tighter range to continue.`
    : "";

  return `${header}\n${lines.slice(start - 1, end).join("\n")}${footer}`;
}

function findStoredScript(
  scripts: ScriptSearchDocument[],
  scriptPath?: string,
  debugId?: string
): ScriptSearchDocument | undefined {
  if (debugId !== undefined) {
    return scripts.find((script) => script.debugId === debugId);
  }
  return scripts.find((script) => script.path === scriptPath);
}

export const getScriptContentTool = defineUnifiedTool({
  name: "get-script-content",
  title: "Get the content of a script in the Roblox Game Client",
  description:
    "Get decompiled source for a Roblox script by path, <ScriptProxy: debugId>, or getter code. Supports startLine/endLine ranges.",
  inputShape: {
    scriptGetterSource: z
      .string()
      .describe("Code returning a client-side LuaSourceContainer instance.")
      .optional(),
    scriptPath: z
      .string()
      .describe(
        "Instance path or <ScriptProxy: debugId>. Use literal angle brackets < >."
      )
      .optional(),
    startLine: z
      .number()
      .describe("Optional 1-based start line.")
      .optional(),
    endLine: z
      .number()
      .describe("Optional 1-based inclusive end line.")
      .optional(),
    maxLines: z
      .number()
      .describe("Maximum lines to return (default: 80, max: 2000).")
      .optional()
      .default(DEFAULT_SCRIPT_MAX_LINES),
    clientId: clientIdSchema,
    maxOutputChars: maxOutputCharsSchema,
  },
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  truncationHint: "Rerun get-script-content with startLine/endLine or a smaller maxLines value.",
  validate({ scriptGetterSource, scriptPath }) {
    if (scriptGetterSource === undefined && scriptPath === undefined) {
      return "Must provide either scriptGetterSource or scriptPath.";
    }
    if (scriptGetterSource !== undefined && scriptPath !== undefined) {
      return "Must provide either scriptGetterSource or scriptPath, not both.";
    }
    return null;
  },
  async execute(
    { scriptGetterSource, scriptPath, startLine, endLine, maxLines, clientId, maxOutputChars },
    ctx
  ) {
    const scriptProxyMatch = (scriptPath ?? scriptGetterSource ?? "").match(/^<ScriptProxy: (.+)>$/);

    if (scriptPath !== undefined) {
      const indexResult = fetchScriptSearchIndex({
        allowIncomplete: true,
        callerId: ctx.callerId,
        clientId,
      });
      if (indexResult.ok) {
        const storedScript = findStoredScript(
          indexResult.index.scripts,
          scriptPath,
          scriptProxyMatch?.[1]
        );

        if (storedScript) {
          return unifiedFromMcp(
            toolTextResponse(
              clientStampPrefix(ctx.callerId, clientId) +
                formatSourceRange(storedScript.source, startLine, endLine, maxLines),
              {
                maxOutputChars,
                truncationHint:
                  "Rerun get-script-content with startLine/endLine or a smaller maxLines value.",
              }
            )
          );
        }
      } else if (scriptProxyMatch) {
        return unifiedFromMcp(indexResult.response);
      }
    }

    const data = scriptProxyMatch
      ? { debugId: scriptProxyMatch[1], startLine, endLine, maxLines }
      : {
          ...(scriptPath !== undefined ? { path: scriptPath } : {}),
          source: scriptGetterSource === undefined ? `return ${scriptPath}` : scriptGetterSource,
          startLine,
          endLine,
          maxLines,
        };

    const mcp = await sendAndWait({
      type: "get-script-content",
      data,
      clientId,
      callerId: ctx.callerId,
      maxOutputChars,
      stampClient: true,
      truncationHint: "Rerun get-script-content with startLine/endLine or a smaller maxLines value.",
      failureMessage: () => "Failed to get script content.",
    });
    return unifiedFromMcp(mcp);
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, getScriptContentTool, callerId);
}
