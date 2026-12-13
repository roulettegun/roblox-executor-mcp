import type { IncomingMessage, ServerResponse } from "http";
import { enumRobloxWindows, isWindowCaptureSupported } from "../../../platform/index.js";

export async function GET(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    if (!isWindowCaptureSupported()) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: `Window enumeration is supported on macOS and Windows. Current platform: ${process.platform}`,
        })
      );
      return;
    }
    const windows = await enumRobloxWindows();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ windows }));
  } catch (err) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({ error: `Window enumeration failed: ${(err as Error).message || err}` })
    );
  }
}
