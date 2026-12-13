import fsSync from "node:fs";
import net from "node:net";
import path from "node:path";
import { BRIDGE_HOST, CONFIG_DIR, REQUIRES_BRIDGE_AUTH, SERVER_VERSION, WS_PORT } from "../config.js";
import { getCacheStats, type CacheStats } from "../core/sqlite-cache.js";
import { loadDecompilerSettings } from "../decompiler/settings.js";
import { getPlatformDiagnostics, type PlatformDiagnostics } from "../platform/index.js";
import { getAutoexecStatus, type AutoexecStatus } from "../shared/autoexec.mjs";
import { REPO_ROOT } from "./harnesses.js";

export interface DoctorCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
}

export interface DoctorReport {
  version: string;
  platform: PlatformDiagnostics;
  nodeVersion: string;
  port: number;
  host: string;
  authEnforced: boolean;
  configDir: string;
  autoexec: AutoexecStatus;
  cache: CacheStats;
  decompilerOrder: string[];
  checks: DoctorCheck[];
}

function checkPortAvailable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen({ host: host === "0.0.0.0" ? "127.0.0.1" : host, port }, () => {
      server.close(() => resolve(true));
    });
  });
}

async function probeBridgeRunning(port: number): Promise<boolean> {
  try {
    const resp = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(1200),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function runDoctor(): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];
  const nodeMajor = Number(process.versions.node.split(".")[0] ?? 0);

  checks.push({
    id: "node",
    label: "Node.js Runtime",
    status: nodeMajor >= 22 ? "pass" : nodeMajor >= 18 ? "warn" : "fail",
    detail:
      nodeMajor >= 22
        ? `v${process.versions.node} (native node:sqlite supported)`
        : `v${process.versions.node} (upgrade to Node 22+ for SQLite persistent cache)`,
  });

  const distEntry = path.join(REPO_ROOT, "dist", "index.js");
  const connectorPath = path.join(REPO_ROOT, "connector.luau");
  const dashboardIndex = path.join(REPO_ROOT, "dist", "http", "assets", "dashboard", "index.html");

  checks.push({
    id: "build",
    label: "Build Artifacts",
    status:
      fsSync.existsSync(distEntry) &&
      fsSync.existsSync(connectorPath) &&
      fsSync.existsSync(dashboardIndex)
        ? "pass"
        : "fail",
    detail: `dist/index.js=${fsSync.existsSync(distEntry)}, connector.luau=${fsSync.existsSync(connectorPath)}, dashboard=${fsSync.existsSync(dashboardIndex)}`,
  });

  const bridgeUp = await probeBridgeRunning(WS_PORT);
  const portFree = bridgeUp ? false : await checkPortAvailable(BRIDGE_HOST, WS_PORT);
  checks.push({
    id: "port",
    label: `Bridge Port (${WS_PORT})`,
    status: bridgeUp || portFree ? "pass" : "warn",
    detail: bridgeUp
      ? `Active MCP bridge responding on 127.0.0.1:${WS_PORT}`
      : portFree
        ? `Port ${WS_PORT} is free and ready on ${BRIDGE_HOST}`
        : `Port ${WS_PORT} is occupied by another process`,
  });

  const platform = await getPlatformDiagnostics();
  checks.push({
    id: "platform",
    label: `OS Platform (${platform.platform}/${platform.arch})`,
    status: platform.windowCaptureSupported
      ? platform.notes.length > 0
        ? "warn"
        : "pass"
      : "warn",
    detail:
      platform.notes[0] ??
      (platform.windowCaptureSupported
        ? "Native window enumeration and screenshot capture ready"
        : "Window capture disabled on this OS"),
  });

  const autoexec = getAutoexecStatus();
  const installedCount = autoexec.detectedTargets.filter((t) => t.installed).length;
  checks.push({
    id: "autoexec",
    label: "Executor Autoexec",
    status: installedCount > 0 ? "pass" : autoexec.detectedTargets.length > 0 ? "warn" : "warn",
    detail:
      autoexec.detectedTargets.length > 0
        ? `${installedCount}/${autoexec.detectedTargets.length} detected executor(s) have loader installed (${autoexec.detectedTargets.map((t) => t.name).join(", ")})`
        : "No executor autoexec folders detected yet (run `npm run getscript -- --autoexec` or add custom folder)",
  });

  const cache = getCacheStats();
  checks.push({
    id: "cache",
    label: "Persistent Cache",
    status: cache.backend === "sqlite" ? "pass" : "warn",
    detail: `${cache.backend} (${cache.scriptCount} scripts, ${cache.embeddingCount} embeddings)`,
  });

  const decompiler = await loadDecompilerSettings();

  return {
    version: SERVER_VERSION,
    platform,
    nodeVersion: process.versions.node,
    port: WS_PORT,
    host: BRIDGE_HOST,
    authEnforced: REQUIRES_BRIDGE_AUTH,
    configDir: CONFIG_DIR,
    autoexec,
    cache,
    decompilerOrder: decompiler.providerOrder,
    checks,
  };
}
