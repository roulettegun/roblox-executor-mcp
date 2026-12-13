import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import { clientStampPrefix, toolTextResponse } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";
import { fetchScriptSearchIndex, type ScriptSearchDocument } from "./script-sources.js";

interface ScriptMatch {
  script: ScriptSearchDocument;
  blocks: string[];
}

interface SearchOptions {
  query: string;
  limit: number;
  contextLines: number;
  maxMatchesPerScript: number;
  maxResults: number;
  literal: boolean;
  caseSensitive: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileQuery(query: string, literal: boolean, caseSensitive: boolean): RegExp {
  return new RegExp(literal ? escapeRegExp(query) : query, caseSensitive ? "" : "i");
}

function clampInt(value: number, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function getLineBlock(lines: string[], lineIndex: number, contextLines: number): string {
  const block: string[] = [];
  const start = Math.max(0, lineIndex - contextLines);
  const end = Math.min(lines.length - 1, lineIndex + contextLines);
  for (let i = start; i <= end; i += 1) {
    const marker = i === lineIndex ? ">" : " ";
    block.push(`${marker} ${i + 1}: ${lines[i] ?? ""}`);
  }
  return block.join("\n");
}

function searchScripts(
  scripts: ScriptSearchDocument[],
  regex: RegExp,
  options: SearchOptions
): { matches: ScriptMatch[]; totalMatches: number; limited: boolean } {
  const limit = clampInt(options.limit, 10, 1, 100);
  const contextLines = clampInt(options.contextLines, 1, 0, 10);
  const maxMatchesPerScript = clampInt(options.maxMatchesPerScript, 3, 1, 50);
  const maxResults = clampInt(options.maxResults, 30, 1, 1000);

  const matches: ScriptMatch[] = [];
  let totalMatches = 0;
  let limited = false;

  for (const script of scripts) {
    if (matches.length >= limit || totalMatches >= maxResults) {
      limited = true;
      break;
    }

    const effectiveCap = Math.min(maxMatchesPerScript, maxResults - totalMatches);
    if (effectiveCap <= 0) {
      limited = true;
      break;
    }

    const lines = script.source.split(/\r?\n/);
    const blocks: string[] = [];

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      if (blocks.length >= effectiveCap) break;
      const line = lines[lineIndex] ?? "";
      if (!regex.test(line)) continue;
      blocks.push(getLineBlock(lines, lineIndex, contextLines));
    }

    if (blocks.length === 0) continue;

    totalMatches += blocks.length;
    matches.push({ script, blocks });
    if (blocks.length >= maxMatchesPerScript || totalMatches >= maxResults) {
      limited = true;
    }
  }

  return { matches, totalMatches, limited };
}

function formatResults(
  totalMatches: number,
  matches: ScriptMatch[],
  limited: boolean,
  syncNote: string
): string {
  const header =
    `${totalMatches} total ${totalMatches === 1 ? "match" : "matches"} across ` +
    `${matches.length}${matches.length === 1 ? " script" : " scripts"}` +
    (limited ? " (results limited)" : "") +
    syncNote;

  if (matches.length === 0) return header;

  const body = matches.map(({ script, blocks }) => {
    const scriptPath = script.path || `<ScriptProxy: ${script.debugId}>`;
    const matchCount = blocks.length;
    return (
      `[${scriptPath}] ${matchCount}${matchCount === 1 ? " match" : " matches"}\n\n` +
      blocks.join("\n\n")
    );
  });

  return header + "\n\n" + body.join("\n\n---\n\n");
}

export const scriptGrepTool = defineUnifiedTool({
  name: "script-grep",
  title: "Grep across all scripts in the game",
  description:
    "Search decompiled Roblox scripts with regex or literal string matching. Starts script indexing on demand if not yet running.",
  inputShape: {
    query: z
      .string()
      .describe("Search pattern (JavaScript RegExp syntax). Set literal=true for exact string match."),
    limit: z
      .number()
      .describe("Maximum number of scripts to return results from (default: 10)")
      .optional()
      .default(10),
    contextLines: z
      .number()
      .describe("Lines of context before/after each match (default: 1)")
      .optional()
      .default(1),
    maxMatchesPerScript: z
      .number()
      .describe("Maximum matches per script (default: 3)")
      .optional()
      .default(3),
    maxResults: z
      .number()
      .describe("Maximum total matches across all scripts (default: 30)")
      .optional()
      .default(30),
    literal: z
      .boolean()
      .describe("Treat query as plain literal string (default: false)")
      .optional()
      .default(false),
    caseSensitive: z
      .boolean()
      .describe("Case-sensitive match (default: true)")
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
  truncationHint: "Rerun script-grep with a narrower query, lower limit, or lower maxResults.",
  async execute(options, ctx) {
    let regex: RegExp;
    try {
      regex = compileQuery(options.query, options.literal, options.caseSensitive);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return unifiedFromMcp(toolTextResponse(`Invalid regex pattern: ${message}`, {}, true));
    }

    const indexResult = fetchScriptSearchIndex({
      allowIncomplete: true,
      startMapping: true,
      callerId: ctx.callerId,
      clientId: options.clientId,
    });
    if (!indexResult.ok) return unifiedFromMcp(indexResult.response);

    const { matches, totalMatches, limited } = searchScripts(
      indexResult.index.scripts,
      regex,
      options
    );

    const index = indexResult.index;
    const syncNote = index.hasFinishedMapping
      ? ""
      : ` (partial index: ${index.mappedSources}/${index.sourcesToMap} scripts uploaded)`;

    return unifiedFromMcp(
      toolTextResponse(
        clientStampPrefix(ctx.callerId, options.clientId) +
          formatResults(totalMatches, matches, limited, syncNote),
        {
          maxOutputChars: options.maxOutputChars,
          truncationHint: "Rerun script-grep with a narrower query, lower limit, or lower maxResults.",
        }
      )
    );
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, scriptGrepTool, callerId);
}
