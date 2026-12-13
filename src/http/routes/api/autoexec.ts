import type { IncomingMessage, ServerResponse } from "node:http";
import { DEFAULT_BRIDGE_URL, buildLoaderSnippet } from "../../../shared/connector-snippet.mjs";
import {
  addCustomAutoexecFolder,
  getAutoexecStatus,
  removeLoaderFromAutoexec,
  writeLoaderToAutoexec,
} from "../../../shared/autoexec.mjs";
import { readJsonBody } from "../../body.js";
import { getBridgeAuthToken } from "../../security.js";
import { REQUIRES_BRIDGE_AUTH } from "../../../config.js";

export async function GET(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(getAutoexecStatus()));
}

export async function POST(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJsonBody<{
    action?: "install" | "remove" | "add-custom";
    bridgeUrl?: string;
    name?: string;
    folder?: string;
  }>(req);

  if (body.action === "add-custom") {
    const list = await addCustomAutoexecFolder(body.name ?? "Custom Executor", body.folder ?? "");
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, custom: list, status: getAutoexecStatus() }));
    return;
  }

  if (body.action === "remove") {
    const result = await removeLoaderFromAutoexec();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ...result, status: getAutoexecStatus() }));
    return;
  }

  const token = REQUIRES_BRIDGE_AUTH ? getBridgeAuthToken() : "";
  const snippet = buildLoaderSnippet(body.bridgeUrl ?? DEFAULT_BRIDGE_URL, token);
  const result = await writeLoaderToAutoexec(snippet);
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ...result, status: getAutoexecStatus() }));
}
