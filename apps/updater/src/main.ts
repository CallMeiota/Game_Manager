import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { parseUpdaterLaunchArgsFromArgv, type UpdaterLaunchArgs } from "@game-manager/shared";

type UiStatus = {
  message: string;
  /** 0–100 for determinate; omit/null for indeterminate marquee. */
  percent: number | null;
  failed?: boolean;
  finished?: boolean;
};

const PIPE_NAME = "\\\\.\\pipe\\GameManagerUpdater-single";
const STATUS_POLL_MS = 200;

async function main(): Promise<void> {
  if (!(await acquireSingleInstance())) {
    fail("Game Manager Updater is already running.");
  }

  let args: UpdaterLaunchArgs;
  try {
    args = parseUpdaterLaunchArgsFromArgv(process.argv.slice(2));
  } catch (error) {
    fail(error instanceof Error ? error.message : "Invalid updater arguments.");
  }

  assertSafePath(args.installerPath, "installer");
  assertSafePath(args.relaunchPath, "relaunch");
  if (args.updatesDir) assertSafePath(args.updatesDir, "updatesDir");
  if (args.iconPath) assertSafePath(args.iconPath, "iconPath");

  const statusPath = path.join(os.tmpdir(), `gm-updater-status-${process.pid}.json`);
  writeStatus(statusPath, { message: "Preparing update…", percent: null });

  const ui = await startUpdaterWindow({
    statusPath,
    iconPath: resolveIconPath(args.iconPath)
  });

  try {
    writeStatus(statusPath, { message: "Preparing update…", percent: null });
    await waitForProcessExit(args.waitForPid, 120_000);

    if (!fs.existsSync(args.installerPath)) {
      throw new Error(`Installer not found: ${path.basename(args.installerPath)}`);
    }

    const stat = fs.statSync(args.installerPath);
    if (stat.size !== args.installerSize) {
      throw new Error(`Installer size mismatch (expected ${args.installerSize}, got ${stat.size}).`);
    }

    writeStatus(statusPath, { message: "Verifying files…", percent: 0 });
    const actualSha = await sha256File(args.installerPath, (ratio) => {
      writeStatus(statusPath, {
        message: "Verifying files…",
        percent: Math.max(0, Math.min(99, Math.round(ratio * 100)))
      });
    });
    if (actualSha !== args.sha256.toLowerCase()) {
      throw new Error("Installer checksum did not match. The installer was not executed.");
    }
    writeStatus(statusPath, { message: "Verifying files…", percent: 100 });

    // Let the launcher fully release file locks on the install directory.
    await sleep(1_200);

    writeStatus(statusPath, { message: "Applying update…", percent: null });
    await runSilentNsisInstall({
      installerPath: args.installerPath,
      installerImageName: path.basename(args.installerPath)
    });

    writeStatus(statusPath, { message: "Cleaning up…", percent: null });
    cleanupUpdates(args);
    await sleep(400);

    writeStatus(statusPath, { message: "Starting Game Manager…", percent: 100 });
    await relaunchGameManager(args.relaunchPath);
    await sleep(600);

    writeStatus(statusPath, {
      message: "Starting Game Manager…",
      percent: 100,
      finished: true
    });
    await waitForChildExit(ui, 8_000);
    process.exit(0);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Update failed.";
    writeStatus(statusPath, {
      message: message.toLowerCase().includes("fail") ? message : `Update failed — ${message}`,
      percent: 0,
      failed: true,
      finished: true
    });
    await sleep(2_200);
    await waitForChildExit(ui, 4_000);
    fail(message);
  } finally {
    await fs.promises.rm(statusPath, { force: true }).catch(() => undefined);
  }
}

function resolveIconPath(fromArgs?: string): string | undefined {
  const candidates = [
    fromArgs,
    path.join(path.dirname(process.execPath), "resources", "icon.png"),
    path.join(path.dirname(process.execPath), "resources", "icon.ico"),
    // Packaged helper next to resources when launched as ELECTRON_RUN_AS_NODE.
    path.join(path.dirname(process.execPath), "..", "icon.png"),
    path.join(path.dirname(process.execPath), "icon.png")
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    try {
      const resolved = path.resolve(candidate);
      if (fs.existsSync(resolved)) return resolved;
    } catch {
      // continue
    }
  }
  return undefined;
}

/** Named-pipe single-instance lock (Windows). Keeps the server open for process lifetime. */
function acquireSingleInstance(): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(PIPE_NAME, () => {
      server.unref();
      resolve(true);
    });
  });
}

function writeStatus(statusPath: string, status: UiStatus): void {
  const payload = `${JSON.stringify(status)}\n`;
  try {
    fs.writeFileSync(statusPath, payload, "utf8");
  } catch {
    // best-effort; UI keeps last known status
  }
}

async function startUpdaterWindow(input: {
  statusPath: string;
  iconPath?: string;
}): Promise<ChildProcess> {
  const scriptPath = path.join(os.tmpdir(), `gm-updater-ui-${process.pid}-${Date.now()}.ps1`);
  await fs.promises.writeFile(scriptPath, buildUpdaterWindowScript(), "utf8");

  const psArgs = [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-STA",
    "-WindowStyle",
    "Hidden",
    "-File",
    scriptPath,
    "-StatusPath",
    input.statusPath
  ];
  if (input.iconPath) {
    psArgs.push("-IconPath", input.iconPath);
  }

  const child = spawn("powershell.exe", psArgs, {
    detached: false,
    stdio: "ignore",
    windowsHide: true
  });

  child.on("exit", () => {
    void fs.promises.rm(scriptPath, { force: true }).catch(() => undefined);
  });

  // Give the form a moment to paint before we race ahead on verify.
  await sleep(350);
  return child;
}

function buildUpdaterWindowScript(): string {
  // Dark Discord-style panel. Status is driven by a JSON file written by the Node helper.
  return `param(
  [Parameter(Mandatory = $true)][string]$StatusPath,
  [string]$IconPath = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class GmNative {
  [DllImport("gdi32.dll")]
  public static extern IntPtr CreateRoundRectRgn(int nLeftRect, int nTopRect, int nRightRect, int nBottomRect, int nWidthEllipse, int nHeightEllipse);
  [DllImport("user32.dll")]
  public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
  public const uint SWP_NOMOVE = 0x0002;
  public const uint SWP_NOSIZE = 0x0001;
  public const uint SWP_SHOWWINDOW = 0x0040;
}
"@

$bg = [System.Drawing.Color]::FromArgb(11, 16, 26)
$surface = [System.Drawing.Color]::FromArgb(16, 22, 34)
$text = [System.Drawing.Color]::FromArgb(247, 248, 252)
$muted = [System.Drawing.Color]::FromArgb(167, 176, 195)
$accent = [System.Drawing.Color]::FromArgb(138, 114, 255)
$danger = [System.Drawing.Color]::FromArgb(239, 113, 133)

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Game Manager'
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'None'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.ControlBox = $false
$form.ShowInTaskbar = $true
$form.TopMost = $true
$form.Width = 420
$form.Height = 200
$form.BackColor = $bg
$form.Font = New-Object System.Drawing.Font('Segoe UI', 10)
$form.AutoScaleMode = 'Dpi'
$form.AutoScaleDimensions = New-Object System.Drawing.SizeF(96, 96)

$form.Add_HandleCreated({
  $r = [GmNative]::CreateRoundRectRgn(0, 0, $form.Width, $form.Height, 28, 28)
  $form.Region = [System.Drawing.Region]::FromHrgn($r)
  [GmNative]::SetWindowPos($form.Handle, [GmNative]::HWND_TOPMOST, 0, 0, 0, 0, [GmNative]::SWP_NOMOVE -bor [GmNative]::SWP_NOSIZE -bor [GmNative]::SWP_SHOWWINDOW) | Out-Null
})

$panel = New-Object System.Windows.Forms.Panel
$panel.Left = 14
$panel.Top = 14
$panel.Width = 392
$panel.Height = 172
$panel.BackColor = $surface
$form.Controls.Add($panel)

$iconBox = New-Object System.Windows.Forms.PictureBox
$iconBox.SizeMode = 'Zoom'
$iconBox.Width = 40
$iconBox.Height = 40
$iconBox.Left = 22
$iconBox.Top = 22
$iconBox.BackColor = [System.Drawing.Color]::Transparent
if ($IconPath -and (Test-Path -LiteralPath $IconPath)) {
  try { $iconBox.Image = [System.Drawing.Image]::FromFile($IconPath) } catch {}
}
$panel.Controls.Add($iconBox)

$title = New-Object System.Windows.Forms.Label
$title.Text = 'Game Manager'
$title.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 13)
$title.ForeColor = $text
$title.AutoSize = $true
$title.Left = 74
$title.Top = 28
$panel.Controls.Add($title)

$status = New-Object System.Windows.Forms.Label
$status.Text = 'Preparing update…'
$status.ForeColor = $muted
$status.AutoSize = $false
$status.Width = 340
$status.Height = 24
$status.Left = 22
$status.Top = 78
$panel.Controls.Add($status)

$percent = New-Object System.Windows.Forms.Label
$percent.Text = ''
$percent.ForeColor = $accent
$percent.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 9)
$percent.AutoSize = $false
$percent.TextAlign = 'MiddleRight'
$percent.Width = 56
$percent.Height = 20
$percent.Left = 314
$percent.Top = 80
$panel.Controls.Add($percent)

$bar = New-Object System.Windows.Forms.ProgressBar
$bar.Style = 'Marquee'
$bar.MarqueeAnimationSpeed = 26
$bar.Width = 348
$bar.Height = 14
$bar.Left = 22
$bar.Top = 114
$panel.Controls.Add($bar)

$hint = New-Object System.Windows.Forms.Label
$hint.Text = 'Please wait — Game Manager will reopen when this finishes.'
$hint.ForeColor = [System.Drawing.Color]::FromArgb(104, 116, 138)
$hint.AutoSize = $false
$hint.Width = 348
$hint.Height = 20
$hint.Left = 22
$hint.Top = 138
$panel.Controls.Add($hint)

$script:closeArmed = $false
$script:closeAt = $null

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = ${STATUS_POLL_MS}
$timer.Add_Tick({
  try {
    if ($script:closeArmed) {
      if ($null -ne $script:closeAt -and (Get-Date) -ge $script:closeAt) {
        $timer.Stop()
        $form.TopMost = $false
        [GmNative]::SetWindowPos($form.Handle, [GmNative]::HWND_NOTOPMOST, 0, 0, 0, 0, [GmNative]::SWP_NOMOVE -bor [GmNative]::SWP_NOSIZE -bor [GmNative]::SWP_SHOWWINDOW) | Out-Null
        $form.Close()
      }
      return
    }

    if (-not (Test-Path -LiteralPath $StatusPath)) { return }
    $raw = Get-Content -LiteralPath $StatusPath -Raw -ErrorAction SilentlyContinue
    if (-not $raw) { return }
    $data = $raw | ConvertFrom-Json
    if ($null -eq $data) { return }

    if ($data.message) { $status.Text = [string]$data.message }

    if ($data.failed) {
      $status.ForeColor = $danger
      $percent.ForeColor = $danger
      $percent.Text = ''
      $bar.Style = 'Continuous'
      $bar.Value = 0
      $hint.Text = 'Something went wrong while updating.'
    } elseif ($null -ne $data.percent -and "$($data.percent)" -ne '') {
      $p = [int]$data.percent
      if ($p -lt 0) { $p = 0 }
      if ($p -gt 100) { $p = 100 }
      if ($bar.Style -ne 'Continuous') { $bar.Style = 'Continuous' }
      $bar.Value = $p
      $percent.Text = ("{0}%" -f $p)
    } else {
      if ($bar.Style -ne 'Marquee') {
        $bar.Style = 'Marquee'
        $bar.MarqueeAnimationSpeed = 26
      }
      $percent.Text = ''
    }

    if ($data.finished) {
      $script:closeArmed = $true
      $delayMs = 450
      if ($data.failed) { $delayMs = 1800 }
      $script:closeAt = (Get-Date).AddMilliseconds($delayMs)
    }
  } catch {
    # keep last UI state
  }
})

$form.Add_Shown({ $timer.Start() })
$form.Add_FormClosed({
  if ($null -ne $timer) { $timer.Stop(); $timer.Dispose() }
  if ($null -ne $iconBox.Image) { $iconBox.Image.Dispose() }
})

[void]$form.ShowDialog()
`;
}

async function runSilentNsisInstall(input: {
  installerPath: string;
  installerImageName: string;
}): Promise<void> {
  // NSIS /S — no wizard UI. Wait until both the stub and setup image are gone.
  const child = spawn(input.installerPath, ["/S"], {
    detached: false,
    stdio: "ignore",
    windowsHide: true
  });

  await new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", () => resolve());
  });

  const imageBase = path.basename(input.installerImageName, path.extname(input.installerImageName));
  const started = Date.now();
  let sawSetup = false;
  let quietSince: number | null = null;

  while (Date.now() - started < 10 * 60_000) {
    const running = await isSetupImageRunning(imageBase);
    if (running) {
      sawSetup = true;
      quietSince = null;
      await sleep(400);
      continue;
    }
    if (!sawSetup) {
      if (quietSince === null) quietSince = Date.now();
      if (Date.now() - quietSince < 5_000) {
        await sleep(400);
        continue;
      }
    }
    break;
  }

  // Ensure relaunch path is readable after NSIS finishes writing files.
  await sleep(600);
}

async function isSetupImageRunning(imageBase: string): Promise<boolean> {
  return await new Promise((resolve) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-WindowStyle",
        "Hidden",
        "-Command",
        `@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -eq '${imageBase.replace(/'/g, "''")}' }).Count -gt 0`
      ],
      { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
    );
    let out = "";
    child.stdout?.on("data", (chunk) => {
      out += String(chunk);
    });
    child.on("error", () => resolve(false));
    child.on("exit", () => {
      resolve(out.trim().toLowerCase() === "true");
    });
  });
}

async function relaunchGameManager(relaunchPath: string): Promise<void> {
  if (!fs.existsSync(relaunchPath)) {
    throw new Error("Installed, but could not find Game Manager to reopen.");
  }
  // Brief settle so file locks from NSIS clear.
  await sleep(500);
  const child = spawn(relaunchPath, [], {
    detached: true,
    stdio: "ignore",
    windowsHide: false
  });
  child.unref();
}

function cleanupUpdates(args: UpdaterLaunchArgs): void {
  try {
    if (fs.existsSync(args.installerPath)) {
      fs.unlinkSync(args.installerPath);
    }
  } catch {
    // best-effort
  }
  if (!args.updatesDir) return;
  try {
    const dir = path.resolve(args.updatesDir);
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".partial") && !name.toLowerCase().endsWith(".exe")) continue;
      try {
        fs.unlinkSync(path.join(dir, name));
      } catch {
        // best-effort
      }
    }
  } catch {
    // best-effort
  }
}

async function waitForProcessExit(pid: number, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (!isPidAlive(pid)) return;
    await sleep(400);
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      resolve();
    }, timeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function assertSafePath(value: string, label: string): void {
  const resolved = path.resolve(value);
  if (!path.isAbsolute(resolved)) {
    fail(`${label} must be an absolute path.`);
  }
  if (resolved.includes("\0") || /[\r\n]/.test(resolved)) {
    fail(`${label} is invalid.`);
  }
}

async function sha256File(
  filePath: string,
  onProgress?: (ratio: number) => void
): Promise<string> {
  const total = fs.statSync(filePath).size || 1;
  let read = 0;
  return await new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk: string | Buffer) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      hash.update(buf);
      read += buf.length;
      onProgress?.(read / total);
    });
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex").toLowerCase()));
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fail(message: string): never {
  process.stderr.write(`[GameManagerUpdater] ${message}\n`);
  process.exit(1);
}

void main().catch((error) => {
  fail(error instanceof Error ? error.message : "Updater failed.");
});
