import type { IncomingMessage, ServerResponse } from "http";
import { isWindowCaptureSupported, performScreenshot } from "../../../platform/index.js";
import { readJsonBody } from "../../body.js";

export async function POST(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!isWindowCaptureSupported()) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: `Screenshots are supported on macOS and Windows. Current platform: ${process.platform}`,
      })
    );
    return;
  }

  const body = await readJsonBody<{
    pid?: number;
    windowId?: string;
    maxWidth?: number;
    quality?: number;
    format?: "jpeg" | "png";
    restoreIfMinimized?: boolean;
  }>(req);

  const result = await performScreenshot({
    pid: body?.pid,
    windowId: body?.windowId,
    maxWidth: body?.maxWidth,
    quality: body?.quality,
    format: body?.format,
    restoreIfMinimized: body?.restoreIfMinimized,
  });

  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(result));
}
