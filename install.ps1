$ErrorActionPreference = "Stop"

$RepoUrl = if ($env:ROBLOX_MCP_REPO) { $env:ROBLOX_MCP_REPO } else { "https://github.com/roulettegun/roblox-executor-mcp.git" }
$InstallDir = if ($env:ROBLOX_MCP_DIR) { $env:ROBLOX_MCP_DIR } else { Join-Path $env:LOCALAPPDATA "roblox-executor-mcp" }

foreach ($cmd in @("git", "node", "npm")) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        throw "'$cmd' is required but not installed on PATH."
    }
}

$nodeMajor = [int](node -p 'Number(process.versions.node.split(".")[0])')
if ($nodeMajor -lt 18) {
    throw "Node.js >= 18 is required (found $(node -v)). Node.js 22+ is recommended."
}

if (Test-Path (Join-Path $InstallDir ".git")) {
    Write-Host "[roblox-mcp] Updating existing install in $InstallDir..."
    git -C $InstallDir pull --ff-only
} else {
    Write-Host "[roblox-mcp] Cloning into $InstallDir..."
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $InstallDir) | Out-Null
    git clone --depth 1 $RepoUrl $InstallDir
}

Push-Location $InstallDir
try {
    Write-Host "[roblox-mcp] Installing dependencies..."
    npm install --no-audit --no-fund

    Write-Host "[roblox-mcp] Building connector and TypeScript server..."
    npm run build:all

    node dist/cli/index.js --doctor

    $entry = (Join-Path $InstallDir "dist\index.js") -replace '\\', '\\'
    Write-Host ""
    Write-Host "Installed at: $InstallDir"
    Write-Host ""
    Write-Host "Start server & Web UI:"
    Write-Host "  cd `"$InstallDir`"; npm start"
    Write-Host "  Web UI: http://127.0.0.1:16384/"
    Write-Host ""
    Write-Host "Configure AI clients & autoexec:"
    Write-Host "  cd `"$InstallDir`"; npm run install:harnesses"
    Write-Host ""
    Write-Host "MCP config JSON:"
    Write-Host "{`"mcpServers`":{`"roblox-mcp`":{`"command`":`"node`",`"args`":[`"$entry`"]}}}"
} finally {
    Pop-Location
}
