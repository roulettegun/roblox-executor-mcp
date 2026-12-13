import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getActiveClients, getClientById } from "../bridge/handlers/shared/registry.js";
import { invokeUnifiedTool } from "../core/dispatcher.js";
import { getCacheStats } from "../core/sqlite-cache.js";

export function registerResourcesAndPrompts(server: McpServer, callerId: string): void {
  // Static resource: connected Roblox clients + cache stats
  server.registerResource(
    "roblox-clients",
    "roblox://clients",
    {
      title: "Connected Roblox Clients",
      description: "Live snapshot of connected Roblox game clients, capabilities, and SQLite cache stats.",
      mimeType: "application/json",
    },
    async () => {
      const clients = getActiveClients().map((c) => ({
        clientId: c.clientId,
        username: c.username,
        userId: c.userId,
        placeId: c.placeId,
        jobId: c.jobId,
        placeName: c.placeName,
        transport: c.transport,
        executorName: c.executorName,
        executorVersion: c.executorVersion,
        pingMs: c.pingMs,
        capabilities: c.capabilities,
      }));
      return {
        contents: [
          {
            uri: "roblox://clients",
            mimeType: "application/json",
            text: JSON.stringify({ clients, cache: getCacheStats() }, null, 2),
          },
        ],
      };
    }
  );

  // Resource template: game info for a specific client
  server.registerResource(
    "roblox-client-game",
    new ResourceTemplate("roblox://client/{clientId}/game", {
      list: async () => ({
        resources: getActiveClients().map((c) => ({
          uri: `roblox://client/${c.clientId}/game`,
          name: `${c.username} @ ${c.placeName} (game)`,
          mimeType: "text/plain",
        })),
      }),
    }),
    {
      title: "Roblox Client Game Info",
      description: "Place metadata and executor capabilities for a connected client.",
      mimeType: "text/plain",
    },
    async (uri, { clientId }) => {
      const id = Array.isArray(clientId) ? clientId[0] : clientId;
      const client = id ? getClientById(id) : undefined;
      if (!client) {
        return { contents: [{ uri: uri.href, text: `Client not connected: ${id ?? "?"}` }] };
      }
      const res = await invokeUnifiedTool(
        "get-game-info",
        { clientId: id, includeDescription: false },
        { callerId, source: "mcp" }
      );
      const text = res.mcp.content[0]?.type === "text" ? res.mcp.content[0].text : "";
      return { contents: [{ uri: uri.href, text }] };
    }
  );

  // Resource template: recent console logs for a specific client
  server.registerResource(
    "roblox-client-console",
    new ResourceTemplate("roblox://client/{clientId}/console", {
      list: async () => ({
        resources: getActiveClients().map((c) => ({
          uri: `roblox://client/${c.clientId}/console`,
          name: `${c.username} @ ${c.placeName} (console)`,
          mimeType: "text/plain",
        })),
      }),
    }),
    {
      title: "Roblox Client Console Output",
      description: "Recent developer console logs from a connected Roblox client.",
      mimeType: "text/plain",
    },
    async (uri, { clientId }) => {
      const id = Array.isArray(clientId) ? clientId[0] : clientId;
      const res = await invokeUnifiedTool(
        "get-console-output",
        { clientId: id, limit: 30, logsOrder: "NewestFirst" },
        { callerId, source: "mcp" }
      );
      const text = res.mcp.content[0]?.type === "text" ? res.mcp.content[0].text : "";
      return { contents: [{ uri: uri.href, text }] };
    }
  );

  // Resource template: remote spy summary for a specific client
  server.registerResource(
    "roblox-client-remotes",
    new ResourceTemplate("roblox://client/{clientId}/remotes", {
      list: async () => ({
        resources: getActiveClients().map((c) => ({
          uri: `roblox://client/${c.clientId}/remotes`,
          name: `${c.username} @ ${c.placeName} (remotes)`,
          mimeType: "text/plain",
        })),
      }),
    }),
    {
      title: "Roblox Client Remote Spy Summary",
      description: "Summary of logged incoming/outgoing remotes for a connected Roblox client.",
      mimeType: "text/plain",
    },
    async (uri, { clientId }) => {
      const id = Array.isArray(clientId) ? clientId[0] : clientId;
      const res = await invokeUnifiedTool(
        "remote-spy",
        { clientId: id, operation: "list", summaryOnly: true, limit: 20 },
        { callerId, source: "mcp" }
      );
      const text = res.mcp.content[0]?.type === "text" ? res.mcp.content[0].text : "";
      return { contents: [{ uri: uri.href, text }] };
    }
  );

  // Guided Prompts
  server.registerPrompt(
    "inspect-remote-flow",
    {
      title: "Inspect Remote Event/Function Flow",
      description: "Guided workflow to identify, inspect, and safely test Roblox remote calls.",
      argsSchema: {
        remoteFilter: z.string().describe("Optional substring of the remote name to investigate.").optional(),
        clientId: z.string().describe("Optional target clientId.").optional(),
      },
    },
    ({ remoteFilter, clientId }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Investigate Roblox remote traffic${remoteFilter ? ` matching "${remoteFilter}"` : ""}${clientId ? ` on client ${clientId}` : ""}.`,
              "1. Call `list-clients` to confirm target client.",
              "2. Call `remote-spy` with `operation=\"list\"`, `summaryOnly=true`, `limit=10`" +
                (remoteFilter ? `, \`nameFilter="${remoteFilter}"\`` : "") +
                ".",
              "3. For relevant remotes, re-call `remote-spy` with `summaryOnly=false` and `maxCallsPerRemote=3` to inspect arguments, calling scripts, and replay snippets.",
              "4. Use `get-script-content` or `script-grep` to inspect the calling LocalScript/ModuleScript.",
            ].join("\n"),
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "debug-ui-element",
    {
      title: "Debug Roblox GUI Element",
      description: "Guided workflow to locate, inspect, screenshot, and interact with a Roblox GUI element.",
      argsSchema: {
        query: z.string().describe("Button/TextBox name or selector hint."),
        clientId: z.string().describe("Optional target clientId.").optional(),
      },
    },
    ({ query, clientId }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Locate and inspect the UI element "${query}"${clientId ? ` on client ${clientId}` : ""}.`,
              "1. Use `search-instances` under `game.Players.LocalPlayer.PlayerGui` (e.g. `GuiButton, TextBox`).",
              "2. Use `get-instance-properties` on the matching path to verify `Visible`, `Active`, `Text`, and `AbsolutePosition`.",
              "3. Use `screenshot-window` to visually verify the current UI state before clicking or typing.",
            ].join("\n"),
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "trace-game-feature",
    {
      title: "Trace Game Feature End-to-End",
      description: "Guided workflow to locate and understand a feature across scripts, modules, and remotes.",
      argsSchema: {
        feature: z.string().describe("Natural-language description or identifier of the feature."),
      },
    },
    ({ feature }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Trace how "${feature}" works in the connected Roblox client:`,
              "1. Check `get-game-info` to verify executor capabilities.",
              "2. Search scripts via `script-grep` (for exact identifiers) or `semantic-search-scripts` (for behavior).",
              "3. Read key ranges with `get-script-content` (`startLine`/`endLine`) and inspect exported APIs with `inspect-module`.",
              "4. Correlate client->server traffic with `remote-spy`.",
            ].join("\n"),
          },
        },
      ],
    })
  );
}
