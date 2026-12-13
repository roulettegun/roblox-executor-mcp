import type { IncomingMessage, ServerResponse } from "http";
import { getActiveClients } from "../../../bridge/handlers/shared/registry.js";
import { SERVER_VERSION, serverStartTime } from "../../../config.js";

export function GET(_req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(
    JSON.stringify({
      startTime: serverStartTime,
      clientCount: getActiveClients().length,
      version: SERVER_VERSION,
      platform: process.platform,
      arch: process.arch,
    })
  );
}
