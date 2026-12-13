import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { HTTP_MCP_ENABLED, SERVER_NAME, SERVER_VERSION } from "../../config.js";
import { clearActiveClientId } from "../../bridge/handlers/shared/registry.js";
import { registerAllTools } from "../../tools/index.js";
import { readJsonBody } from "../body.js";

const sessions = new Map<
  string,
  { server: McpServer; transport: StreamableHTTPServerTransport; callerId: string }
>();

function createHttpMcpSession(): {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  callerId: string;
} {
  const sessionUuid = crypto.randomUUID();
  const callerId = `http-mcp:${sessionUuid}`;
  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      instructions:
        "Roblox Executor MCP v3 (Streamable HTTP). Pass clientId or call set-active-client when multiple Roblox clients are connected.",
    }
  );
  registerAllTools(server, callerId);

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => sessionUuid,
    onsessioninitialized: (sid) => {
      sessions.set(sid, { server, transport, callerId });
    },
  });

  transport.onclose = () => {
    const sid = transport.sessionId;
    if (sid) sessions.delete(sid);
    clearActiveClientId(callerId);
  };

  void server.connect(transport);
  return { server, transport, callerId };
}

async function handleMcpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!HTTP_MCP_ENABLED) {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Streamable HTTP MCP endpoint is disabled (--no-http-mcp)." }));
    return;
  }

  const sessionHeader = req.headers["mcp-session-id"];
  const sessionId = typeof sessionHeader === "string" ? sessionHeader : undefined;

  if (sessionId && sessions.has(sessionId)) {
    const session = sessions.get(sessionId)!;
    const parsedBody = req.method === "POST" ? await readJsonBody(req) : undefined;
    await session.transport.handleRequest(req, res, parsedBody);
    return;
  }

  if (req.method === "POST" && !sessionId) {
    const parsedBody = await readJsonBody(req);
    const { transport } = createHttpMcpSession();
    await transport.handleRequest(req, res, parsedBody);
    return;
  }

  res.writeHead(400, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Invalid or missing mcp-session-id." }));
}

export async function POST(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleMcpRequest(req, res);
}

export async function GET(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleMcpRequest(req, res);
}

export async function DELETE(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleMcpRequest(req, res);
}
