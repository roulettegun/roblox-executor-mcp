import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  DEFAULT_SCREENSHOT_JPEG_QUALITY,
  DEFAULT_SCREENSHOT_MAX_WIDTH,
  type PlatformDiagnostics,
  type RobloxWindowInfo,
  type ScreenshotOptions,
  type ScreenshotResult,
} from "./types.js";

const execFileAsync = promisify(execFile);

const MAC_ROBLOX_OWNER_RE = /^(roblox|robloxplayer|robloxapp)$/i;
const MAC_ROBLOX_BUNDLE_RE = /^com\.roblox\./i;

interface RawMacWindow {
  pid: number;
  windowId: number;
  title: string;
  ownerName: string;
  bundleId: string;
  bounds: { x: number; y: number; width: number; height: number };
  onScreen: boolean;
}

export async function enumRobloxWindowsMac(): Promise<RobloxWindowInfo[]> {
  const jxa = `
ObjC.import("CoreGraphics");
ObjC.import("AppKit");
const apps = ObjC.deepUnwrap($.NSWorkspace.sharedWorkspace.runningApplications) || [];
const bundleByPid = {};
for (const app of apps) {
  try {
    const pid = Number(app.processIdentifier);
    const bid = app.bundleIdentifier ? String(app.bundleIdentifier.UTF8String || app.bundleIdentifier) : "";
    if (pid) bundleByPid[pid] = bid;
  } catch {}
}
const raw = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, 0);
const wins = ObjC.deepUnwrap(ObjC.castRefToObject(raw)) || [];
const out = [];
for (const w of wins) {
  const layer = Number(w.kCGWindowLayer ?? -1);
  if (layer !== 0) continue;
  const pid = Number(w.kCGWindowOwnerPID ?? 0);
  const windowId = Number(w.kCGWindowNumber ?? 0);
  if (!pid || !windowId) continue;
  const ownerName = String(w.kCGWindowOwnerName || "");
  const title = String(w.kCGWindowName || "");
  const b = w.kCGWindowBounds || {};
  const width = Number(b.Width ?? 0);
  const height = Number(b.Height ?? 0);
  if (width < 100 || height < 100) continue;
  out.push({
    pid,
    windowId,
    title,
    ownerName,
    bundleId: bundleByPid[pid] || "",
    bounds: {
      x: Math.round(Number(b.X ?? 0)),
      y: Math.round(Number(b.Y ?? 0)),
      width: Math.round(width),
      height: Math.round(height)
    },
    onScreen: Boolean(w.kCGWindowIsOnscreen)
  });
}
JSON.stringify(out);
`;

  try {
    const { stdout } = await execFileAsync("osascript", ["-l", "JavaScript", "-e", jxa], {
      timeout: 8000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const rawList = JSON.parse(stdout.trim() || "[]") as RawMacWindow[];
    const matches = rawList.filter(
      (w) =>
        MAC_ROBLOX_OWNER_RE.test(w.ownerName.trim()) ||
        MAC_ROBLOX_BUNDLE_RE.test(w.bundleId.trim()) ||
        w.ownerName.toLowerCase().includes("roblox")
    );

    return matches.map((w) => ({
      pid: w.pid,
      windowId: String(w.windowId),
      hwnd: String(w.windowId),
      title: w.title.trim() || w.ownerName || "Roblox",
      ownerName: w.ownerName || "Roblox",
      bounds: w.bounds,
      minimized: !w.onScreen,
      onScreen: w.onScreen,
    }));
  } catch (err) {
    console.error("[Screenshot/macOS] enumRobloxWindowsMac failed:", (err as Error).message);
    return [];
  }
}

async function readSipsDimensions(filePath: string): Promise<{ width?: number; height?: number }> {
  try {
    const { stdout } = await execFileAsync(
      "sips",
      ["-g", "pixelWidth", "-g", "pixelHeight", filePath],
      { timeout: 5000 }
    );
    const widthMatch = stdout.match(/pixelWidth:\s*(\d+)/);
    const heightMatch = stdout.match(/pixelHeight:\s*(\d+)/);
    return {
      width: widthMatch ? Number(widthMatch[1]) : undefined,
      height: heightMatch ? Number(heightMatch[1]) : undefined,
    };
  } catch {
    return {};
  }
}

export async function captureWindowMac(
  target: RobloxWindowInfo,
  options: ScreenshotOptions = {}
): Promise<ScreenshotResult> {
  if (!/^\d+$/.test(target.windowId)) {
    return { error: `Invalid macOS windowId: ${target.windowId}`, platform: "darwin" };
  }

  const maxWidth = Math.max(
    320,
    Math.min(Math.floor(options.maxWidth ?? DEFAULT_SCREENSHOT_MAX_WIDTH), 3840)
  );
  const quality = Math.max(
    30,
    Math.min(Math.floor(options.quality ?? DEFAULT_SCREENSHOT_JPEG_QUALITY), 95)
  );
  const format = options.format === "png" ? "png" : "jpeg";

  const id = crypto.randomUUID();
  const rawPng = path.join(os.tmpdir(), `roblox_mcp_cap_${id}.png`);
  const outFile = path.join(os.tmpdir(), `roblox_mcp_out_${id}.${format === "png" ? "png" : "jpg"}`);

  try {
    await execFileAsync("screencapture", ["-l", target.windowId, "-x", "-o", "-t", "png", rawPng], {
      timeout: 10000,
    });

    const stat = await fs.stat(rawPng).catch(() => null);
    if (!stat || stat.size === 0) {
      return {
        error: "screencapture produced an empty image.",
        platform: "darwin",
        permissionHint:
          "Grant Screen Recording access to your terminal or IDE in System Settings → Privacy & Security → Screen Recording.",
      };
    }

    const dims = await readSipsDimensions(rawPng);
    const sipsArgs: string[] = [];
    if (dims.width && dims.width > maxWidth) {
      sipsArgs.push("--resampleWidth", String(maxWidth));
    }
    if (format === "jpeg") {
      sipsArgs.push("-s", "format", "jpeg", "-s", "formatOptions", String(quality));
    } else {
      sipsArgs.push("-s", "format", "png");
    }
    sipsArgs.push(rawPng, "--out", outFile);

    await execFileAsync("sips", sipsArgs, { timeout: 10000 });
    const bytes = await fs.readFile(outFile);
    const finalDims = await readSipsDimensions(outFile);

    return {
      imageBase64: bytes.toString("base64"),
      mimeType: format === "png" ? "image/png" : "image/jpeg",
      width: finalDims.width ?? dims.width,
      height: finalDims.height ?? dims.height,
      platform: "darwin",
    };
  } catch (err) {
    const message = (err as Error).message || String(err);
    const looksLikePermission =
      message.includes("could not create image") ||
      message.includes("not permitted") ||
      message.includes("Command failed");
    return {
      error: `macOS window capture failed: ${message}`,
      platform: "darwin",
      ...(looksLikePermission
        ? {
            permissionHint:
              "Ensure Screen Recording permission is enabled for this app/terminal in System Settings → Privacy & Security → Screen Recording.",
          }
        : {}),
    };
  } finally {
    await fs.rm(rawPng, { force: true }).catch(() => undefined);
    await fs.rm(outFile, { force: true }).catch(() => undefined);
  }
}

export async function prepareMacExecutable(filePath: string): Promise<void> {
  if (process.platform !== "darwin") return;
  await fs.chmod(filePath, 0o755).catch(() => undefined);
  await execFileAsync("xattr", ["-d", "com.apple.quarantine", filePath], { timeout: 3000 }).catch(
    () => undefined
  );
}

export async function checkRosettaInstalled(): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  if (process.arch !== "arm64") return true;
  try {
    await execFileAsync("/usr/bin/pgrep", ["oahd"], { timeout: 2000 });
    return true;
  } catch {
    try {
      await fs.access("/Library/Apple/usr/libexec/oah/libRosettaRuntime");
      return true;
    } catch {
      return false;
    }
  }
}

export async function getMacDiagnostics(): Promise<PlatformDiagnostics> {
  const rosettaInstalled = await checkRosettaInstalled();
  const windows = await enumRobloxWindowsMac();
  const hasNamedWindow = windows.some((w) => w.title && w.title !== w.ownerName);

  const notes: string[] = [];
  if (process.arch === "arm64" && !rosettaInstalled) {
    notes.push("Rosetta 2 is not detected; native arm64 tools work fine, x64-only binaries require Rosetta.");
  }
  if (windows.length > 0 && !hasNamedWindow) {
    notes.push(
      "Roblox window title is blank — Screen Recording permission may not be granted to this terminal/IDE yet."
    );
  }

  return {
    platform: "darwin",
    arch: process.arch,
    windowCaptureSupported: true,
    screenRecordingPermission:
      windows.length === 0 ? "unknown" : hasNamedWindow ? "granted" : "unknown",
    rosettaInstalled,
    notes,
  };
}
