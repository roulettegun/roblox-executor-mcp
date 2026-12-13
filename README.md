<p align="center">
  <img src="docs/banner-v3.svg" alt="Roblox Executor MCP" width="900"/>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/macOS-Apple_Silicon_%26_Intel-1c1917?style=flat-square&labelColor=141211&logo=apple&logoColor=f5f2ee" alt="macOS"/>
  <img src="https://img.shields.io/badge/Windows-x64_%26_ARM64-1c1917?style=flat-square&labelColor=141211&logo=windows&logoColor=f5f2ee" alt="Windows"/>
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A5_22-1c1917?style=flat-square&labelColor=141211&logo=node.js&logoColor=f5f2ee" alt="Node.js >= 22"/>
  <img src="https://img.shields.io/badge/Version-3.0.0-3b82f6?style=flat-square&labelColor=141211" alt="Version 3.0.0"/>
  <img src="https://img.shields.io/badge/License-MIT-1c1917?style=flat-square&labelColor=141211" alt="MIT License"/>
</p>

# Roblox Executor MCP

An MCP server and localhost workbench that connects AI agents and developers to live Roblox game clients on **macOS** and **Windows**.

---

## Architecture & Security

<p>
  <img src="https://img.shields.io/badge/Bind-127.0.0.1_Loopback-1c1917?style=flat-square&labelColor=141211" alt="Loopback Default"/>
  <img src="https://img.shields.io/badge/Cache-SQLite_WAL-1c1917?style=flat-square&labelColor=141211&logo=sqlite&logoColor=f5f2ee" alt="SQLite WAL"/>
  <img src="https://img.shields.io/badge/Connector-Self--Contained_Luau-1c1917?style=flat-square&labelColor=141211" alt="Self-Contained Luau"/>
</p>

- **Single Tool Pipeline:** MCP (`stdio` and `/mcp` Streamable HTTP), HTTP relay, and the localhost Web UI all call one shared dispatcher (`src/core/dispatcher.ts`).
- **Session-Scoped Client Targeting:** Active clients are tracked per caller session. Tools accept an optional `clientId` and refuse to broadcast when multiple clients are connected without a target.
- **Loopback & LAN Hardening:** Binds to `127.0.0.1:16384` by default. Passing `--lan` or binding non-loopback enforces a bearer token (`crypto.timingSafeEqual`) across HTTP and WebSocket routes, with per-route payload caps and `404` responses on unknown paths.
- **Self-Contained Connector:** `connector.luau` bundles its own Luau value serializer, safe `PathResolver.Resolve` parser, `QueryDescendants` fallback, and WebSocket `ping`/`pong` heartbeats—with no external GitHub fetches at runtime.
- **Persistent Disk Cache:** Decompiled script sources (`placeId + scriptHash`) and semantic embeddings persist in `~/.roblox-mcp/cache/roblox-mcp-cache.sqlite` (WAL mode).

---

## Cross-Platform Support

<p>
  <img src="https://img.shields.io/badge/Window_Capture-CoreGraphics_%2B_Win32-1c1917?style=flat-square&labelColor=141211" alt="Window Capture"/>
  <img src="https://img.shields.io/badge/Toolchain-Pure_Node.js-1c1917?style=flat-square&labelColor=141211" alt="Pure Node.js"/>
</p>

| Capability | macOS (`darwin`) | Windows (`win32`) |
| --- | --- | --- |
| **Window Enumeration & Screenshots** | Async CoreGraphics (`osascript` JXA) + `screencapture` / `sips` | Async `EnumWindows` + `PrintWindow` / `CopyFromScreen` |
| **Autoexec Detection** | MacSploit, Opiumware, Hydrogen + custom folders | Wave, Synapse Z, Volt, Potassium, Seliware, Xeno, Solara, Swift, Velocity, Zenith, AWP, Bunni, Nihon, Madium, Real + custom folders |
| **Local Decompilers** | `arm64`/`x64` binary download, `chmod 0755`, `com.apple.quarantine` cleanup | `x64` binary download + PID-tracked tree cleanup |
| **Build & CLI** | Node.js `>= 22` only (no Bun or `darklua` required) | Node.js `>= 22` only (no Bun or `darklua` required) |

---

## Quick Start

### Option A: One-line install (`curl` / PowerShell)

**macOS / Linux (`curl`):**

```bash
curl -fsSL https://raw.githubusercontent.com/roulettegun/roblox-executor-mcp/main/install.sh | bash
```

Optional flags (`--autoexec`, `--harnesses`, `--start`):

```bash
curl -fsSL https://raw.githubusercontent.com/roulettegun/roblox-executor-mcp/main/install.sh | bash -s -- --autoexec --harnesses cursor,antigravity
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/roulettegun/roblox-executor-mcp/main/install.ps1 | iex
```

**Prebuilt Release Archives:** Download `roblox-executor-mcp-v3.0.0.tar.gz`, `roblox-executor-mcp-v3.0.0.zip`, or `connector.luau` directly from [Releases](https://github.com/roulettegun/roblox-executor-mcp/releases).

### Option B: Manual clone & build

```bash
git clone https://github.com/roulettegun/roblox-executor-mcp.git
cd roblox-executor-mcp
npm install
npm run build:all
```

### 2. Configure AI clients & autoexec

```bash
npm run install:harnesses
```

Other CLI utilities:

```bash
npm run doctor                  # Check Node, build, port, OS permissions, autoexec, and cache
npm run getscript -- --autoexec # Print loader, copy to clipboard, and install into autoexec
```

### 3. Start the server & Web UI

```bash
npm start
```

Open the offline-first localhost Web UI at:

```text
http://127.0.0.1:16384/
```

---

## MCP Tools, Resources & Prompts

<p>
  <img src="https://img.shields.io/badge/Tools-22-3b82f6?style=flat-square&labelColor=141211" alt="22 Tools"/>
  <img src="https://img.shields.io/badge/Resources-4_Live_URIs-1c1917?style=flat-square&labelColor=141211" alt="MCP Resources"/>
  <img src="https://img.shields.io/badge/Prompts-3_Workflows-1c1917?style=flat-square&labelColor=141211" alt="MCP Prompts"/>
</p>

| Category | Tools |
| --- | --- |
| **Clients** | `list-clients`, `set-active-client` |
| **Execution** | `execute` *(supports `waitForCompletion` & console capture)*, `execute-file`, `get-data-by-code` |
| **Inspection** | `get-game-info`, `get-console-output`, `search-instances`, `get-descendants-tree`, `get-instance-properties`, `set-instance-properties`, `inspect-module`, `debug-inspect` |
| **Scripts** | `get-script-content`, `script-grep`, `semantic-search-scripts` |
| **Remote Spy** | `remote-spy` *(log, block, ignore, replay)* |
| **GUI & Windows** | `click-button`, `type-text-box`, `list-roblox-windows`, `screenshot-window` |
| **Workspace** | `executor-fs` *(capability-gated `list`/`read`/`write`/`exists`/`mkdir`/`delete`)* |

- **Resources:** `roblox://clients`, `roblox://client/{clientId}/game`, `roblox://client/{clientId}/console`, `roblox://client/{clientId}/remotes`
- **Prompts:** `inspect-remote-flow`, `debug-ui-element`, `trace-game-feature`

---

## Localhost Web UI

<p>
  <img src="https://img.shields.io/badge/Assets-Offline-1c1917?style=flat-square&labelColor=141211" alt="Offline Web UI"/>
  <img src="https://img.shields.io/badge/Streams-WebSocket-1c1917?style=flat-square&labelColor=141211" alt="WebSocket Events"/>
</p>

- **Workbench:** Luau editor with `waitForCompletion` execution, inline stdout/error output, thread identity selector, and local snippet history.
- **Live Streams:** Real-time WebSocket feed for Roblox console logs, RemoteSpy events, and server logs with filtering and pause/resume.
- **Scripts:** Cached script browser, instant grep, and offline Luau syntax highlighting.
- **Clients & Windows:** Connected client switcher, capability badges, and live macOS/Windows screenshot modal.
- **System & Health:** Live `--doctor` diagnostics, autoexec manager, and custom executor folder registration.

---

## Verification

```bash
npx tsc --noEmit
npm test
```

## Security

> **This server executes arbitrary Luau in connected Roblox clients.** Use only with AI clients you trust. Keep port `16384` on loopback (`127.0.0.1`), or pass `--lan` to enforce bearer token authentication.

## License

[MIT](LICENSE)
