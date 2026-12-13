import {
  GetResponseOfIdFromClient,
  SendArbitraryDataToClient,
  getInstanceRole,
} from "../bridge/handlers/shared/communication.js";
import {
  DEFAULT_CALLER_ID,
  getActiveClientId,
  resolveTargetClientForCaller,
} from "../bridge/handlers/shared/registry.js";
import { RobloxResponse } from "../bridge/types.js";
import { BASE_URL, CLI_AUTH_TOKEN, WS_PORT } from "../config.js";
import { BRIDGE_AUTH_HEADER } from "../http/security.js";
import { ambiguousClientError, INVALID_CLIENT_ERROR, NO_CLIENT_ERROR } from "./errors.js";

export const DEFAULT_TOOL_OUTPUT_CHAR_LIMIT = 6000;
export const HARD_TOOL_OUTPUT_CHAR_LIMIT = 32000;
export const MAX_ERROR_RESPONSE_CHARS = 500;

export function isSecondaryRelay(): boolean {
  return getInstanceRole() === "secondary";
}

function getPrimaryBaseUrl(): string {
  if (BASE_URL) return BASE_URL.replace(/\/$/, "");
  return `http://127.0.0.1:${WS_PORT}`;
}

export function buildRelayHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (CLI_AUTH_TOKEN) {
    headers.Authorization = `Bearer ${CLI_AUTH_TOKEN}`;
    headers[BRIDGE_AUTH_HEADER] = CLI_AUTH_TOKEN;
  }
  return headers;
}

export async function relayToolToApi(
  type: string,
  params: Record<string, unknown>,
  timeoutMs: number = 60000,
  outputOptions: ToolOutputOptions = {},
  callerId: string = DEFAULT_CALLER_ID
): Promise<ToolTextResponse> {
  const primaryBase = getPrimaryBaseUrl();
  const toolUrl = primaryBase + "/api/tool";
  const explicitClientId = typeof params.clientId === "string" ? params.clientId : undefined;
  const activeClientId = explicitClientId ?? getActiveClientId(callerId);

  try {
    const resp = await fetch(toolUrl, {
      method: "POST",
      headers: buildRelayHeaders(),
      body: JSON.stringify({
        type,
        callerId,
        ...params,
        ...(activeClientId ? { clientId: activeClientId } : {}),
      }),
    });

    const data = (await resp.json()) as Record<string, unknown>;

    if (!resp.ok && !data.error) {
      return toolTextResponse(`Primary returned HTTP ${resp.status}.`, outputOptions, true);
    }

    if (data.error) {
      return toolTextResponse(String(data.error), outputOptions, true);
    }

    if (data.imageBase64) {
      return {
        content: [
          {
            type: "image",
            data: String(data.imageBase64),
            mimeType: typeof data.mimeType === "string" ? data.mimeType : "image/jpeg",
          },
        ],
      };
    }

    if (data.result !== undefined) {
      return toolTextResponse(String(data.result), outputOptions);
    }

    if (data.jobId && data.progressUrl) {
      const progressUrl = primaryBase + (data.progressUrl as string);
      const deadline = Date.now() + timeoutMs;

      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 500));

        const progressResp = await fetch(progressUrl, { headers: buildRelayHeaders() });
        const job = (await progressResp.json()) as Record<string, unknown>;

        if (job.status === "done") {
          return toolTextResponse(String(job.result ?? "Done."), outputOptions);
        }
        if (job.status === "failed") {
          return toolTextResponse(`Failed: ${(job.error as string) ?? "Unknown error"}`, outputOptions, true);
        }
      }

      return toolTextResponse("Timed out waiting for primary to complete.", outputOptions, true);
    }

    return toolTextResponse(JSON.stringify(data), outputOptions);
  } catch (err) {
    return toolTextResponse(`Failed to relay to primary: ${(err as Error).message || err}`, outputOptions, true);
  }
}

export type ToolContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface ToolTextResponse {
  [x: string]: unknown;
  content: ToolContentBlock[];
  isError?: boolean;
}

export interface ToolOutputOptions {
  maxOutputChars?: number;
  defaultMaxOutputChars?: number;
  truncationHint?: string;
}

export function normalizeMaxOutputChars(
  value: unknown,
  fallback: number = DEFAULT_TOOL_OUTPUT_CHAR_LIMIT
): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(HARD_TOOL_OUTPUT_CHAR_LIMIT, Math.max(1000, Math.floor(parsed)));
}

export function formatToolText(text: string, options: ToolOutputOptions = {}): string {
  const maxOutputChars = normalizeMaxOutputChars(
    options.maxOutputChars,
    options.defaultMaxOutputChars ?? DEFAULT_TOOL_OUTPUT_CHAR_LIMIT
  );

  if (text.length <= maxOutputChars) return text;

  const omitted = text.length - maxOutputChars;
  const hint =
    options.truncationHint ??
    "Rerun with narrower filters, line ranges, or a smaller maxOutputChars value.";

  const marker = `\n\n[... ${omitted} characters omitted in the middle. ${hint} ...]\n\n`;
  const budget = maxOutputChars - marker.length;
  if (budget <= 0) {
    return text.slice(0, maxOutputChars);
  }
  const headChars = Math.ceil(budget * 0.7);
  const tailChars = budget - headChars;
  return text.slice(0, headChars) + marker + text.slice(text.length - tailChars);
}

export function toolTextResponse(
  text: string,
  options: ToolOutputOptions = {},
  isError = false
): ToolTextResponse {
  return {
    content: [{ type: "text", text: formatToolText(text, options) }],
    ...(isError ? { isError: true } : {}),
  };
}

export function clientStampPrefix(
  callerId: string = DEFAULT_CALLER_ID,
  explicitClientId?: string
): string {
  try {
    const resolved = resolveTargetClientForCaller(callerId, explicitClientId);
    if (!resolved.ok) return "";
    const target = resolved.client;
    const place = target.placeName || target.placeId || "?";
    return `[client=${target.clientId} place=${place} job=${target.jobId ?? "?"}]\n`;
  } catch {
    return "";
  }
}

export function describeResponse(response: RobloxResponse | undefined): string {
  if (response === undefined) return "no response (timed out).";
  if (response.error !== undefined) {
    return String(response.error).slice(0, MAX_ERROR_RESPONSE_CHARS);
  }
  const serialized = JSON.stringify(response);
  return serialized.length > MAX_ERROR_RESPONSE_CHARS
    ? serialized.slice(0, MAX_ERROR_RESPONSE_CHARS) + " …(truncated)"
    : serialized;
}

export interface SendAndWaitOptions {
  type: string;
  data: Record<string, unknown>;
  clientId?: string;
  callerId?: string;
  timeoutMs?: number;
  maxOutputChars?: number;
  truncationHint?: string;
  failureField?: "output" | "error";
  failureMessage?: (response: RobloxResponse | undefined) => string;
  successMessage?: (response: RobloxResponse) => string;
  stampClient?: boolean;
}

export async function sendAndWait(options: SendAndWaitOptions): Promise<ToolTextResponse> {
  const callerId = options.callerId ?? DEFAULT_CALLER_ID;
  const targetClientId = options.clientId;
  const callId = SendArbitraryDataToClient(
    options.type,
    options.data,
    undefined,
    targetClientId,
    callerId
  );

  if (callId === null) return NO_CLIENT_ERROR;
  if (callId === "INVALID_CLIENT") return INVALID_CLIENT_ERROR;
  if (callId === "AMBIGUOUS_CLIENT") return ambiguousClientError(callerId);

  const response = await GetResponseOfIdFromClient(callId, options.timeoutMs);

  const failureField = options.failureField ?? "output";

  const isFailure =
    response === undefined ||
    (failureField === "error"
      ? response.error !== undefined
      : response.output === undefined);

  if (isFailure) {
    const text =
      options.failureMessage?.(response) ??
      `Failed to ${options.type}. Response: ${JSON.stringify(response)}`;
    return toolTextResponse(
      text,
      {
        maxOutputChars: options.maxOutputChars,
        truncationHint: options.truncationHint,
      },
      true
    );
  }

  const text =
    options.successMessage?.(response) ?? (response.output as string);
  const stamped = options.stampClient ? clientStampPrefix(callerId, targetClientId) + text : text;
  return toolTextResponse(stamped, {
    maxOutputChars: options.maxOutputChars,
    truncationHint: options.truncationHint,
  });
}

export interface FireAndForgetOptions {
  type: string;
  data: Record<string, unknown>;
  clientId?: string;
  callerId?: string;
  successMessage: string;
}

export function sendFireAndForget(options: FireAndForgetOptions): ToolTextResponse {
  const callerId = options.callerId ?? DEFAULT_CALLER_ID;
  const callId = SendArbitraryDataToClient(
    options.type,
    options.data,
    undefined,
    options.clientId,
    callerId
  );

  if (callId === null) return NO_CLIENT_ERROR;
  if (callId === "INVALID_CLIENT") return INVALID_CLIENT_ERROR;
  if (callId === "AMBIGUOUS_CLIENT") return ambiguousClientError(callerId);

  return { content: [{ type: "text", text: options.successMessage }] };
}
