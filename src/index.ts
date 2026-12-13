#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { boot } from "./bridge/boot.js";
import { BRIDGE_HOST, SERVER_NAME, SERVER_VERSION, WS_PORT } from "./config.js";
import { registerLocalDecompilerLifetime } from "./decompiler/local-process-lifetime.js";
import { installServerLogCapture } from "./http/server-logs.js";
import { registerAllTools } from "./tools/index.js";

// Install log capture early so all console.error calls are buffered.
installServerLogCapture();
registerLocalDecompilerLifetime();

const server = new McpServer(
  {
    name: SERVER_NAME,
    version: SERVER_VERSION,
    description: `Roblox Executor MCP v3 (macOS & Windows). Dashboard: http://${BRIDGE_HOST === "0.0.0.0" ? "localhost" : BRIDGE_HOST}:${WS_PORT}/`,
  },
  {
    instructions: [
      "Roblox executor MCP server v3 (macOS + Windows). Workflow:",
      "1. Call list-clients or pass clientId directly when multiple Roblox clients are connected.",
      "2. Explore structure cheaply first: get-descendants-tree (summaryOnly=true), search-instances, or get-instance-properties.",
      "3. Find scripts with script-grep or semantic-search-scripts, read ranges with get-script-content, and inspect ModuleScripts with inspect-module.",
      "4. Use execute/execute-file with waitForCompletion=true when you want compile errors and console output in one round-trip.",
      "5. Use screenshot-window / list-roblox-windows (supported on both macOS and Windows) to visually verify game/UI state.",
      "6. Use remote-spy with operation=list and summaryOnly=true first before inspecting payloads or setting block/ignore rules.",
    ].join("\n"),
  }
);

registerAllTools(server, "stdio");

const transport = new StdioServerTransport();
server.connect(transport);
console.error(`MCP Server v${SERVER_VERSION} started and connected via stdio.`);

void boot();
