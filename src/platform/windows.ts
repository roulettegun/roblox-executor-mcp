import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  DEFAULT_SCREENSHOT_JPEG_QUALITY,
  DEFAULT_SCREENSHOT_MAX_WIDTH,
  type PlatformDiagnostics,
  type RobloxWindowInfo,
  type ScreenshotOptions,
  type ScreenshotResult,
} from "./types.js";

const execFileAsync = promisify(execFile);

function encodePowerShell(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

async function runPowerShell(script: string, timeoutMs = 15000): Promise<string> {
  const encoded = encodePowerShell(script);
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    {
      encoding: "utf8",
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    }
  );
  return stdout.trim();
}

export async function enumRobloxWindowsWindows(): Promise<RobloxWindowInfo[]> {
  const ps = `
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class WinEnumV3 {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    public static List<object[]> GetVisibleWindows() {
        var result = new List<object[]>();
        EnumWindows((hWnd, _) => {
            if (!IsWindowVisible(hWnd)) return true;
            var sb = new StringBuilder(512);
            GetWindowText(hWnd, sb, 512);
            string title = sb.ToString();
            if (string.IsNullOrEmpty(title)) return true;
            RECT r;
            GetWindowRect(hWnd, out r);
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (w < 100 || h < 100) return true;
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            bool iconic = IsIconic(hWnd);
            result.Add(new object[] { pid, hWnd.ToInt64().ToString(), title, r.Left, r.Top, w, h, iconic });
            return true;
        }, IntPtr.Zero);
        return result;
    }
}
"@
$procs = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^Roblox' -or $_.ProcessName -eq 'Windows10Universal' })
$procMap = @{}
foreach ($p in $procs) { $procMap[[int]$p.Id] = $p.ProcessName }
if ($procMap.Count -eq 0) { Write-Output '[]'; exit }
$found = @()
foreach ($w in [WinEnumV3]::GetVisibleWindows()) {
    $pidInt = [int]$w[0]
    if ($procMap.ContainsKey($pidInt)) {
        $found += [PSCustomObject]@{
            pid = $pidInt
            windowId = [string]$w[1]
            hwnd = [string]$w[1]
            title = [string]$w[2]
            ownerName = [string]$procMap[$pidInt]
            bounds = @{ x = [int]$w[3]; y = [int]$w[4]; width = [int]$w[5]; height = [int]$w[6] }
            minimized = [bool]$w[7]
            onScreen = -not [bool]$w[7]
        }
    }
}
if ($found.Count -eq 0) { Write-Output '[]' } else { $found | ConvertTo-Json -Compress -Depth 4 }
`;

  try {
    const raw = await runPowerShell(ps);
    if (!raw || raw === "null") return [];
    const parsed = JSON.parse(raw) as RobloxWindowInfo | RobloxWindowInfo[];
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (err) {
    console.error("[Screenshot/Windows] enumRobloxWindowsWindows failed:", (err as Error).message);
    return [];
  }
}

export async function captureWindowWindows(
  target: RobloxWindowInfo,
  options: ScreenshotOptions = {}
): Promise<ScreenshotResult> {
  if (!/^-?\d+$/.test(target.windowId)) {
    return { error: `Invalid Windows HWND: ${target.windowId}`, platform: "win32" };
  }

  const maxWidth = Math.max(
    320,
    Math.min(Math.floor(options.maxWidth ?? DEFAULT_SCREENSHOT_MAX_WIDTH), 3840)
  );
  const quality = Math.max(
    30,
    Math.min(Math.floor(options.quality ?? DEFAULT_SCREENSHOT_JPEG_QUALITY), 95)
  );
  const format = options.format === "png" ? "png" : "jpeg";
  const restoreFlag = options.restoreIfMinimized ? "$true" : "$false";

  const ps = `
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinCaptureV3 {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X, Y; }
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT pt);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hDC, uint nFlags);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
$hwnd = [IntPtr]::new([long]${target.windowId})
if ([WinCaptureV3]::IsIconic($hwnd)) {
    if (-not ${restoreFlag}) {
        Write-Output '{"error":"Roblox window is minimized. Restore it or pass restoreIfMinimized=true."}'
        exit
    }
    [WinCaptureV3]::ShowWindow($hwnd, 9) | Out-Null
    Start-Sleep -Milliseconds 220
}
$rect = New-Object WinCaptureV3+RECT
if (-not [WinCaptureV3]::GetClientRect($hwnd, [ref]$rect)) {
    Write-Output '{"error":"Failed to read Roblox client rectangle."}'
    exit
}
$w = $rect.Right - $rect.Left
$h = $rect.Bottom - $rect.Top
if ($w -le 0 -or $h -le 0) {
    Write-Output '{"error":"Window has zero client size."}'
    exit
}
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$gfx = [System.Drawing.Graphics]::FromImage($bmp)
$hdc = $gfx.GetHdc()
$printed = [WinCaptureV3]::PrintWindow($hwnd, $hdc, 2)
$gfx.ReleaseHdc($hdc)
$gfx.Dispose()

# Sample a few pixels to detect black/blank PrintWindow output and fall back to CopyFromScreen
$nonBlack = $false
if ($printed) {
    $sx = [Math]::Max(1, [int]($w / 8))
    $sy = [Math]::Max(1, [int]($h / 8))
    for ($px = $sx; $px -lt $w; $px += $sx) {
        for ($py = $sy; $py -lt $h; $py += $sy) {
            $c = $bmp.GetPixel($px, $py)
            if ($c.R -ne 0 -or $c.G -ne 0 -or $c.B -ne 0) { $nonBlack = $true; break }
        }
        if ($nonBlack) { break }
    }
}
if (-not $nonBlack) {
    $pt = New-Object WinCaptureV3+POINT
    $pt.X = 0; $pt.Y = 0
    if ([WinCaptureV3]::ClientToScreen($hwnd, [ref]$pt)) {
        $fg = [System.Drawing.Graphics]::FromImage($bmp)
        $fg.CopyFromScreen($pt.X, $pt.Y, 0, 0, (New-Object System.Drawing.Size($w, $h)))
        $fg.Dispose()
    }
}

$final = $bmp
$fw = $w
$fh = $h
if ($w -gt ${maxWidth}) {
    $ratio = ${maxWidth} / [double]$w
    $fw = [int]${maxWidth}
    $fh = [Math]::Max(1, [int]($h * $ratio))
    $resized = New-Object System.Drawing.Bitmap($fw, $fh)
    $rg = [System.Drawing.Graphics]::FromImage($resized)
    $rg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $rg.DrawImage($bmp, 0, 0, $fw, $fh)
    $rg.Dispose()
    $bmp.Dispose()
    $final = $resized
}

$ms = New-Object System.IO.MemoryStream
if ('${format}' -eq 'png') {
    $final.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
} else {
    $jpgCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
    $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]${quality})
    $final.Save($ms, $jpgCodec, $encParams)
}
$final.Dispose()
$b64 = [Convert]::ToBase64String($ms.ToArray())
$ms.Dispose()
[PSCustomObject]@{ imageBase64 = $b64; width = $fw; height = $fh } | ConvertTo-Json -Compress
`;

  try {
    const raw = await runPowerShell(ps, 20000);
    const parsed = JSON.parse(raw) as {
      error?: string;
      imageBase64?: string;
      width?: number;
      height?: number;
    };
    if (parsed.error) {
      return { error: parsed.error, platform: "win32" };
    }
    if (!parsed.imageBase64) {
      return { error: "Windows capture returned no image data.", platform: "win32" };
    }
    return {
      imageBase64: parsed.imageBase64,
      mimeType: format === "png" ? "image/png" : "image/jpeg",
      width: parsed.width,
      height: parsed.height,
      platform: "win32",
    };
  } catch (err) {
    return {
      error: `Windows capture failed: ${(err as Error).message || err}`,
      platform: "win32",
    };
  }
}

export async function getWindowsDiagnostics(): Promise<PlatformDiagnostics> {
  return {
    platform: "win32",
    arch: process.arch,
    windowCaptureSupported: true,
    notes: [],
  };
}
