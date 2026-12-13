#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${ROBLOX_MCP_REPO:-https://github.com/roulettegun/roblox-executor-mcp.git}"
INSTALL_DIR="${ROBLOX_MCP_DIR:-$HOME/.local/share/roblox-executor-mcp}"

need_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Error: '$1' is required but not installed." >&2
    exit 1
  fi
}

need_cmd git
need_cmd node
need_cmd npm

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "Error: Node.js >= 18 is required (found v$(node -v)). Node.js 22+ is recommended." >&2
  exit 1
fi
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Warning: Node.js v$(node -v) detected. Upgrade to Node.js 22+ for SQLite persistent caching." >&2
fi

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "[roblox-mcp] Updating existing install in $INSTALL_DIR..."
  git -C "$INSTALL_DIR" pull --ff-only
else
  echo "[roblox-mcp] Cloning into $INSTALL_DIR..."
  mkdir -p "$(dirname "$INSTALL_DIR")"
  git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
fi

cd "$INSTALL_DIR"
echo "[roblox-mcp] Installing dependencies..."
npm install --no-audit --no-fund

echo "[roblox-mcp] Building connector and TypeScript server..."
npm run build:all

# Forward optional flags (e.g. --autoexec, --harnesses cursor, --start)
AUTOEXEC=0
START_SERVER=0
HARNESSES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --autoexec) AUTOEXEC=1 ;;
    --start) START_SERVER=1 ;;
    --harnesses)
      shift
      HARNESSES="${1:-}"
      ;;
  esac
  shift || true
done

if [ "$AUTOEXEC" -eq 1 ]; then
  node dist/cli/index.js --get-script --autoexec
fi

if [ -n "$HARNESSES" ]; then
  node dist/cli/index.js --harnesses "$HARNESSES" --yes
fi

echo ""
node dist/cli/index.js --doctor || true

cat <<EOF

Installed at: $INSTALL_DIR

Start server & Web UI:
  cd "$INSTALL_DIR" && npm start
  Web UI: http://127.0.0.1:16384/

Configure AI clients & autoexec:
  cd "$INSTALL_DIR" && npm run install:harnesses

MCP config JSON:
{
  "mcpServers": {
    "roblox-mcp": {
      "command": "node",
      "args": ["$INSTALL_DIR/dist/index.js"]
    }
  }
}
EOF

if [ "$START_SERVER" -eq 1 ]; then
  exec npm start
fi
