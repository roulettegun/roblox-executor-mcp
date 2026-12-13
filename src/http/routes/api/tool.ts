import type { IncomingMessage, ServerResponse } from "http";
import { DEFAULT_CALLER_ID } from "../../../bridge/handlers/shared/registry.js";
import { invokeUnifiedTool } from "../../../core/dispatcher.js";
import { ensureUnifiedToolsRegistered } from "../../../tools/index.js";
import { readJsonBody } from "../../body.js";

interface ToolRequest {
  type?: string;
  callerId?: string;
  asyncJob?: boolean;
  [key: string]: unknown;
}

function jsonOk(res: ServerResponse, data: unknown): void {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

export async function POST(req: IncomingMessage, res: ServerResponse): Promise<void> {
  ensureUnifiedToolsRegistered();
  try {
    const body = await readJsonBody<ToolRequest>(req);
    const { type, callerId, asyncJob, ...params } = body;

    if (!type || typeof type !== "string") {
      jsonOk(res, { error: "Missing 'type' field." });
      return;
    }

    const resolvedCallerId =
      typeof callerId === "string" && callerId.trim()
        ? callerId.trim().slice(0, 120)
        : DEFAULT_CALLER_ID;

    const result = await invokeUnifiedTool(type, params, {
      callerId: resolvedCallerId,
      source: "http-api",
      asyncJob: asyncJob === true || type === "semantic-search" || type === "semantic-search-scripts",
    });

    jsonOk(res, result.http);
  } catch (err) {
    jsonOk(res, { error: `Tool execution failed: ${(err as Error).message || err}` });
  }
}
