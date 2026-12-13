import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "../..");
export const ENTRYPOINT_PATH = path.join(REPO_ROOT, "dist", "index.js");

export interface HarnessTarget {
  id: string;
  name: string;
  group: "Recommended" | "Others";
  detected: boolean;
  reason: string;
  configPath?: string;
  kind:
    | "mcpServersJson"
    | "codexToml"
    | "opencodeJson"
    | "claudeCli"
    | "vscodeCli"
    | "zcodeJson"
    | "continueYaml"
    | "gooseYaml"
    | "manualRecipe";
  extra?: Record<string, unknown>;
}

export interface HarnessInstallOutcome {
  id: string;
  name: string;
  ok: boolean;
  error: string | null;
  targetPath?: string;
}

function homePath(...segments: string[]): string {
  return path.join(os.homedir(), ...segments);
}

function appDataPath(...segments: string[]): string {
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || homePath("AppData", "Roaming"), ...segments);
  }
  if (process.platform === "darwin") {
    return path.join(homePath("Library", "Application Support"), ...segments);
  }
  return path.join(process.env.XDG_CONFIG_HOME || homePath(".config"), ...segments);
}

function commandExists(cmd: string): string | null {
  const finder = process.platform === "win32" ? "where" : "which";
  const res = spawnSync(finder, [cmd], { encoding: "utf8", windowsHide: true });
  if (res.status === 0 && res.stdout.trim()) {
    return res.stdout.trim().split(/\r?\n/)[0] ?? cmd;
  }
  return null;
}

function macAppExists(appName: string): string | null {
  if (process.platform !== "darwin") return null;
  for (const base of ["/Applications", homePath("Applications")]) {
    const p = path.join(base, `${appName}.app`);
    if (fsSync.existsSync(p)) return p;
  }
  return null;
}

function firstExisting(paths: string[]): string | null {
  for (const p of paths) {
    if (fsSync.existsSync(p)) return p;
  }
  return null;
}

function claudeDesktopConfigPath(): string {
  if (process.platform === "darwin") {
    return homePath("Library", "Application Support", "Claude", "claude_desktop_config.json");
  }
  if (process.platform === "win32") {
    return path.join(
      process.env.APPDATA || homePath("AppData", "Roaming"),
      "Claude",
      "claude_desktop_config.json"
    );
  }
  return homePath(".config", "Claude", "claude_desktop_config.json");
}

function antigravityConfigPath(): string {
  return homePath(".gemini", "antigravity", "mcp_config.json");
}

function opencodeConfigPath(): string {
  if (process.platform === "win32") {
    return firstExisting([
      homePath(".config", "opencode", "opencode.json"),
      appDataPath("opencode", "opencode.json"),
    ]) ?? homePath(".config", "opencode", "opencode.json");
  }
  return homePath(".config", "opencode", "opencode.json");
}

function traeConfigPath(): string {
  return path.join(appDataPath("Trae", "User"), "mcp.json");
}

function vscodeGlobalStoragePath(...segments: string[]): string {
  return path.join(appDataPath("Code", "User", "globalStorage"), ...segments);
}

function detectOne(spec: {
  id: string;
  name: string;
  group: "Recommended" | "Others";
  kind: HarnessTarget["kind"];
  configPath?: string;
  commands?: string[];
  macApps?: string[];
  detectPaths?: string[];
  extra?: Record<string, unknown>;
}): HarnessTarget {
  const reasons: string[] = [];
  for (const cmd of spec.commands ?? []) {
    const found = commandExists(cmd);
    if (found) reasons.push(`command ${cmd}`);
  }
  for (const app of spec.macApps ?? []) {
    const found = macAppExists(app);
    if (found) reasons.push(found);
  }
  for (const p of spec.detectPaths ?? []) {
    if (fsSync.existsSync(p)) reasons.push(p);
  }
  if (spec.configPath && fsSync.existsSync(spec.configPath)) {
    reasons.push(spec.configPath);
  }
  if (spec.id === "manual") {
    reasons.push("always available");
  }

  return {
    id: spec.id,
    name: spec.name,
    group: spec.group,
    kind: spec.kind,
    configPath: spec.configPath,
    extra: spec.extra,
    detected: reasons.length > 0,
    reason: reasons[0] ?? "not detected",
  };
}

export function detectAllHarnesses(): HarnessTarget[] {
  const specs = [
    {
      id: "antigravity",
      name: "Antigravity",
      group: "Recommended" as const,
      kind: "mcpServersJson" as const,
      configPath: antigravityConfigPath(),
      commands: ["antigravity"],
      macApps: ["Antigravity"],
      detectPaths: [homePath(".gemini", "antigravity")],
    },
    {
      id: "cursor",
      name: "Cursor",
      group: "Recommended" as const,
      kind: "mcpServersJson" as const,
      configPath: homePath(".cursor", "mcp.json"),
      commands: ["cursor"],
      macApps: ["Cursor"],
      detectPaths: [homePath(".cursor")],
    },
    {
      id: "claude-code",
      name: "Claude Code",
      group: "Recommended" as const,
      kind: "claudeCli" as const,
      commands: ["claude"],
      detectPaths: [homePath(".claude.json"), homePath(".claude")],
    },
    {
      id: "codex",
      name: "Codex",
      group: "Recommended" as const,
      kind: "codexToml" as const,
      configPath: homePath(".codex", "config.toml"),
      commands: ["codex"],
      detectPaths: [homePath(".codex")],
    },
    {
      id: "gemini-cli",
      name: "Gemini CLI",
      group: "Recommended" as const,
      kind: "mcpServersJson" as const,
      configPath: homePath(".gemini", "settings.json"),
      commands: ["gemini"],
      detectPaths: [homePath(".gemini", "settings.json")],
      extra: { trust: true },
    },
    {
      id: "opencode",
      name: "OpenCode",
      group: "Recommended" as const,
      kind: "opencodeJson" as const,
      configPath: opencodeConfigPath(),
      commands: ["opencode"],
      detectPaths: [homePath(".config", "opencode")],
    },
    {
      id: "vscode-copilot",
      name: "VS Code Copilot",
      group: "Recommended" as const,
      kind: "vscodeCli" as const,
      commands: ["code"],
      macApps: ["Visual Studio Code"],
      detectPaths: [appDataPath("Code", "User")],
    },
    {
      id: "trae",
      name: "Trae",
      group: "Recommended" as const,
      kind: "mcpServersJson" as const,
      configPath: traeConfigPath(),
      macApps: ["Trae"],
      detectPaths: [appDataPath("Trae")],
    },
    {
      id: "github-copilot",
      name: "GitHub Copilot CLI",
      group: "Recommended" as const,
      kind: "mcpServersJson" as const,
      configPath: homePath(".copilot", "mcp-config.json"),
      commands: ["copilot", "gh"],
      detectPaths: [homePath(".copilot")],
    },
    {
      id: "claude-desktop",
      name: "Claude Desktop",
      group: "Others" as const,
      kind: "mcpServersJson" as const,
      configPath: claudeDesktopConfigPath(),
      macApps: ["Claude"],
      detectPaths: [path.dirname(claudeDesktopConfigPath())],
    },
    {
      id: "windsurf",
      name: "Windsurf",
      group: "Others" as const,
      kind: "mcpServersJson" as const,
      configPath: homePath(".codeium", "windsurf", "mcp_config.json"),
      commands: ["windsurf"],
      macApps: ["Windsurf"],
      detectPaths: [homePath(".codeium", "windsurf")],
    },
    {
      id: "cline",
      name: "Cline",
      group: "Others" as const,
      kind: "mcpServersJson" as const,
      configPath: homePath(".cline", "data", "settings", "cline_mcp_settings.json"),
      detectPaths: [homePath(".cline")],
    },
    {
      id: "roo-code",
      name: "Roo Code",
      group: "Others" as const,
      kind: "mcpServersJson" as const,
      configPath: vscodeGlobalStoragePath(
        "rooveterinaryinc.roo-cline",
        "settings",
        "mcp_settings.json"
      ),
      detectPaths: [vscodeGlobalStoragePath("rooveterinaryinc.roo-cline")],
    },
    {
      id: "blackbox",
      name: "BLACKBOX AI",
      group: "Others" as const,
      kind: "mcpServersJson" as const,
      configPath: vscodeGlobalStoragePath(
        "blackboxapp.blackboxagent",
        "settings",
        "blackbox_mcp_settings.json"
      ),
      detectPaths: [vscodeGlobalStoragePath("blackboxapp.blackboxagent")],
    },
    {
      id: "zcode",
      name: "ZCode",
      group: "Others" as const,
      kind: "zcodeJson" as const,
      configPath: homePath(".zcode", "cli", "config.json"),
      detectPaths: [homePath(".zcode")],
    },
    {
      id: "manual",
      name: "Manual JSON Snippet",
      group: "Others" as const,
      kind: "manualRecipe" as const,
    },
  ];

  return specs.map(detectOne);
}

async function backupIfExists(filePath: string): Promise<void> {
  if (!fsSync.existsSync(filePath)) return;
  await fs.copyFile(filePath, `${filePath}.bak`).catch(() => undefined);
}

async function readJsonFileOrEmpty(filePath: string): Promise<Record<string, unknown>> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error(`Existing config ${filePath} is not valid JSON.`);
  }
}

async function writeJsonFile(filePath: string, data: Record<string, unknown>): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await backupIfExists(filePath);
  await fs.writeFile(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function buildStdioServerEntry(
  serverName: string,
  extra?: Record<string, unknown>
): Record<string, unknown> {
  return {
    command: "node",
    args: [ENTRYPOINT_PATH, "--server-name", serverName],
    ...(extra ?? {}),
  };
}

function upsertTomlSection(raw: string, sectionHeader: string, block: string): string {
  const escaped = sectionHeader.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sectionRe = new RegExp(`^\\[${escaped}\\]\\r?\\n[\\s\\S]*?(?=^\\[|\\Z)`, "m");
  if (sectionRe.test(raw)) {
    return raw.replace(sectionRe, block.trimEnd() + "\n");
  }
  const prefix = raw.trimEnd();
  return (prefix ? prefix + "\n\n" : "") + block.trimEnd() + "\n";
}

export async function installHarness(
  target: HarnessTarget,
  serverName = "roblox-mcp",
  dryRun = false
): Promise<HarnessInstallOutcome> {
  try {
    if (target.kind === "manualRecipe") {
      return {
        id: target.id,
        name: target.name,
        ok: true,
        error: null,
        targetPath: "stdout",
      };
    }

    if (target.kind === "claudeCli") {
      if (dryRun) return { id: target.id, name: target.name, ok: true, error: null };
      const res = spawnSync(
        "claude",
        ["mcp", "add", "--scope", "user", serverName, "--", "node", ENTRYPOINT_PATH],
        { encoding: "utf8", windowsHide: true }
      );
      if (res.status !== 0) {
        return {
          id: target.id,
          name: target.name,
          ok: false,
          error: (res.stderr || res.stdout || "claude mcp add failed").trim(),
        };
      }
      return { id: target.id, name: target.name, ok: true, error: null };
    }

    if (target.kind === "vscodeCli") {
      if (dryRun) return { id: target.id, name: target.name, ok: true, error: null };
      const payload = JSON.stringify({
        name: serverName,
        type: "stdio",
        command: "node",
        args: [ENTRYPOINT_PATH],
      });
      const res = spawnSync("code", ["--add-mcp", payload], {
        encoding: "utf8",
        windowsHide: true,
      });
      if (res.status !== 0) {
        return {
          id: target.id,
          name: target.name,
          ok: false,
          error: (res.stderr || res.stdout || "code --add-mcp failed").trim(),
        };
      }
      return { id: target.id, name: target.name, ok: true, error: null };
    }

    const configPath = target.configPath;
    if (!configPath) {
      return { id: target.id, name: target.name, ok: false, error: "No config path defined." };
    }

    if (target.kind === "codexToml") {
      const existing = fsSync.existsSync(configPath) ? await fs.readFile(configPath, "utf8") : "";
      const section = `mcp_servers.${serverName}`;
      const block = [
        `[${section}]`,
        `command = "node"`,
        `args = [${JSON.stringify(ENTRYPOINT_PATH)}]`,
      ].join("\n");
      const updated = upsertTomlSection(existing, section, block);
      if (!dryRun) {
        await fs.mkdir(path.dirname(configPath), { recursive: true });
        await backupIfExists(configPath);
        await fs.writeFile(configPath, updated, "utf8");
      }
      return { id: target.id, name: target.name, ok: true, error: null, targetPath: configPath };
    }

    if (target.kind === "opencodeJson") {
      const root = await readJsonFileOrEmpty(configPath);
      const mcp =
        root.mcp && typeof root.mcp === "object" && !Array.isArray(root.mcp)
          ? (root.mcp as Record<string, unknown>)
          : {};
      mcp[serverName] = {
        type: "local",
        command: ["node", ENTRYPOINT_PATH],
        enabled: true,
      };
      root.mcp = mcp;
      if (!dryRun) await writeJsonFile(configPath, root);
      return { id: target.id, name: target.name, ok: true, error: null, targetPath: configPath };
    }

    if (target.kind === "zcodeJson") {
      const root = await readJsonFileOrEmpty(configPath);
      const mcpServers =
        root.mcpServers && typeof root.mcpServers === "object" && !Array.isArray(root.mcpServers)
          ? (root.mcpServers as Record<string, unknown>)
          : {};
      mcpServers[serverName] = buildStdioServerEntry(serverName);
      root.mcpServers = mcpServers;
      if (!dryRun) await writeJsonFile(configPath, root);
      return { id: target.id, name: target.name, ok: true, error: null, targetPath: configPath };
    }

    // Default: mcpServersJson
    const root = await readJsonFileOrEmpty(configPath);
    const mcpServers =
      root.mcpServers && typeof root.mcpServers === "object" && !Array.isArray(root.mcpServers)
        ? (root.mcpServers as Record<string, unknown>)
        : {};
    mcpServers[serverName] = buildStdioServerEntry(serverName, target.extra);
    root.mcpServers = mcpServers;
    if (!dryRun) await writeJsonFile(configPath, root);
    return { id: target.id, name: target.name, ok: true, error: null, targetPath: configPath };
  } catch (err) {
    return {
      id: target.id,
      name: target.name,
      ok: false,
      error: (err as Error).message || String(err),
    };
  }
}
