import type { WebSocket } from "ws";

export type InstanceRole = "primary" | "secondary";

export interface PendingHttpCommand {
  requestId?: string;
  payload: string;
}

export interface RobloxClient {
  clientId: string;
  sessionId?: string;
  username: string;
  userId: number;
  placeId: number;
  jobId: string;
  placeName: string;
  transport: "ws" | "http";
  ws?: WebSocket;
  lastHttpPoll: number;
  lastHeartbeat: number;
  connectedAt: number;
  pingMs?: number;
  executorName?: string;
  executorVersion?: string;
  osPlatform?: string;
  pid?: number;
  capabilities?: Record<string, boolean>;
  pendingHttpCommands: PendingHttpCommand[];
  pendingPollResolve: ((commands: string[]) => void) | null;
}

export interface RobloxResponse {
  id: string;
  output?: string;
  error?: string;
  [key: string]: unknown;
}

export type ResponseResolver = (data: RobloxResponse) => void;

export const NO_CLIENT_SENTINEL = null;
export const INVALID_CLIENT_SENTINEL = "INVALID_CLIENT";
export const AMBIGUOUS_CLIENT_SENTINEL = "AMBIGUOUS_CLIENT";
export type DispatchResult = string | null | "INVALID_CLIENT" | "AMBIGUOUS_CLIENT";
