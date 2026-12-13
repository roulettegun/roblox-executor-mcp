import { formatActiveClientListForTool } from "../bridge/handlers/shared/registry.js";
import type { ToolTextResponse } from "./factory.js";

export const NO_CLIENT_ERROR: ToolTextResponse = {
  content: [
    {
      type: "text",
      text: "No Roblox client connected to the MCP server. Please notify the user that they have to run the connector.luau script in order to connect the MCP server to their game.",
    },
  ],
  isError: true,
};

export const INVALID_CLIENT_ERROR: ToolTextResponse = {
  content: [
    {
      type: "text",
      text: "Invalid or disconnected client ID provided. Use list-clients to see connected clients.",
    },
  ],
  isError: true,
};

export function ambiguousClientError(callerId?: string): ToolTextResponse {
  const list = formatActiveClientListForTool(callerId);
  return {
    content: [
      {
        type: "text",
        text:
          "Multiple Roblox clients are connected and no active client is selected for this session. " +
          "Pass `clientId` directly or call `set-active-client` first.\n\n" +
          list,
      },
    ],
    isError: true,
  };
}
