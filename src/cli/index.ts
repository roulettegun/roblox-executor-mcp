#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { copyToClipboard } from "../platform/index.js";
import {
  addCustomAutoexecFolder,
  getDetectedAutoexecTargets,
  writeLoaderToAutoexec,
} from "../shared/autoexec.mjs";
import {
  DEFAULT_BRIDGE_URL,
  buildLoaderSnippet,
  normalizeBridgeUrl,
} from "../shared/connector-snippet.mjs";
import { runDoctor } from "./doctor.js";
import {
  REPO_ROOT,
  detectAllHarnesses,
  installHarness,
  type HarnessTarget,
} from "./harnesses.js";

const args = process.argv.slice(2);

function getFlagValue(flag: string): string | null {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1]!;
  const prefix = `${flag}=`;
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

const hasFlag = (flag: string) => args.includes(flag);

async function runDoctorCli(): Promise<void> {
  const report = await runDoctor();
  if (hasFlag("--json")) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`\nRoblox Executor MCP v${report.version} — System Doctor (${report.platform.platform}/${report.platform.arch})\n`);
  for (const check of report.checks) {
    const tag = check.status === "pass" ? "[PASS]" : check.status === "warn" ? "[WARN]" : "[FAIL]";
    console.log(`  ${tag} ${check.label}: ${check.detail}`);
  }
  console.log(`\n  Config Dir: ${report.configDir}`);
  console.log(`  Bind: ${report.host}:${report.port} (auth=${report.authEnforced ? "enforced" : "loopback"})\n`);
}

async function runGetScriptCli(): Promise<void> {
  const bridgeUrl = normalizeBridgeUrl(getFlagValue("--bridge-url") ?? DEFAULT_BRIDGE_URL);
  const bridgeToken = getFlagValue("--token") ?? "";
  const snippet = buildLoaderSnippet(bridgeUrl, bridgeToken);

  if (hasFlag("--autoexec")) {
    const res = await writeLoaderToAutoexec(snippet, { dryRun: hasFlag("--dry-run") });
    if (res.ok) {
      for (const w of res.written) {
        console.log(`[autoexec] Wrote loader for ${w.name} -> ${w.scriptPath}`);
      }
    } else {
      console.error(`[autoexec] ${res.error}`);
    }
  }

  const copied = await copyToClipboard(snippet);
  console.log("\n--- Roblox Connector Loader ---\n");
  console.log(snippet);
  console.log("\n-------------------------------");
  if (copied) {
    console.log("Copied loader snippet to clipboard.");
  }
}

async function runUpdateCli(): Promise<void> {
  if (!hasFlag("--no-pull")) {
    console.log("[update] Pulling latest repository changes...");
    spawnSync("git", ["pull", "--ff-only"], { cwd: REPO_ROOT, stdio: "inherit" });
  }
  console.log("[update] Building connector & server...");
  const buildRes = spawnSync("npm", ["run", "build:all"], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  process.exit(buildRes.status ?? 0);
}

async function main(): Promise<void> {
  if (hasFlag("--doctor")) {
    await runDoctorCli();
    return;
  }

  if (hasFlag("--list-harnesses-json")) {
    const targets = detectAllHarnesses().filter((t) => t.kind !== "manualRecipe");
    console.log(
      JSON.stringify(
        targets.map((t) => ({
          id: t.id,
          name: t.name,
          group: t.group,
          detected: t.detected,
          reason: t.reason,
        }))
      )
    );
    return;
  }

  if (hasFlag("--add-autoexec")) {
    const name = getFlagValue("--name") ?? "Custom Executor";
    const folder = getFlagValue("--folder");
    if (!folder) {
      console.error("Usage: --add-autoexec --name <Name> --folder <Path>");
      process.exit(1);
    }
    const list = await addCustomAutoexecFolder(name, folder);
    console.log(JSON.stringify({ ok: true, customAutoexecFolders: list }, null, 2));
    return;
  }

  if (hasFlag("--get-script")) {
    await runGetScriptCli();
    return;
  }

  if (hasFlag("--update")) {
    await runUpdateCli();
    return;
  }

  const serverName = getFlagValue("--server-name") ?? process.env.ROBLOX_MCP_SERVER_NAME ?? "roblox-mcp";
  const dryRun = hasFlag("--dry-run");
  const jsonResult = hasFlag("--json-result");
  const allTargets = detectAllHarnesses();
  const explicitIdsRaw = getFlagValue("--harnesses");

  let selectedTargets: HarnessTarget[] = [];

  if (explicitIdsRaw) {
    const wanted = new Set(
      explicitIdsRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    );
    selectedTargets = allTargets.filter((t) => wanted.has(t.id));
  } else {
    const showAll = hasFlag("--show-all-harnesses") || hasFlag("--all-harnesses");
    const visible = showAll ? allTargets : allTargets.filter((t) => t.detected);
    const pool = visible.length > 0 ? visible : allTargets;

    if (hasFlag("--yes") || hasFlag("-y")) {
      selectedTargets = pool.filter((t) => t.detected && t.kind !== "manualRecipe");
    } else {
      console.log("\nRoblox Executor MCP v3 — Client Setup\n");
      pool.forEach((t, idx) => {
        const badge = t.detected ? "detected" : "not detected";
        console.log(`  ${String(idx + 1).padStart(2, " ")}. ${t.name} [${badge}] (${t.reason})`);
      });
      const rl = readline.createInterface({ input, output });
      try {
        const answer = await rl.question(
          "\nEnter comma-separated numbers to configure (or 'all' for detected): "
        );
        const trimmed = answer.trim().toLowerCase();
        if (trimmed === "all" || trimmed === "") {
          selectedTargets = pool.filter((t) => t.detected && t.kind !== "manualRecipe");
        } else {
          for (const part of trimmed.split(",")) {
            const num = Number(part.trim());
            if (Number.isInteger(num) && num >= 1 && num <= pool.length) {
              selectedTargets.push(pool[num - 1]!);
            }
          }
        }
      } finally {
        rl.close();
      }
    }
  }

  const results = [];
  for (const target of selectedTargets) {
    const outcome = await installHarness(target, serverName, dryRun);
    results.push(outcome);
    if (jsonResult) {
      console.log(`HARNESS_RESULT_JSON=${JSON.stringify({ harness: outcome })}`);
    } else if (outcome.ok) {
      console.log(`${outcome.name}: configured${outcome.targetPath ? ` (${outcome.targetPath})` : ""}`);
    } else {
      console.log(`${outcome.name}: failed (${outcome.error ?? "unknown error"})`);
    }
  }

  const succeeded = results.filter((r) => r.ok);
  if (succeeded.length > 0 && !jsonResult) {
    console.log(`Restart ${succeeded.map((r) => r.name).join(", ")} to load the MCP server.`);
  }

  if (!hasFlag("--install-only") && !jsonResult) {
    const autoexecTargets = getDetectedAutoexecTargets();
    if (autoexecTargets.length > 0) {
      const snippet = buildLoaderSnippet(DEFAULT_BRIDGE_URL);
      const res = await writeLoaderToAutoexec(snippet, { dryRun });
      if (res.ok) {
        console.log(`\nInstalled Roblox autoexec loader for: ${res.written.map((w) => w.name).join(", ")}`);
      }
    }
  }

  if (results.some((r) => !r.ok)) {
    process.exit(1);
  }
}

void main();
