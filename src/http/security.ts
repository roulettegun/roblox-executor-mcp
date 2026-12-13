import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage } from "node:http";
import { CLI_AUTH_TOKEN, CONFIG_DIR, REQUIRES_BRIDGE_AUTH } from "../config.js";
import { isLoopbackAddress } from "./local-admin.js";

export const BRIDGE_AUTH_HEADER = "x-roblox-mcp-token";
const AUTH_FILE_PATH = path.join(CONFIG_DIR, "auth.json");

let cachedBridgeToken: string | null = null;

export function constantTimeTokenEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function getBridgeAuthToken(): string {
  if (CLI_AUTH_TOKEN) return CLI_AUTH_TOKEN;
  if (cachedBridgeToken) return cachedBridgeToken;

  try {
    const raw = fs.readFileSync(AUTH_FILE_PATH, "utf8");
    const parsed = JSON.parse(raw) as { token?: unknown };
    if (typeof parsed.token === "string" && parsed.token.length >= 16) {
      cachedBridgeToken = parsed.token;
      return cachedBridgeToken;
    }
  } catch {
    // Generate below
  }

  const generated = crypto.randomBytes(32).toString("base64url");
  cachedBridgeToken = generated;
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(
      AUTH_FILE_PATH,
      JSON.stringify({ token: generated, updatedAt: new Date().toISOString() }, null, 2),
      { encoding: "utf8", mode: 0o600 }
    );
  } catch {
    // Keep in-memory token if filesystem is read-only (e.g. test sandbox)
  }
  return generated;
}

export function extractRequestToken(req: IncomingMessage, url?: URL): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string") {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]) return match[1].trim();
  }

  const headerToken = req.headers[BRIDGE_AUTH_HEADER];
  if (typeof headerToken === "string" && headerToken.trim()) {
    return headerToken.trim();
  }

  if (url) {
    const queryToken = url.searchParams.get("token");
    if (queryToken && queryToken.trim()) return queryToken.trim();
  } else if (req.url) {
    try {
      const parsed = new URL(req.url, "http://localhost");
      const queryToken = parsed.searchParams.get("token");
      if (queryToken && queryToken.trim()) return queryToken.trim();
    } catch {
      // ignore
    }
  }

  return null;
}

export function isBridgeAuthRequiredForRequest(req: IncomingMessage): boolean {
  if (REQUIRES_BRIDGE_AUTH) return true;
  // Even if bound to loopback, reject non-loopback sockets unless authenticated.
  return !isLoopbackAddress(req.socket?.remoteAddress);
}

export function isAuthorizedBridgeRequest(
  req: IncomingMessage,
  url?: URL,
  options: { requireAuth?: boolean } = {}
): boolean {
  const requireAuth = options.requireAuth ?? isBridgeAuthRequiredForRequest(req);
  if (!requireAuth) return true;

  const provided = extractRequestToken(req, url);
  if (!provided) return false;
  return constantTimeTokenEqual(getBridgeAuthToken(), provided);
}
