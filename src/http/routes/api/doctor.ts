import type { IncomingMessage, ServerResponse } from "node:http";
import { runDoctor } from "../../../cli/doctor.js";

export async function GET(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  const report = await runDoctor();
  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(report));
}
