export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RobloxWindowInfo {
  pid: number;
  windowId: string;
  hwnd: string;
  title: string;
  ownerName?: string;
  bounds?: WindowBounds;
  minimized?: boolean;
  onScreen?: boolean;
}

export interface ScreenshotOptions {
  pid?: number;
  windowId?: string;
  maxWidth?: number;
  quality?: number;
  format?: "jpeg" | "png";
  restoreIfMinimized?: boolean;
}

export interface ScreenshotResult {
  error?: string;
  needsDisambiguation?: boolean;
  windows?: RobloxWindowInfo[];
  imageBase64?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  platform?: NodeJS.Platform;
  permissionHint?: string;
}

export interface PlatformDiagnostics {
  platform: NodeJS.Platform;
  arch: string;
  windowCaptureSupported: boolean;
  screenRecordingPermission?: "granted" | "denied" | "unknown";
  rosettaInstalled?: boolean;
  notes: string[];
}

export const DEFAULT_SCREENSHOT_MAX_WIDTH = 1280;
export const DEFAULT_SCREENSHOT_JPEG_QUALITY = 75;
