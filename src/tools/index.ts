import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DEFAULT_CALLER_ID } from "../bridge/handlers/shared/registry.js";
import { registerUnifiedToolOnMcp } from "../core/dispatcher.js";
import { listClientsTool } from "./impl/clients/list-clients.js";
import { setActiveClientTool } from "./impl/clients/set-active-client.js";
import { executeFileTool } from "./impl/execution/execute-file.js";
import { executeTool } from "./impl/execution/execute.js";
import { clickButtonTool } from "./impl/gui/click-button.js";
import { typeTextBoxTool } from "./impl/gui/type-text-box.js";
import { debugInspectTool } from "./impl/inspection/debug-inspect.js";
import { getConsoleOutputTool } from "./impl/inspection/get-console-output.js";
import { getDataByCodeTool } from "./impl/inspection/get-data-by-code.js";
import { getDescendantsTreeTool } from "./impl/inspection/get-descendants-tree.js";
import { getGameInfoTool } from "./impl/inspection/get-game-info.js";
import { getInstancePropertiesTool } from "./impl/inspection/get-instance-properties.js";
import { getScriptContentTool } from "./impl/inspection/get-script-content.js";
import { inspectModuleTool } from "./impl/inspection/inspect-module.js";
import { scriptGrepTool } from "./impl/inspection/script-grep.js";
import { searchInstancesTool } from "./impl/inspection/search-instances.js";
import { semanticSearchScriptsTool } from "./impl/inspection/semantic-search-scripts.js";
import { setInstancePropertiesTool } from "./impl/inspection/set-instance-properties.js";
import { remoteSpyTool } from "./impl/remote-spy/remote-spy.js";
import { listRobloxWindowsTool } from "./impl/windows/list-roblox-windows.js";
import { screenshotWindowTool } from "./impl/windows/screenshot-window.js";
import { executorFsTool } from "./impl/workspace/executor-fs.js";
import { registerResourcesAndPrompts } from "./resources.js";

export const ALL_UNIFIED_TOOLS = [
  setActiveClientTool,
  listClientsTool,
  executeTool,
  executeFileTool,
  getScriptContentTool,
  getDataByCodeTool,
  getConsoleOutputTool,
  searchInstancesTool,
  scriptGrepTool,
  semanticSearchScriptsTool,
  getGameInfoTool,
  getDescendantsTreeTool,
  getInstancePropertiesTool,
  setInstancePropertiesTool,
  inspectModuleTool,
  debugInspectTool,
  executorFsTool,
  remoteSpyTool,
  typeTextBoxTool,
  clickButtonTool,
  screenshotWindowTool,
  listRobloxWindowsTool,
];

let initialized = false;

export function ensureUnifiedToolsRegistered(): void {
  if (initialized) return;
  initialized = true;
  // All imported tool definitions call defineUnifiedTool() at module evaluation time.
  void ALL_UNIFIED_TOOLS.length;
}

export function registerAllTools(
  server: McpServer,
  callerId: string = DEFAULT_CALLER_ID
): void {
  ensureUnifiedToolsRegistered();
  for (const tool of ALL_UNIFIED_TOOLS) {
    registerUnifiedToolOnMcp(server, tool as never, callerId);
  }
  registerResourcesAndPrompts(server, callerId);
}
