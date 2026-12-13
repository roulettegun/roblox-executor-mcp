import {
  captureWindowMac,
  enumRobloxWindowsMac,
  getMacDiagnostics,
  prepareMacExecutable,
} from "./macos.js";
import type {
  PlatformDiagnostics,
  RobloxWindowInfo,
  ScreenshotOptions,
  ScreenshotResult,
} from "./types.js";
import {
  captureWindowWindows,
  enumRobloxWindowsWindows,
  getWindowsDiagnostics,
} from "./windows.js";

export * from "./types.js";
export { copyToClipboard } from "./clipboard.js";
export { prepareMacExecutable };

export function isWindowCaptureSupported(): boolean {
  return process.platform === "darwin" || process.platform === "win32";
}

export async function enumRobloxWindows(): Promise<RobloxWindowInfo[]> {
  if (process.platform === "darwin") return enumRobloxWindowsMac();
  if (process.platform === "win32") return enumRobloxWindowsWindows();
  return [];
}

export async function performScreenshot(
  options: ScreenshotOptions | number = {},
  legacyMaxWidth?: number
): Promise<ScreenshotResult> {
  const opts: ScreenshotOptions =
    typeof options === "number" ? { pid: options, maxWidth: legacyMaxWidth } : options;

  if (!isWindowCaptureSupported()) {
    return {
      error: `Window capture is supported on macOS and Windows. Current platform: ${process.platform}`,
      platform: process.platform,
    };
  }

  const windows = await enumRobloxWindows();
  if (windows.length === 0) {
    return {
      error: "No visible Roblox windows found. Make sure Roblox is running.",
      platform: process.platform,
    };
  }

  let targets = windows;
  if (opts.windowId !== undefined) {
    targets = windows.filter((w) => w.windowId === String(opts.windowId));
    if (targets.length === 0) {
      return {
        error: `No Roblox window found for windowId ${opts.windowId}.`,
        windows,
        platform: process.platform,
      };
    }
  } else if (opts.pid !== undefined) {
    targets = windows.filter((w) => w.pid === opts.pid);
    if (targets.length === 0) {
      return {
        error: `No visible Roblox window found for PID ${opts.pid}.`,
        windows,
        platform: process.platform,
      };
    }
  }

  if (targets.length > 1) {
    return {
      needsDisambiguation: true,
      windows: targets,
      platform: process.platform,
    };
  }

  const chosen = targets[0]!;
  if (process.platform === "darwin") {
    return captureWindowMac(chosen, opts);
  }
  return captureWindowWindows(chosen, opts);
}

export async function getPlatformDiagnostics(): Promise<PlatformDiagnostics> {
  if (process.platform === "darwin") return getMacDiagnostics();
  if (process.platform === "win32") return getWindowsDiagnostics();
  return {
    platform: process.platform,
    arch: process.arch,
    windowCaptureSupported: false,
    notes: [`Platform ${process.platform} does not support native window screenshots.`],
  };
}
