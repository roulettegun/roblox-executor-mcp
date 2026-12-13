import crypto from "crypto";
import { WebSocket } from "ws";
import { HTTP_POLL_TIMEOUT } from "../../../config.js";
import { eventBus } from "../../../core/event-bus.js";
import type { RobloxClient } from "../../types.js";
import { clearScriptSourceIndex } from "./script-source-store.js";
import { clearDecompilerHealthForClient } from "../../../decompiler/health.js";

const clientRegistry: Map<string, RobloxClient> = new Map();
const wsToClientId: Map<WebSocket, string> = new Map();
const HTTP_CLIENT_RETENTION_MS = HTTP_POLL_TIMEOUT * 2;

export const DEFAULT_CALLER_ID = "default";

interface CallerSelection {
  clientId: string;
  remote: boolean;
}

const callerActiveClients: Map<string, CallerSelection> = new Map();
const disconnectListeners: Set<(clientId: string) => void> = new Set();

export function onClientRemoved(listener: (clientId: string) => void): () => void {
  disconnectListeners.add(listener);
  return () => disconnectListeners.delete(listener);
}

function isClientActive(entry: RobloxClient): boolean {
  if (entry.transport === "ws") {
    return Boolean(entry.ws && entry.ws.readyState === WebSocket.OPEN);
  }
  return Date.now() - entry.lastHttpPoll < HTTP_POLL_TIMEOUT;
}

function serializeClientSummary(c: RobloxClient): Record<string, unknown> {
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
  };
}

function removeClient(clientId: string, reason: string): void {
  const entry = clientRegistry.get(clientId);
  if (!entry) return;
  if (entry.ws) wsToClientId.delete(entry.ws);
  entry.pendingPollResolve?.([]);
  clientRegistry.delete(clientId);

  for (const [callerId, selection] of callerActiveClients.entries()) {
    if (!selection.remote && selection.clientId === clientId) {
      callerActiveClients.delete(callerId);
    }
  }

  for (const listener of disconnectListeners) {
    try {
      listener(clientId);
    } catch {
      // ignore listener errors during teardown
    }
  }

  clearScriptSourceIndex(clientId);
  clearDecompilerHealthForClient(clientId);
  eventBus.publish({
    type: "client:disconnected",
    timestamp: Date.now(),
    clientId,
    reason,
  });
  console.error(`[Registry] Client ${reason}: ${clientId}`);
}

export function cleanupInactiveHttpClients(now = Date.now()): number {
  let removed = 0;
  for (const [clientId, entry] of clientRegistry) {
    if (entry.transport !== "http" || now - entry.lastHttpPoll < HTTP_CLIENT_RETENTION_MS) continue;
    removeClient(clientId, "expired");
    removed += 1;
  }
  return removed;
}

const cleanupTimer = setInterval(cleanupInactiveHttpClients, HTTP_POLL_TIMEOUT);
cleanupTimer.unref();

function findClientBySessionId(sessionId: string): RobloxClient | undefined {
  for (const entry of clientRegistry.values()) {
    if (entry.sessionId === sessionId) return entry;
  }
  return undefined;
}

function findUniqueClientByIdOrPrefix(clientId: string): RobloxClient | undefined {
  const normalized = clientId.trim();
  if (!normalized) return undefined;

  const exact = clientRegistry.get(normalized);
  if (exact) return exact;

  const matches = getActiveClients().filter((entry) => entry.clientId.startsWith(normalized));
  return matches.length === 1 ? matches[0] : undefined;
}

export function getActiveClientId(callerId: string = DEFAULT_CALLER_ID): string | undefined {
  const selection = callerActiveClients.get(callerId);
  if (!selection) return undefined;
  if (selection.remote) return selection.clientId;

  const active = clientRegistry.get(selection.clientId);
  if (!active || !isClientActive(active)) {
    callerActiveClients.delete(callerId);
    return undefined;
  }
  return selection.clientId;
}

export function setActiveClientId(
  clientId: string,
  options: { remote?: boolean; callerId?: string } = {}
): void {
  const callerId = options.callerId ?? DEFAULT_CALLER_ID;
  callerActiveClients.set(callerId, {
    clientId,
    remote: options.remote === true,
  });
}

export function clearActiveClientId(callerId: string = DEFAULT_CALLER_ID): void {
  callerActiveClients.delete(callerId);
}

export function resetRegistry(): void {
  for (const clientId of [...clientRegistry.keys()]) removeClient(clientId, "reset");
  wsToClientId.clear();
  callerActiveClients.clear();
}

export function registerClient(info: {
  username: string;
  userId: number;
  placeId: number;
  jobId: string;
  placeName: string;
  sessionId?: string;
  executorName?: string;
  executorVersion?: string;
  osPlatform?: string;
  pid?: number;
  capabilities?: Record<string, boolean>;
  transport: "ws" | "http";
  ws?: WebSocket;
}): string {
  const now = Date.now();
  const existing = info.sessionId ? findClientBySessionId(info.sessionId) : undefined;
  if (existing) {
    // Two connectors in one Roblox session share a session id. Tell the older one it was
    // replaced so it stops, instead of reconnecting and kicking the newer one off in a loop.
    const replacedNotice = JSON.stringify({
      type: "replaced",
      reason: "Another connector registered for this Roblox session.",
    });
    if (existing.ws && existing.ws !== info.ws) {
      wsToClientId.delete(existing.ws);
      try {
        existing.ws.send(replacedNotice);
        existing.ws.close();
      } catch {
        // Best effort cleanup; the new transport below is authoritative.
      }
    }

    existing.pendingPollResolve?.(
      existing.transport === "http" && info.transport === "ws" ? [replacedNotice] : []
    );
    existing.username = info.username;
    existing.userId = info.userId;
    existing.placeId = info.placeId;
    existing.jobId = info.jobId;
    existing.placeName = info.placeName;
    existing.sessionId = info.sessionId;
    if (info.executorName !== undefined) existing.executorName = info.executorName;
    if (info.executorVersion !== undefined) existing.executorVersion = info.executorVersion;
    if (info.osPlatform !== undefined) existing.osPlatform = info.osPlatform;
    if (info.pid !== undefined) existing.pid = info.pid;
    if (info.capabilities !== undefined) existing.capabilities = info.capabilities;
    existing.transport = info.transport;
    existing.ws = info.ws;
    existing.lastHttpPoll = now;
    existing.lastHeartbeat = now;
    existing.pendingPollResolve = null;

    if (info.ws) {
      wsToClientId.set(info.ws, existing.clientId);
    }

    eventBus.publish({
      type: "client:updated",
      timestamp: now,
      client: serializeClientSummary(existing),
    });

    console.error(
      `[Registry] Client refreshed: ${existing.clientId} (${info.username} @ ${info.placeName}, ${info.transport})`
    );
    return existing.clientId;
  }

  const clientId = crypto.randomUUID();
  const entry: RobloxClient = {
    clientId,
    sessionId: info.sessionId,
    username: info.username,
    userId: info.userId,
    placeId: info.placeId,
    jobId: info.jobId,
    placeName: info.placeName,
    executorName: info.executorName,
    executorVersion: info.executorVersion,
    osPlatform: info.osPlatform,
    pid: info.pid,
    capabilities: info.capabilities,
    transport: info.transport,
    ws: info.ws,
    lastHttpPoll: now,
    lastHeartbeat: now,
    connectedAt: now,
    pendingHttpCommands: [],
    pendingPollResolve: null,
  };
  clientRegistry.set(clientId, entry);
  if (info.ws) {
    wsToClientId.set(info.ws, clientId);
  }
  eventBus.publish({
    type: "client:connected",
    timestamp: now,
    client: serializeClientSummary(entry),
  });
  console.error(
    `[Registry] Client registered: ${clientId} (${info.username} @ ${info.placeName}, ${info.transport})`
  );
  return clientId;
}

export function updateClientHeartbeat(
  clientId: string,
  meta?: { pingMs?: number; executorName?: string; executorVersion?: string; capabilities?: Record<string, boolean> }
): void {
  const client = clientRegistry.get(clientId);
  if (!client) return;
  client.lastHeartbeat = Date.now();
  if (meta?.pingMs !== undefined && Number.isFinite(meta.pingMs)) {
    client.pingMs = Math.max(0, Math.round(meta.pingMs));
  }
  if (meta?.executorName) client.executorName = meta.executorName;
  if (meta?.executorVersion) client.executorVersion = meta.executorVersion;
  if (meta?.capabilities) client.capabilities = meta.capabilities;
}

export function unregisterClient(clientId: string): void {
  removeClient(clientId, "unregistered");
}

export function getClientById(clientId: string): RobloxClient | undefined {
  return clientRegistry.get(clientId);
}

export function getClientIdByWs(ws: WebSocket): string | undefined {
  return wsToClientId.get(ws);
}

export function getActiveClients(): RobloxClient[] {
  const active: RobloxClient[] = [];
  for (const entry of clientRegistry.values()) {
    if (isClientActive(entry)) {
      active.push(entry);
    }
  }
  return active;
}

export function formatActiveClientListForTool(callerId: string = DEFAULT_CALLER_ID): string {
  const active = getActiveClients();
  if (active.length === 0) {
    return "No Roblox clients are currently connected.";
  }

  const selectedClientId = getActiveClientId(callerId);

  return active
    .map((c) => {
      const marker = c.clientId === selectedClientId ? "* " : "  ";
      const execLabel = c.executorName ? ` ${c.executorName}${c.executorVersion ? ` ${c.executorVersion}` : ""}` : "";
      const pingLabel = c.pingMs !== undefined ? ` ${c.pingMs}ms` : "";
      return (
        `${marker}${c.clientId} | ${c.username ?? "?"} @ ${c.placeName ?? c.placeId} ` +
        `(place=${c.placeId} job=${c.jobId} ${c.transport}${execLabel}${pingLabel})`
      );
    })
    .join("\n");
}

export type ClientResolution =
  | { ok: true; client: RobloxClient }
  | { ok: false; reason: "no_client" | "invalid_client" | "ambiguous_client"; activeClients?: RobloxClient[] };

export function resolveTargetClientForCaller(
  callerId: string = DEFAULT_CALLER_ID,
  explicitClientId?: string
): ClientResolution {
  if (explicitClientId) {
    const entry = findUniqueClientByIdOrPrefix(explicitClientId);
    if (!entry || !isClientActive(entry)) {
      return { ok: false, reason: "invalid_client" };
    }
    return { ok: true, client: entry };
  }

  const selectedId = getActiveClientId(callerId);
  if (selectedId) {
    const entry = clientRegistry.get(selectedId);
    if (entry && isClientActive(entry)) {
      return { ok: true, client: entry };
    }
    callerActiveClients.delete(callerId);
  }

  const active = getActiveClients();
  if (active.length === 0) {
    return { ok: false, reason: "no_client" };
  }
  if (active.length === 1) {
    return { ok: true, client: active[0]! };
  }

  return { ok: false, reason: "ambiguous_client", activeClients: active };
}

export function resolveTargetClient(clientId?: string): RobloxClient | null {
  if (clientId) {
    const entry = findUniqueClientByIdOrPrefix(clientId);
    if (!entry) return null;
    if (!isClientActive(entry)) return null;
    return entry;
  }

  const active = getActiveClients();
  if (active.length === 0) return null;

  const wsCl = active.filter((c) => c.transport === "ws");
  if (wsCl.length > 0) return wsCl[wsCl.length - 1]!;
  return active.sort((a, b) => b.lastHttpPoll - a.lastHttpPoll)[0]!;
}
