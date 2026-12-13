import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function runWithInput(command: string, args: string[], input: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = execFile(command, args, { windowsHide: true }, (err) => {
      resolve(!err);
    });
    if (!child.stdin) {
      resolve(false);
      return;
    }
    child.stdin.write(input, "utf8");
    child.stdin.end();
  });
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (process.platform === "darwin") {
    return runWithInput("pbcopy", [], text);
  }

  if (process.platform === "win32") {
    const encoded = Buffer.from(
      `$text = [Console]::In.ReadToEnd(); Set-Clipboard -Value $text`,
      "utf16le"
    ).toString("base64");
    const psOk = await runWithInput(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      text
    );
    if (psOk) return true;
    return runWithInput("clip.exe", [], text);
  }

  for (const [cmd, args] of [
    ["wl-copy", []],
    ["xclip", ["-selection", "clipboard"]],
    ["xsel", ["--clipboard", "--input"]],
  ] as const) {
    try {
      await execFileAsync("which", [cmd]);
      if (await runWithInput(cmd, [...args], text)) return true;
    } catch {
      // try next
    }
  }
  return false;
}
