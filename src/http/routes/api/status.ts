import type { IncomingMessage, ServerResponse } from "http";
import { relayClients } from "../../../bridge/handlers/shared/communication.js";
import { getActiveClients } from "../../../bridge/handlers/shared/registry.js";
import { getScriptSourceIndex } from "../../../bridge/handlers/shared/script-source-store.js";
import { BRIDGE_HOST, REQUIRES_BRIDGE_AUTH, SERVER_VERSION, WS_PORT, serverStartTime } from "../../../config.js";
import { getCacheStats } from "../../../core/sqlite-cache.js";
import { loadSemanticSettings, validateSemanticSettings } from "../../../semantic/settings.js";
import { getSemanticIndexStats } from "../../../semantic/vector-index.js";

export async function GET(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  const active = getActiveClients();
  const settings = await loadSemanticSettings();
  const canReadSemanticStats = validateSemanticSettings(settings) === null;

  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(
    JSON.stringify({
      version: SERVER_VERSION,
      startedAt: serverStartTime,
      platform: process.platform,
      arch: process.arch,
      host: BRIDGE_HOST,
      port: WS_PORT,
      authEnforced: REQUIRES_BRIDGE_AUTH,
      connected: active.length > 0,
      clientCount: active.length,
      role: "Primary",
      relayClients: relayClients.size,
      cache: getCacheStats(),
      clients: active.map((c) => {
        const scriptIndex = getScriptSourceIndex({
          clientId: c.clientId,
          placeId: c.placeId,
          jobId: c.jobId,
        });
        const semanticIndex = canReadSemanticStats
          ? getSemanticIndexStats(scriptIndex, settings)
          : { chunkCount: 0, embeddedChunks: 0 };

        return {
          clientId: c.clientId,
          username: c.username,
          userId: c.userId,
          placeId: c.placeId,
          jobId: c.jobId,
          placeName: c.placeName,
          transport: c.transport,
          executorName: c.executorName,
          executorVersion: c.executorVersion,
          pingMs: c.pingMs,
          connectedAt: c.connectedAt,
          lastHeartbeat: c.lastHeartbeat,
          capabilities: c.capabilities,
          scriptSync: {
            hasFinishedMapping: scriptIndex.hasFinishedMapping,
            mappedSources: scriptIndex.mappedSources,
            processedSources: scriptIndex.processedSources,
            skippedSources: scriptIndex.skippedSources,
            sourcesToMap: scriptIndex.sourcesToMap,
            sourceGap: scriptIndex.sourceGap,
            sourceIndexComplete: scriptIndex.sourceIndexComplete,
          },
          semanticIndex,
        };
      }),
    })
  );
}
