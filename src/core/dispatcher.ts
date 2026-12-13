import { z, type ZodRawShape } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import {
  DEFAULT_CALLER_ID,
  resolveTargetClientForCaller,
} from "../bridge/handlers/shared/registry.js";
import {
  isSecondaryRelay,
  relayToolToApi,
  type ToolTextResponse,
} from "../tools/factory.js";

export interface ToolDispatchContext {
  callerId: string;
  source: "mcp" | "http-api" | "dashboard";
  asyncJob?: boolean;
}

export interface UnifiedToolResult {
  mcp: ToolTextResponse;
  http: Record<string, unknown>;
}

export interface UnifiedToolDefinition<Shape extends ZodRawShape = ZodRawShape> {
  name: string;
  aliases?: string[];
  title: string;
  description: string;
  inputShape: Shape;
  annotations?: ToolAnnotations;
  relayTimeoutMs?: number;
  maxOutputCharsForRelay?: (input: z.infer<z.ZodObject<Shape>>) => number | undefined;
  truncationHint?: string;
  validate?: (input: z.infer<z.ZodObject<Shape>>) => string | null;
  execute: (
    input: z.infer<z.ZodObject<Shape>>,
    ctx: ToolDispatchContext
  ) => Promise<UnifiedToolResult> | UnifiedToolResult;
}

interface RegisteredToolRecord {
  def: UnifiedToolDefinition<ZodRawShape>;
  schema: z.ZodObject<ZodRawShape>;
}

const toolRegistry = new Map<string, RegisteredToolRecord>();
const aliasToCanonical = new Map<string, string>();

export function mcpTextToHttpPayload(mcp: ToolTextResponse): Record<string, unknown> {
  const first = mcp.content[0];
  if (!first) {
    return mcp.isError ? { error: "Unknown error" } : { result: "" };
  }
  if (first.type === "image") {
    return {
      imageBase64: first.data,
      mimeType: first.mimeType,
    };
  }
  if (mcp.isError) {
    return { error: first.text };
  }
  return { result: first.text };
}

export function unifiedFromMcp(
  mcp: ToolTextResponse,
  extraHttp?: Record<string, unknown>
): UnifiedToolResult {
  return {
    mcp,
    http: {
      ...mcpTextToHttpPayload(mcp),
      ...(extraHttp ?? {}),
    },
  };
}

export function defineUnifiedTool<Shape extends ZodRawShape>(
  def: UnifiedToolDefinition<Shape>
): UnifiedToolDefinition<Shape> {
  const schema = z.object(def.inputShape);
  const record: RegisteredToolRecord = {
    def: def as unknown as UnifiedToolDefinition<ZodRawShape>,
    schema: schema as unknown as z.ZodObject<ZodRawShape>,
  };
  toolRegistry.set(def.name, record);
  for (const alias of def.aliases ?? []) {
    aliasToCanonical.set(alias, def.name);
  }
  return def;
}

export function registerUnifiedToolOnMcp<Shape extends ZodRawShape>(
  server: McpServer,
  def: UnifiedToolDefinition<Shape>,
  callerId: string = DEFAULT_CALLER_ID
): void {
  // Ensure tool is registered in the unified dispatcher even when only one file is imported in tests.
  if (!toolRegistry.has(def.name)) {
    defineUnifiedTool(def);
  }

  server.registerTool(
    def.name,
    {
      title: def.title,
      description: def.description,
      inputSchema: def.inputShape,
      ...(def.annotations ? { annotations: def.annotations } : {}),
    },
    (async (rawArgs: Record<string, unknown>): Promise<CallToolResult> => {
      const ctx: ToolDispatchContext = {
        callerId,
        source: "mcp",
      };
      const result = await invokeUnifiedTool(def.name, rawArgs ?? {}, ctx);
      return result.mcp as CallToolResult;
    }) as never
  );
}

export async function invokeUnifiedTool(
  toolName: string,
  rawInput: Record<string, unknown>,
  ctx: ToolDispatchContext = { callerId: DEFAULT_CALLER_ID, source: "http-api" }
): Promise<UnifiedToolResult> {
  const canonicalName = aliasToCanonical.get(toolName) ?? toolName;
  const record = toolRegistry.get(canonicalName);
  if (!record) {
    const error = `Unknown tool type: ${toolName}`;
    return unifiedFromMcp({ content: [{ type: "text", text: error }], isError: true });
  }

  const parsed = record.schema.safeParse(rawInput);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
      .join("; ");
    const error = `Invalid arguments for ${canonicalName}: ${issues}`;
    return unifiedFromMcp({ content: [{ type: "text", text: error }], isError: true });
  }

  const input = parsed.data;
  if (record.def.validate) {
    const customError = record.def.validate(input);
    if (customError) {
      return unifiedFromMcp({ content: [{ type: "text", text: customError }], isError: true });
    }
  }

  if (ctx.source === "mcp" && isSecondaryRelay()) {
    const mcp = await relayToolToApi(
      canonicalName,
      input as Record<string, unknown>,
      record.def.relayTimeoutMs ?? 60000,
      {
        maxOutputChars: record.def.maxOutputCharsForRelay?.(input) ?? (input.maxOutputChars as number | undefined),
        truncationHint: record.def.truncationHint,
      },
      ctx.callerId
    );
    return unifiedFromMcp(mcp);
  }

  return record.def.execute(input, ctx);
}

export function getRegisteredToolNames(): string[] {
  return [...toolRegistry.keys()];
}

export function resolveClientOrError(callerId: string, explicitClientId?: string) {
  return resolveTargetClientForCaller(callerId, explicitClientId);
}
