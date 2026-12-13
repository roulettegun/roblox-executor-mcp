import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, "..");

// Point config/cache to an isolated temp directory before importing cache modules.
const testConfigDir = await fs.mkdtemp(path.join(os.tmpdir(), "roblox-mcp-v3-test-"));
process.env.ROBLOX_MCP_CONFIG_DIR = testConfigDir;

const {
  clearActiveClientId,
  getActiveClientId,
  registerClient,
  resetRegistry,
  resolveTargetClientForCaller,
  setActiveClientId,
} = await import("../dist/bridge/handlers/shared/registry.js");
const {
  GetResponseOfIdFromClient,
  SendArbitraryDataToClient,
  SendToClient,
  resetPrimaryState,
} = await import("../dist/bridge/handlers/shared/communication.js");
const {
  clearScriptSourceIndex,
  getCachedScriptSourcesByScriptHash,
  upsertScriptSources,
} = await import("../dist/bridge/handlers/shared/script-source-store.js");
const {
  getCacheStats,
  resetCacheConnectionForTests,
} = await import("../dist/core/sqlite-cache.js");
const {
  readPersistedEmbedding,
  writePersistedEmbeddings,
} = await import("../dist/semantic/embedding-cache.js");
const { invokeUnifiedTool } = await import("../dist/core/dispatcher.js");
const { ensureUnifiedToolsRegistered } = await import("../dist/tools/index.js");
const { PayloadTooLargeError, readBody } = await import("../dist/http/body.js");
const { dispatchHttp, loadRoutes } = await import("../dist/http/router.js");
const { getBridgeAuthToken, isAuthorizedBridgeRequest } = await import("../dist/http/security.js");
const { enumRobloxWindows, isWindowCaptureSupported, performScreenshot } = await import(
  "../dist/platform/index.js"
);
const { addCustomAutoexecFolder, getAutoexecStatus } = await import("../dist/shared/autoexec.mjs");

test.after(async () => {
  resetCacheConnectionForTests();
  await fs.rm(testConfigDir, { recursive: true, force: true }).catch(() => undefined);
});

test("multi-client isolation prevents caller bleed and never broadcasts on ambiguity", async (t) => {
  resetRegistry();
  resetPrimaryState();
  ensureUnifiedToolsRegistered();
  t.after(() => {
    resetRegistry();
    resetPrimaryState();
  });

  const sentA = [];
  const sentB = [];
  const wsA = { readyState: 1, close() {}, send: (m) => sentA.push(JSON.parse(m)) };
  const wsB = { readyState: 1, close() {}, send: (m) => sentB.push(JSON.parse(m)) };

  const idA = registerClient({
    username: "Alice",
    userId: 101,
    placeId: 5001,
    jobId: "job-a",
    placeName: "Place A",
    transport: "ws",
    ws: wsA,
  });
  const idB = registerClient({
    username: "Bob",
    userId: 102,
    placeId: 5002,
    jobId: "job-b",
    placeName: "Place B",
    transport: "ws",
    ws: wsB,
  });

  // Selecting client for caller1 does not affect caller2
  setActiveClientId(idA, { callerId: "caller-1" });
  assert.equal(getActiveClientId("caller-1"), idA);
  assert.equal(getActiveClientId("caller-2"), undefined);

  // caller-2 omitting clientId must fail with ambiguous_client (never broadcast to both!)
  const resAmbiguous = await invokeUnifiedTool(
    "execute",
    { code: "print('hi')" },
    { callerId: "caller-2", source: "mcp" }
  );
  assert.equal(resAmbiguous.mcp.isError, true);
  assert.match(resAmbiguous.mcp.content[0].text, /Multiple Roblox clients are connected/);
  assert.equal(sentA.length, 0);
  assert.equal(sentB.length, 0);

  // caller-2 passing explicit clientId targets only clientB
  const resExplicit = await invokeUnifiedTool(
    "execute",
    { code: "print('only B')", clientId: idB },
    { callerId: "caller-2", source: "mcp" }
  );
  assert.equal(resExplicit.mcp.isError, undefined);
  assert.equal(sentA.length, 0);
  assert.equal(sentB.length, 1);
  assert.equal(sentB[0].source, "print('only B')");

  // caller-1 uses its own bound clientA
  const resCaller1 = await invokeUnifiedTool(
    "execute",
    { code: "print('only A')" },
    { callerId: "caller-1", source: "mcp" }
  );
  assert.equal(resCaller1.mcp.isError, undefined);
  assert.equal(sentA.length, 1);
  assert.equal(sentA[0].source, "print('only A')");

  clearActiveClientId("caller-1");
  assert.equal(resolveTargetClientForCaller("caller-1").ok, false);
});

test("HTTP command queue overflow rejects evicted waiter immediately instead of timing out", async (t) => {
  resetRegistry();
  resetPrimaryState();
  t.after(() => {
    resetRegistry();
    resetPrimaryState();
  });

  const httpClientId = registerClient({
    username: "PollUser",
    userId: 1,
    placeId: 1,
    jobId: "j1",
    placeName: "PollPlace",
    transport: "http",
  });

  const target = resolveTargetClientForCaller("default", httpClientId);
  assert.equal(target.ok, true);

  // Queue request #1 and attach waiter
  const id1 = SendArbitraryDataToClient("get-data-by-code", { source: "return 1" }, "req-1", httpClientId);
  assert.equal(id1, "req-1");
  const firstWaiter = GetResponseOfIdFromClient("req-1", 10_000);

  // Push 100 more commands to evict req-1
  for (let i = 0; i < 100; i += 1) {
    SendToClient(target.client, JSON.stringify({ id: `overflow-${i}`, type: "ping" }), `overflow-${i}`);
  }

  const evictedResult = await firstWaiter;
  assert.match(evictedResult.error ?? "", /overflowed/i);
});

test("HTTP body size guard (413), 404 unknown routes, and bearer auth enforcement", async () => {
  await loadRoutes();

  // Body limit enforcement
  const oversized = Readable.from([Buffer.alloc(2048, 65)]);
  await assert.rejects(() => readBody(oversized, 1024), PayloadTooLargeError);

  // Unknown route must return 404 (never 200 OK)
  let status = 0;
  let bodyText = "";
  await dispatchHttp(
    {
      url: "/nonexistent-route-v3",
      method: "GET",
      socket: { remoteAddress: "127.0.0.1" },
      headers: { host: "127.0.0.1:16384" },
    },
    {
      headersSent: false,
      writeHead(code) {
        status = code;
      },
      end(chunk) {
        bodyText = String(chunk || "");
      },
    }
  );
  assert.equal(status, 404);
  assert.match(bodyText, /Not found/i);

  // Bridge auth check for non-loopback requests
  const token = getBridgeAuthToken();
  assert.equal(
    isAuthorizedBridgeRequest({ socket: { remoteAddress: "192.168.1.50" }, headers: {} }),
    false
  );
  assert.equal(
    isAuthorizedBridgeRequest({
      socket: { remoteAddress: "192.168.1.50" },
      headers: { authorization: `Bearer ${token}` },
    }),
    true
  );
  assert.equal(
    isAuthorizedBridgeRequest({
      socket: { remoteAddress: "192.168.1.50" },
      headers: { authorization: "Bearer wrong-token" },
    }),
    false
  );
});

test("SQLite cache persists decompiled scripts and semantic embeddings across reconnects", async () => {
  resetCacheConnectionForTests();

  upsertScriptSources(
    { clientId: "client-session-1", placeId: 777888, jobId: "job-1" },
    {
      scripts: [
        {
          debugId: "dbg-100",
          path: "ReplicatedStorage.Modules.Combat",
          source: "local M = {}\nreturn M",
          scriptHash: "hash-combat-v1",
        },
      ],
    }
  );

  // Simulate disconnect & fresh client reconnect to same PlaceId
  clearScriptSourceIndex("client-session-1");
  const hits = getCachedScriptSourcesByScriptHash(
    { clientId: "client-session-2", placeId: 777888, jobId: "job-2" },
    ["hash-combat-v1"]
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].source, "local M = {}\nreturn M");

  await writePersistedEmbeddings([{ key: "vec-test-1", embedding: [0.1, 0.2, 0.3] }]);
  const vec = await readPersistedEmbedding("vec-test-1");
  assert.deepEqual(vec, [0.1, 0.2, 0.3]);

  const stats = getCacheStats();
  assert.equal(stats.backend, "sqlite");
  assert.ok(stats.scriptCount >= 1);
  assert.ok(stats.embeddingCount >= 1);
});

test("cross-platform window adapter, autoexec custom path, and bundled connector.luau checks", async () => {
  if (process.platform === "darwin" || process.platform === "win32") {
    assert.equal(isWindowCaptureSupported(), true);
    const windows = await enumRobloxWindows();
    assert.ok(Array.isArray(windows));
    const badWin = await performScreenshot({ windowId: "not-a-number" });
    assert.ok(badWin.error);
  }

  // Custom autoexec folder registration
  const customDir = path.join(testConfigDir, "CustomExecutor", "autoexec");
  await fs.mkdir(customDir, { recursive: true });
  await addCustomAutoexecFolder("CustomExec", customDir);
  const status = getAutoexecStatus();
  assert.ok(status.detectedTargets.some((t) => t.name === "CustomExec" && t.folder === customDir));

  // Connector V3 self-containment verification
  const connectorText = await fs.readFile(path.join(repoRoot, "connector.luau"), "utf8");
  assert.doesNotMatch(connectorText, /raw\.githubusercontent\.com/);
  assert.doesNotMatch(connectorText, /loadstring\("return "/);
  assert.match(connectorText, /PathResolver\.Resolve/);
  assert.match(connectorText, /PathResolver\.QueryDescendants/);
  assert.match(connectorText, /executor-fs/);
  assert.match(connectorText, /inspect-module/);
  assert.match(connectorText, /debug-inspect/);
  assert.match(connectorText, /get-instance-properties/);
});

test("CLI --doctor --json returns structured cross-platform diagnostics", async () => {
  const { stdout } = await execFileAsync(
    process.execPath,
    [path.join(repoRoot, "dist", "cli", "index.js"), "--doctor", "--json"],
    { cwd: repoRoot }
  );
  const report = JSON.parse(stdout);
  assert.equal(report.version, "3.0.0");
  assert.ok(Array.isArray(report.checks));
  assert.ok(report.checks.some((c) => c.id === "node" && c.status === "pass"));
  assert.ok(report.checks.some((c) => c.id === "build" && c.status === "pass"));
});

test("Dashboard offline assets, /api/doctor, /api/autoexec, and /mcp Streamable HTTP respond cleanly", async () => {
  await loadRoutes();

  async function mockDispatch(urlPath, method = "GET", headers = {}, body = null) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.url = urlPath;
    req.method = method;
    req.socket = { remoteAddress: "127.0.0.1" };
    req.headers = { host: "127.0.0.1:16384", ...headers };

    let statusCode = 0;
    const resHeaders = {};
    const chunks = [];
    const res = {
      headersSent: false,
      writeHead(code, hdrs = {}) {
        statusCode = code;
        Object.assign(resHeaders, hdrs);
        this.headersSent = true;
      },
      setHeader(k, v) {
        resHeaders[k.toLowerCase()] = v;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      },
    };
    await dispatchHttp(req, res);
    return { statusCode, headers: resHeaders, text: Buffer.concat(chunks).toString("utf8") };
  }

  const indexRes = await mockDispatch("/");
  assert.equal(indexRes.statusCode, 200);
  assert.match(indexRes.text, /Roblox Executor MCP/);
  assert.doesNotMatch(indexRes.text, /fonts\.googleapis\.com|cdnjs\.cloudflare\.com/);

  const hlRes = await mockDispatch("/luau-highlight.js");
  assert.equal(hlRes.statusCode, 200);
  assert.match(hlRes.text, /LuauHighlight/);

  const docRes = await mockDispatch("/api/doctor");
  assert.equal(docRes.statusCode, 200);
  const docJson = JSON.parse(docRes.text);
  assert.equal(docJson.version, "3.0.0");

  // Unauthenticated or missing session id on GET /mcp returns 400 cleanly
  const mcpGetRes = await mockDispatch("/mcp", "GET");
  assert.equal(mcpGetRes.statusCode, 400);
});
