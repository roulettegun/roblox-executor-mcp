import crypto from "crypto";
import { WebSocket } from "ws";
import { TOOL_RESPONSE_TIMEOUT } from "../../../config.js";
import type {
  DispatchResult,
  InstanceRole,
  RobloxClient,
  RobloxResponse,
  ResponseResolver,
} from "../../types.js";
import {
  DEFAULT_CALLER_ID,
  onClientRemoved,
  resolveTargetClientForCaller,
} from "./registry.js";

const MAX_PENDING_HTTP_COMMANDS = 100;

// ─── Instance role ────────────────────────────────────────────────────────────
let instanceRole: InstanceRole = "primary";

export function getInstanceRole(): InstanceRole {
  return instanceRole;
}

export function setInstanceRole(role: InstanceRole): void {
  instanceRole = role;
}

// ─── Primary-mode routing state ───────────────────────────────────────────────
export const httpResponseResolvers: Map<string, ResponseResolver> = new Map();
const pendingClientByRequestId: Map<string, string> = new Map();

export const relayClients: Set<WebSocket> = new Set();
// Keyed by the primary-side transport ID, never the ID a relay client chose.
export const relayRequestOrigin: Map<string, WebSocket> = new Map();

// ─── Secondary-mode routing state ─────────────────────────────────────────────
let relaySocket: WebSocket | null = null;
export const secondaryResponseResolvers: Map<string, ResponseResolver> = new Map();

export function getRelaySocket(): WebSocket | null {
  return relaySocket;
}

export function setRelaySocket(ws: WebSocket | null): void {
  relaySocket = ws;
}

function rejectPendingRequest(requestId: string, error: string): void {
  pendingClientByRequestId.delete(requestId);
  const resolver = httpResponseResolvers.get(requestId);
  if (resolver) {
    resolver({ id: requestId, output: undefined, error });
  }
}

onClientRemoved((clientId) => {
  for (const [requestId, targetId] of [...pendingClientByRequestId.entries()]) {
    if (targetId === clientId) {
      rejectPendingRequest(requestId, `Target Roblox client ${clientId} disconnected before responding.`);
    }
  }
});

export function resetPrimaryState(): void {
  for (const [id, resolver] of [...httpResponseResolvers]) {
    resolver({ id, output: undefined, error: "Primary connection reset." });
  }
  httpResponseResolvers.clear();
  pendingClientByRequestId.clear();
  relayClients.clear();
  relayRequestOrigin.clear();
}

export function resetSecondaryState(): void {
  for (const [id, resolver] of [...secondaryResponseResolvers]) {
    resolver({ id, output: undefined, error: "Secondary connection reset." });
  }
  secondaryResponseResolvers.clear();
}

// ─── Low-level send ───────────────────────────────────────────────────────────
export function SendToClient(target: RobloxClient, message: string, requestId?: string): void {
  if (target.transport === "ws" && target.ws && target.ws.readyState === WebSocket.OPEN) {
    target.ws.send(message);
  } else if (target.transport === "http") {
    if (target.pendingHttpCommands.length >= MAX_PENDING_HTTP_COMMANDS) {
      const dropped = target.pendingHttpCommands.shift();
      if (dropped?.requestId) {
        rejectPendingRequest(
          dropped.requestId,
          "HTTP client command queue overflowed (older queued command evicted)."
        );
      }
    }
    target.pendingHttpCommands.push({ requestId, payload: message });

    const waiter = target.pendingPollResolve;
    if (waiter) {
      target.pendingPollResolve = null;
      const batch = target.pendingHttpCommands.map((cmd) => cmd.payload);
      target.pendingHttpCommands = [];
      waiter(batch);
    }
  }
}

// ─── Response waiter ──────────────────────────────────────────────────────────
export function GetResponseOfIdFromClient(
  id: string,
  timeoutMs: number = TOOL_RESPONSE_TIMEOUT
): Promise<RobloxResponse> {
  const resolvers = instanceRole === "secondary" ? secondaryResponseResolvers : httpResponseResolvers;
  return new Promise((resolve) => {
    let settled = false;
    let timeout: NodeJS.Timeout;

    const resolveOnce: ResponseResolver = (data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      pendingClientByRequestId.delete(id);
      if (resolvers.get(id) === resolveOnce) resolvers.delete(id);
      resolve(data);
    };

    timeout = setTimeout(() => {
      resolveOnce({
        id,
        output: undefined,
        error: `Timed out waiting for response after ${timeoutMs}ms.`,
      });
    }, timeoutMs);

    // A second waiter on the same ID must not orphan the first one.
    const existing = resolvers.get(id);
    if (existing) {
      existing({
        id,
        output: undefined,
        error: `Request ${id} was superseded by a newer request with the same ID.`,
      });
    }
    resolvers.set(id, resolveOnce);
  });
}

// ─── High-level dispatch ──────────────────────────────────────────────────────
export function SendArbitraryDataToClient(
  type: string,
  data: Record<string, unknown>,
  id?: string,
  clientId?: string,
  callerId: string = DEFAULT_CALLER_ID
): DispatchResult {
  if (instanceRole === "secondary") {
    if (!relaySocket || relaySocket.readyState !== WebSocket.OPEN) return null;
    const requestId = id ?? crypto.randomUUID();
    const message = {
      id: requestId,
      ...data,
      type,
      ...(clientId ? { targetClientId: clientId } : {}),
    };
    relaySocket.send(JSON.stringify(message));
    return requestId;
  }

  // Primary mode: always resolve a single deterministic client (never silently broadcast).
  const resolution = resolveTargetClientForCaller(callerId, clientId);
  if (!resolution.ok) {
    if (resolution.reason === "invalid_client") return "INVALID_CLIENT";
    if (resolution.reason === "ambiguous_client") return "AMBIGUOUS_CLIENT";
    return null;
  }

  const target = resolution.client;
  const requestId = id ?? crypto.randomUUID();
  const message = { id: requestId, ...data, type };
  pendingClientByRequestId.set(requestId, target.clientId);
  SendToClient(target, JSON.stringify(message), requestId);
  return requestId;
}

// ─── Route a response from a Roblox client ────────────────────────────────────
export function handleRobloxResponse(data: RobloxResponse): void {
  if (!data.id) return;
  pendingClientByRequestId.delete(data.id);
  httpResponseResolvers.get(data.id)?.(data);
}
