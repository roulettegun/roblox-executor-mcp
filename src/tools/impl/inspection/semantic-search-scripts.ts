import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  defineUnifiedTool,
  registerUnifiedToolOnMcp,
  unifiedFromMcp,
} from "../../../core/dispatcher.js";
import {
  semanticIndexReadyMessage,
  semanticPartialIndexWarning,
} from "../../../semantic/index-status.js";
import {
  completeProgressJob,
  createProgressJob,
  failProgressJob,
  updateProgressJob,
} from "../../../semantic/progress.js";
import { loadSemanticSettings, validateSemanticSettings } from "../../../semantic/settings.js";
import {
  semanticIndexCodebase,
  semanticSearchScripts,
  type SemanticSearchOutput,
} from "../../../semantic/vector-index.js";
import { clientStampPrefix, formatToolText, toolTextResponse } from "../../factory.js";
import { clientIdSchema, maxOutputCharsSchema } from "../../schemas.js";
import { fetchScriptSearchIndex } from "./script-sources.js";

function normalizeLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 10;
  return Math.max(1, Math.min(50, Math.floor(limit)));
}

function formatSemanticResults(query: string, output: SemanticSearchOutput): string {
  const { results, chunkCount, embeddedChunks, sourceIndexComplete, isPartialIndex } = output;

  const header =
    `${results.length} semantic ${results.length === 1 ? "match" : "matches"} ` +
    `for "${query}" across ${chunkCount} ${chunkCount === 1 ? "chunk" : "chunks"}`;

  const parts: string[] = [];
  const warning = isPartialIndex
    ? semanticPartialIndexWarning({ chunkCount, embeddedChunks, sourceIndexComplete })
    : undefined;
  if (warning) parts.push(warning);
  parts.push(header);

  if (results.length > 0) {
    parts.push(
      results
        .map((result, index) => {
          const signals =
            result.features.length > 0 ? `\nSignals: ${result.features.join(", ")}` : "";
          return (
            `${index + 1}. [${result.path}] lines ${result.startLine}-${result.endLine} ` +
            `(${result.chunkType}: ${result.label}; hybrid ${result.score.toFixed(4)}, dense ${result.denseScore.toFixed(4)}, lexical ${result.lexicalScore.toFixed(4)})\n` +
            `Summary: ${result.summary}${signals}\n\n${result.snippet}`
          );
        })
        .join("\n\n---\n\n")
    );
  }

  return parts.join("\n\n");
}

export const semanticSearchScriptsTool = defineUnifiedTool({
  name: "semantic-search-scripts",
  aliases: ["semantic-search"],
  title: "Semantically search scripts in the game",
  description:
    "Find decompiled Roblox scripts by behavior using enriched semantic embeddings plus lexical signals.",
  inputShape: {
    query: z
      .string()
      .describe("Natural-language description of the code behavior to find."),
    limit: z
      .number()
      .describe("Maximum semantic matches to return (default: 5, max: 50).")
      .optional()
      .default(5),
    minScore: z
      .number()
      .describe("Optional minimum dense cosine score.")
      .optional(),
    requireFullIndex: z
      .boolean()
      .describe("Build/complete semantic index before searching (default: true).")
      .optional()
      .default(true),
    indexOnly: z
      .boolean()
      .describe("Only build/refresh the semantic index without searching.")
      .optional()
      .default(false),
    clientId: clientIdSchema,
    maxOutputChars: maxOutputCharsSchema,
  },
  annotations: {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: true,
  },
  relayTimeoutMs: 120000,
  truncationHint: "Rerun semantic-search-scripts with a lower limit or higher minScore.",
  async execute({ query, limit, minScore, requireFullIndex, indexOnly, clientId, maxOutputChars }, ctx) {
    const indexResult = fetchScriptSearchIndex({
      allowIncomplete: true,
      startMapping: true,
      callerId: ctx.callerId,
      clientId,
    });
    if (!indexResult.ok) return unifiedFromMcp(indexResult.response);

    const settings = await loadSemanticSettings();
    const settingsError = validateSemanticSettings(settings);
    if (settingsError) {
      return unifiedFromMcp(
        toolTextResponse(
          `Semantic search is not configured: ${settingsError} Configure it from the MCP dashboard.`,
          {},
          true
        )
      );
    }

    const clampedLimit = normalizeLimit(limit);

    if (ctx.asyncJob) {
      const job = createProgressJob(
        indexOnly ? "semantic-index" : "semantic-search",
        indexOnly ? "Starting semantic index" : "Starting semantic search"
      );

      void (async () => {
        try {
          if (indexOnly || requireFullIndex) {
            const { chunkCount, embeddedChunks, sourceIndexComplete } =
              await semanticIndexCodebase(indexResult.index, settings, (progress) =>
                updateProgressJob(job.id, progress)
              );
            if (indexOnly) {
              completeProgressJob(
                job.id,
                semanticIndexReadyMessage(
                  { chunkCount, embeddedChunks, sourceIndexComplete },
                  indexResult.index
                )
              );
              return;
            }
          }

          const output = await semanticSearchScripts(
            indexResult.index,
            settings,
            query,
            clampedLimit,
            minScore,
            (progress) => updateProgressJob(job.id, progress)
          );

          if (requireFullIndex && output.isPartialIndex) {
            failProgressJob(
              job.id,
              "Semantic search did not complete a full index; refusing partial results."
            );
            return;
          }

          completeProgressJob(
            job.id,
            formatToolText(
              clientStampPrefix(ctx.callerId, clientId) + formatSemanticResults(query, output),
              {
                maxOutputChars,
                truncationHint: "Rerun semantic-search-scripts with a lower limit or higher minScore.",
              }
            )
          );
        } catch (error) {
          failProgressJob(job.id, error instanceof Error ? error.message : String(error));
        }
      })();

      return {
        mcp: toolTextResponse(`Started semantic job ${job.id}`),
        http: { jobId: job.id, progressUrl: `/api/tool-progress?id=${job.id}` },
      };
    }

    try {
      if (indexOnly || requireFullIndex) {
        const { chunkCount, embeddedChunks, sourceIndexComplete } = await semanticIndexCodebase(
          indexResult.index,
          settings
        );
        if (indexOnly) {
          return unifiedFromMcp(
            toolTextResponse(
              semanticIndexReadyMessage(
                { chunkCount, embeddedChunks, sourceIndexComplete },
                indexResult.index
              ),
              { maxOutputChars }
            )
          );
        }
      }

      const output = await semanticSearchScripts(
        indexResult.index,
        settings,
        query,
        clampedLimit,
        minScore
      );

      if (requireFullIndex && output.isPartialIndex) {
        return unifiedFromMcp(
          toolTextResponse(
            "Semantic search did not complete a full index; refusing partial results. Rerun with requireFullIndex=false only if partial results are acceptable.",
            {},
            true
          )
        );
      }

      return unifiedFromMcp(
        toolTextResponse(
          clientStampPrefix(ctx.callerId, clientId) + formatSemanticResults(query, output),
          {
            maxOutputChars,
            truncationHint: "Rerun semantic-search-scripts with a lower limit or higher minScore.",
          }
        )
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return unifiedFromMcp(toolTextResponse(`Semantic search failed: ${message}`, {}, true));
    }
  },
});

export default function register(server: McpServer, callerId?: string): void {
  registerUnifiedToolOnMcp(server, semanticSearchScriptsTool, callerId);
}
