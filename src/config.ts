import os from "node:os";
import path from "node:path";

export const serverStartTime = Date.now();
export const SERVER_VERSION = "3.0.0";

const args = process.argv.slice(2);

function readArg(flag: string): string | null {
  const eqPrefix = `${flag}=`;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === flag) return args[i + 1] ?? null;
    if (arg?.startsWith(eqPrefix)) return arg.slice(eqPrefix.length);
  }
  return null;
}

function parsePort(raw: string | null | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) return parsed;
  return fallback;
}

export const WS_PORT = parsePort(
  readArg("--port") ?? process.env.ROBLOX_MCP_PORT ?? process.env.PORT,
  16384
);

export const LAN_MODE =
  args.includes("--lan") || process.env.ROBLOX_MCP_LAN === "1" || process.env.ROBLOX_MCP_LAN === "true";

const rawHost = readArg("--host") ?? process.env.ROBLOX_MCP_HOST;
export const BRIDGE_HOST: string = rawHost
  ? rawHost.trim()
  : LAN_MODE
    ? "0.0.0.0"
    : "127.0.0.1";

export function isLoopbackBindHost(host: string): boolean {
  const normalized = host.replace(/^\[|\]$/g, "").toLowerCase();
  return normalized === "127.0.0.1" || normalized === "::1" || normalized === "localhost";
}

export const REQUIRES_BRIDGE_AUTH = LAN_MODE || !isLoopbackBindHost(BRIDGE_HOST);

export const CLI_AUTH_TOKEN: string | null =
  readArg("--token") ?? process.env.ROBLOX_MCP_TOKEN ?? null;

export const HTTP_MCP_ENABLED = !args.includes("--no-http-mcp");

export const HTTP_POLL_TIMEOUT = 10000;
export const PROMOTION_JITTER_MAX = 300;
export const TOOL_RESPONSE_TIMEOUT = 15000;

export const BASE_URL: string | null = readArg("--baseurl");

export const SERVER_NAME =
  readArg("--server-name") || process.env.ROBLOX_MCP_SERVER_NAME || "roblox-mcp";

export const CONFIG_DIR = process.env.ROBLOX_MCP_CONFIG_DIR
  ? path.resolve(process.env.ROBLOX_MCP_CONFIG_DIR)
  : path.join(os.homedir(), ".roblox-mcp");

export const CACHE_DIR = path.join(CONFIG_DIR, "cache");

if (BASE_URL) {
  console.error(
    `[Config] --baseurl specified: ${BASE_URL} (will run as secondary relay to this host)`
  );
}
if (REQUIRES_BRIDGE_AUTH) {
  console.error(
    `[Config] Non-loopback host (${BRIDGE_HOST}) active — bridge bearer authentication enforced.`
  );
}
