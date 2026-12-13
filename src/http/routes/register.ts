import type { IncomingMessage, ServerResponse } from "http";
import { registerClient } from "../../bridge/handlers/shared/registry.js";
import { readJsonBody } from "../body.js";

interface RegisterBody {
  username?: string;
  userId?: number;
  placeId?: number;
  jobId?: string;
  placeName?: string;
  sessionId?: string;
  executorName?: string;
  executorVersion?: string;
  osPlatform?: string;
  pid?: number;
  capabilities?: Record<string, boolean>;
}

export async function POST(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const info = await readJsonBody<RegisterBody>(req);
  const clientId = registerClient({
    username: info.username || "Unknown",
    userId: info.userId || 0,
    placeId: info.placeId || 0,
    jobId: info.jobId || "",
    placeName: info.placeName || "Unknown",
    sessionId: info.sessionId,
    executorName: info.executorName,
    executorVersion: info.executorVersion,
    osPlatform: info.osPlatform,
    pid: info.pid,
    capabilities: info.capabilities,
    transport: "http",
  });
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ clientId }));
}
