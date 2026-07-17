import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { app, BrowserWindow, dialog, ipcMain, session, shell, type DownloadItem } from "electron";
import { formatUpdaterLaunchArgv, stripArchiveNameFromExecutablePath } from "@game-manager/shared";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Prevents blank/black windows on some Windows GPU drivers.
app.disableHardwareAcceleration();

/**
 * Package.json name is `@game-manager/desktop`, which made userData
 * `%APPDATA%/@game-manager/desktop`. Prefer a clean "Game Manager" folder.
 * Must run before any app.getPath("userData") call.
 */
const APP_DATA_FOLDER_NAME = "Game Manager";
app.setName(APP_DATA_FOLDER_NAME);
const preferredUserData = path.join(app.getPath("appData"), APP_DATA_FOLDER_NAME);
app.setPath("userData", preferredUserData);
migrateLegacyUserData(preferredUserData);

function migrateLegacyUserData(targetRoot: string): void {
  try {
    fs.mkdirSync(targetRoot, { recursive: true });
    const legacyRoots = [
      path.join(app.getPath("appData"), "@game-manager", "desktop"),
      path.join(app.getPath("appData"), "@game-manager/desktop")
    ];
    const importantFiles = [
      "installed-games.json",
      "download-history.json",
      "client-state.json",
      "library-config.json"
    ];
    const targetHasData = importantFiles.some((name) => fs.existsSync(path.join(targetRoot, name)));
    if (targetHasData) return;

    for (const legacyRoot of legacyRoots) {
      if (!fs.existsSync(legacyRoot) || path.resolve(legacyRoot) === path.resolve(targetRoot)) continue;
      let copiedAny = false;
      for (const name of importantFiles) {
        const from = path.join(legacyRoot, name);
        const to = path.join(targetRoot, name);
        if (fs.existsSync(from) && !fs.existsSync(to)) {
          fs.copyFileSync(from, to);
          copiedAny = true;
        }
      }
      const legacyInstalls = path.join(legacyRoot, "installed-games");
      const targetInstalls = path.join(targetRoot, "installed-games");
      if (fs.existsSync(legacyInstalls) && !fs.existsSync(targetInstalls)) {
        fs.cpSync(legacyInstalls, targetInstalls, { recursive: true });
        copiedAny = true;
      }
      if (copiedAny) break;
    }
  } catch {
    // Migration is best-effort; launcher still starts with an empty/new userData.
  }
}

let mainWindow: BrowserWindow | null = null;
const activeDownloads = new Map<string, DownloadItem>();
const pendingDownloads = new Map<string, StartDownloadInput>();
const cancelledDownloadIds = new Set<string>();

/**
 * One Game Manager process at a time (Electron recommended API).
 * Must run after setPath("userData") so instances share the same lock scope.
 * Secondary launches quit immediately; the primary focuses its window via "second-instance".
 */
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (BrowserWindow.getAllWindows().length === 0 && app.isReady()) {
      createWindow();
    }
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
  // Windows often ignores focus from a process that is quitting; briefly topmost helps.
  if (process.platform === "win32") {
    mainWindow.setAlwaysOnTop(true);
    mainWindow.setAlwaysOnTop(false);
  }
}

if (gotSingleInstanceLock) {
  app.on("second-instance", (_event, _commandLine, _workingDirectory) => {
    // Updater argv is handled by GameManagerUpdater, not by a second Game Manager.
    // Future deep-link args can be read from _commandLine here; for now only focus.
    focusMainWindow();
  });
}

type StartDownloadInput = {
  downloadId: string;
  url: string;
  title: string;
};

type DownloadUpdate = {
  downloadId: string;
  state: "downloading" | "completed" | "cancelled" | "failed";
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  bytesPerSecond: number;
  estimatedSecondsRemaining: number | null;
  filePath?: string;
  error?: string;
};

function platformLabel(platform: NodeJS.Platform): string {
  switch (platform) {
    case "win32":
      return "Windows";
    case "darwin":
      return "macOS";
    case "linux":
      return "Linux";
    default:
      return platform;
  }
}

function sendMaximizedState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("window:maximized-change", mainWindow.isMaximized());
}

function sendDownloadUpdate(update: DownloadUpdate): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("download:updated", update);
}

type InstallExtractProgress = {
  gameId: string;
  phase: "validating" | "extracting" | "installing";
  phaseProgress: number | null;
  detail?: string;
};

function sendInstallExtractProgress(update: InstallExtractProgress): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("install:extract-progress", update);
}

/** Temporary zip staging under the Settings Game Library location (not OS Downloads). */
function libraryDownloadsRoot(): string {
  const root = path.join(ensureLibraryRoot(), "Downloads");
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function getUniqueDownloadPath(filename: string): string {
  const downloadsPath = libraryDownloadsRoot();
  const safeFilename = filename.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim() || "download";
  const parsed = path.parse(safeFilename);
  let candidate = path.join(downloadsPath, safeFilename);
  let index = 1;

  while (fs.existsSync(candidate)) {
    candidate = path.join(downloadsPath, `${parsed.name} (${index})${parsed.ext}`);
    index += 1;
  }

  return candidate;
}

function isManagedArchivePath(filePath: string): boolean {
  const target = path.resolve(filePath);
  const allowedRoots = [path.resolve(libraryDownloadsRoot()), path.resolve(app.getPath("downloads"))];
  return allowedRoots.some((root) => {
    const relative = path.relative(root, target);
    return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Chromium may keep a Windows file lock briefly after cancel; retry unlink. */
async function removePartialDownloadFile(filePath: string | undefined): Promise<void> {
  if (!filePath) return;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      if (!fs.existsSync(filePath)) return;
      await fs.promises.unlink(filePath);
      return;
    } catch {
      await sleep(80 * (attempt + 1));
    }
  }
}

function clearPendingDownload(downloadId: string): void {
  pendingDownloads.forEach((value, key) => {
    if (value.downloadId === downloadId) pendingDownloads.delete(key);
  });
}

function setupDownloadTracking(): void {
  session.defaultSession.on("will-download", (_event, item) => {
    const urlChain = [item.getURL(), ...item.getURLChain()];
    let pendingDownload = urlChain.map((url) => pendingDownloads.get(url)).find(Boolean);
    // If Dropbox redirects change the URL unexpectedly, fall back to the sole pending download.
    if (!pendingDownload && pendingDownloads.size === 1) {
      pendingDownload = [...pendingDownloads.values()][0];
    }
    if (!pendingDownload) {
      item.cancel();
      return;
    }

    const downloadId = pendingDownload.downloadId;
    clearPendingDownload(downloadId);

    if (cancelledDownloadIds.has(downloadId)) {
      cancelledDownloadIds.delete(downloadId);
      item.cancel();
      sendDownloadUpdate({
        downloadId,
        state: "cancelled",
        receivedBytes: 0,
        totalBytes: 0,
        percent: 0,
        bytesPerSecond: 0,
        estimatedSecondsRemaining: null
      });
      return;
    }

    const startTime = Date.now();
    activeDownloads.set(downloadId, item);

    const filename = item.getFilename() || pendingDownload?.title || "download";
    const savePath = getUniqueDownloadPath(filename);
    item.setSavePath(savePath);

    item.on("updated", (_event, state) => {
      const receivedBytes = item.getReceivedBytes();
      const totalBytes = item.getTotalBytes();
      const elapsedSeconds = Math.max((Date.now() - startTime) / 1000, 0.1);
      const bytesPerSecond = receivedBytes / elapsedSeconds;
      const remainingBytes = totalBytes > 0 ? Math.max(totalBytes - receivedBytes, 0) : 0;
      const estimatedSecondsRemaining = totalBytes > 0 && bytesPerSecond > 0 ? remainingBytes / bytesPerSecond : null;

      sendDownloadUpdate({
        downloadId,
        state: state === "interrupted" ? "failed" : "downloading",
        receivedBytes,
        totalBytes,
        percent: totalBytes > 0 ? Math.round((receivedBytes / totalBytes) * 100) : 0,
        bytesPerSecond,
        estimatedSecondsRemaining,
        filePath: item.getSavePath() || savePath,
        error: state === "interrupted" ? "The download was interrupted." : undefined
      });
    });

    item.once("done", (_event, state) => {
      activeDownloads.delete(downloadId);
      const receivedBytes = item.getReceivedBytes();
      const totalBytes = item.getTotalBytes();
      const finalPath = item.getSavePath() || savePath;
      const finalState = state === "completed" ? "completed" : state === "cancelled" ? "cancelled" : "failed";
      sendDownloadUpdate({
        downloadId,
        state: finalState,
        receivedBytes,
        totalBytes,
        percent: state === "completed" ? 100 : totalBytes > 0 ? Math.round((receivedBytes / totalBytes) * 100) : 0,
        bytesPerSecond: 0,
        estimatedSecondsRemaining: null,
        filePath: finalState === "completed" ? finalPath : undefined,
        error: state === "interrupted" ? "The download was interrupted." : undefined
      });
      if (finalState !== "completed") {
        void removePartialDownloadFile(finalPath);
      }
    });
  });
}

function resolveAppIcon(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath, "icon.ico"),
    path.join(process.resourcesPath, "icon.png"),
    path.join(__dirname, "../build/icon.ico"),
    path.join(__dirname, "../build/icon.png")
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function createWindow(): void {
  const icon = resolveAppIcon();
  mainWindow = new BrowserWindow({
    width: 1166,
    height: 800,
    minWidth: 920,
    minHeight: 620,
    center: true,
    frame: false,
    backgroundColor: "#070a11",
    title: "Game Manager",
    show: false,
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.on("maximize", sendMaximizedState);
  mainWindow.on("unmaximize", sendMaximizedState);
  mainWindow.on("restore", sendMaximizedState);
  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    console.error("Renderer failed to load", { errorCode, errorDescription, validatedURL });
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error("Renderer process gone", details);
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    const indexPath = path.join(__dirname, "../dist/index.html");
    void mainWindow.loadFile(indexPath);
  }
}

app.whenReady().then(() => {
  // Secondary process already called app.quit() after failing the lock — do not create a window.
  if (!gotSingleInstanceLock) return;
  if (process.platform === "win32") {
    app.setAppUserModelId("com.gamemanager.desktop");
  }
  setupDownloadTracking();
  createWindow();
});

app.on("activate", () => {
  if (!gotSingleInstanceLock) return;
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
    return;
  }
  focusMainWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

ipcMain.handle("window:minimize", () => mainWindow?.minimize());
ipcMain.handle("window:maximize", () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
  sendMaximizedState();
});
ipcMain.handle("window:is-maximized", () => Boolean(mainWindow?.isMaximized()));
ipcMain.handle("window:close", () => mainWindow?.close());
ipcMain.handle("device:get-info", () => ({
  hostname: os.hostname() || "Unknown PC",
  platform: platformLabel(process.platform)
}));
ipcMain.handle("app:get-version", () => app.getVersion());

type AppUpdateDownloadInput = {
  url: string;
  sha256: string;
  version: string;
  installerFileName: string;
  sizeBytes?: number;
  dropboxRev?: string | null;
};

type AppUpdateProgress = {
  state: "downloading" | "verifying" | "ready" | "cancelled" | "failed" | "handing_off";
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  filePath?: string;
  error?: string;
  details?: AppUpdateFailureDetails;
};

type AppUpdateFailureDetails = {
  code: string;
  message: string;
  installerFileName?: string;
  expectedSha256?: string;
  actualSha256?: string;
  expectedSize?: number;
  actualSize?: number;
};

type AppUpdateDownloadResult =
  | { ok: true; filePath: string }
  | { ok: false; error: AppUpdateFailureDetails };

class AppUpdateDownloadError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Omit<AppUpdateFailureDetails, "code" | "message"> = {}
  ) {
    super(message);
    this.name = "AppUpdateDownloadError";
  }

  toResult(): AppUpdateFailureDetails {
    return {
      code: this.code,
      message: this.message,
      ...this.details
    };
  }
}

let appUpdateAbort: AbortController | null = null;
let verifiedAppUpdatePath: string | null = null;
let verifiedAppUpdateMeta: { sha256: string; sizeBytes: number; version: string } | null = null;

function appUpdatesRoot(): string {
  const root = path.join(app.getPath("userData"), "Updates");
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function resolveUpdaterHelper(): { kind: "exe" | "cjs"; path: string } {
  const candidates: Array<{ kind: "exe" | "cjs"; path: string }> = [
    { kind: "exe", path: path.join(process.resourcesPath, "GameManagerUpdater.exe") },
    { kind: "cjs", path: path.join(process.resourcesPath, "GameManagerUpdater.cjs") },
    {
      kind: "exe",
      path: path.resolve(app.getAppPath(), "..", "..", "apps", "updater", "dist", "GameManagerUpdater.exe")
    },
    {
      kind: "cjs",
      path: path.resolve(app.getAppPath(), "..", "..", "apps", "updater", "dist", "GameManagerUpdater.cjs")
    },
    {
      kind: "cjs",
      path: path.resolve(__dirname, "..", "..", "..", "updater", "dist", "GameManagerUpdater.cjs")
    }
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate.path)) return candidate;
  }
  throw new Error("GameManagerUpdater helper was not found. Rebuild the desktop package.");
}

function sendAppUpdateProgress(update: AppUpdateProgress): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("app-update:progress", update);
}

function isAllowedInstallerUrl(urlString: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  return (
    host === "dl.dropboxusercontent.com" ||
    host.endsWith(".dropboxusercontent.com") ||
    host === "www.dropbox.com" ||
    host === "dropbox.com"
  );
}

function sanitizeInstallerFileName(name: string, version: string): string {
  const cleaned = String(name || "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .trim();
  if (cleaned.toLowerCase().endsWith(".exe")) return cleaned;
  return `Game-Manager-Setup-${version || "update"}.exe`;
}

async function sha256File(filePath: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest("hex");
}

/** Follow HTTPS redirects for Dropbox temp links using Node http(s), not Chromium fetch. */
function downloadHttpsToFile(
  urlString: string,
  destination: string,
  options: {
    signal: AbortSignal;
    maxRedirects?: number;
    onResponse?: (info: { statusCode: number; contentType: string; contentLength: number; finalUrl: string }) => void;
    onData?: (chunk: Buffer, receivedBytes: number) => void;
  }
): Promise<{ receivedBytes: number; sha256: string; finalUrl: string }> {
  const maxRedirects = options.maxRedirects ?? 5;

  return new Promise((resolve, reject) => {
    let settled = false;
    let redirectCount = 0;
    let activeReq: http.ClientRequest | null = null;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const onAbort = () => {
      activeReq?.destroy();
      fail(new Error("Update download cancelled."));
    };
    if (options.signal.aborted) {
      onAbort();
      return;
    }
    options.signal.addEventListener("abort", onAbort, { once: true });

    const start = (urlStringNext: string) => {
      let parsed: URL;
      try {
        parsed = new URL(urlStringNext);
      } catch {
        fail(new Error("Installer download URL is invalid."));
        return;
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        fail(new Error("Installer download URL must be HTTP(S)."));
        return;
      }
      const transport = parsed.protocol === "http:" ? http : https;
      if (!isAllowedInstallerUrl(parsed.toString())) {
        fail(new Error("Installer download redirected to an unexpected host."));
        return;
      }

      activeReq = transport.request(
        parsed,
        {
          method: "GET",
          headers: {
            "User-Agent": `GameManager/${app.getVersion()}`,
            "Accept-Encoding": "identity"
          },
          timeout: 600_000
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const location = res.headers.location;
          if (status >= 300 && status < 400 && location) {
            res.resume();
            if (redirectCount >= maxRedirects) {
              fail(new Error("Installer download exceeded redirect limit."));
              return;
            }
            redirectCount += 1;
            start(new URL(location, parsed).toString());
            return;
          }

          const contentType = String(res.headers["content-type"] || "");
          const contentLength = Number(res.headers["content-length"] || 0);

          if (status < 200 || status >= 300) {
            res.resume();
            fail(new Error(`Installer download failed (${status}).`));
            return;
          }
          if (/text\/html/i.test(contentType)) {
            res.resume();
            fail(new Error("Dropbox returned a web page instead of the installer."));
            return;
          }

          options.onResponse?.({
            statusCode: status,
            contentType,
            contentLength,
            finalUrl: parsed.toString()
          });

          const hash = crypto.createHash("sha256");
          let receivedBytes = 0;
          let firstChunkChecked = false;
          const writeStream = fs.createWriteStream(destination);

          const transform = new Transform({
            transform(chunk, _encoding, callback) {
              const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              if (!firstChunkChecked) {
                firstChunkChecked = true;
                const preview = buffer.subarray(0, Math.min(buffer.length, 256)).toString("utf8").trimStart().toLowerCase();
                if (preview.startsWith("<!doctype html") || preview.startsWith("<html")) {
                  callback(new Error("Dropbox returned a web page instead of the installer."));
                  return;
                }
              }
              receivedBytes += buffer.length;
              hash.update(buffer);
              options.onData?.(buffer, receivedBytes);
              callback(null, buffer);
            }
          });

          pipeline(res, transform, writeStream)
            .then(() => {
              if (settled) return;
              settled = true;
              options.signal.removeEventListener("abort", onAbort);
              resolve({
                receivedBytes,
                sha256: hash.digest("hex").toLowerCase(),
                finalUrl: parsed.toString()
              });
            })
            .catch((error) => {
              fail(error instanceof Error ? error : new Error("Installer download failed."));
            });
        }
      );

      activeReq.on("timeout", () => {
        activeReq?.destroy();
        fail(new Error("Installer download timed out."));
      });
      activeReq.on("error", (error) => {
        fail(error instanceof Error ? error : new Error("Installer download failed."));
      });
      activeReq.end();
    };

    start(urlString);
  });
}

async function downloadAppUpdate(input: AppUpdateDownloadInput): Promise<{ filePath: string }> {
  if (appUpdateAbort) {
    throw new Error("An update download is already in progress.");
  }
  if (!isAllowedInstallerUrl(input.url)) {
    throw new Error("Installer download URL is not an allowed Dropbox HTTPS link.");
  }
  const expectedSha = String(input.sha256 || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expectedSha)) {
    throw new Error("Installer checksum is missing or invalid.");
  }

  const fileName = sanitizeInstallerFileName(input.installerFileName, input.version);
  const expectedSize = Number(input.sizeBytes) > 0 ? Number(input.sizeBytes) : 0;
  const destination = path.join(appUpdatesRoot(), fileName);
  const partialPath = `${destination}.partial`;
  verifiedAppUpdatePath = null;
  verifiedAppUpdateMeta = null;
  appUpdateAbort = new AbortController();
  const { signal } = appUpdateAbort;

  try {
    if (fs.existsSync(partialPath)) await fs.promises.rm(partialPath, { force: true });
    if (fs.existsSync(destination)) await fs.promises.rm(destination, { force: true });

    let responseContentLength = 0;
    const totalBytesHint = expectedSize;
    const download = await downloadHttpsToFile(input.url, partialPath, {
      signal,
      onResponse: (info) => {
        responseContentLength = info.contentLength;
      },
      onData: (_chunk, receivedBytes) => {
        const totalBytes = totalBytesHint || responseContentLength;
        sendAppUpdateProgress({
          state: "downloading",
          receivedBytes,
          totalBytes,
          percent: totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0
        });
      }
    });

    if (signal.aborted) {
      throw new Error("Update download cancelled.");
    }
    if (expectedSize && download.receivedBytes !== expectedSize) {
      throw new AppUpdateDownloadError("SIZE_MISMATCH", "Installer download size did not match the published manifest.", {
        installerFileName: fileName,
        expectedSha256: expectedSha,
        expectedSize,
        actualSize: download.receivedBytes
      });
    }
    if (!expectedSize && responseContentLength > 0 && download.receivedBytes !== responseContentLength) {
      throw new AppUpdateDownloadError("SIZE_MISMATCH", "Installer download size did not match the server response.", {
        installerFileName: fileName,
        expectedSha256: expectedSha,
        expectedSize: responseContentLength,
        actualSize: download.receivedBytes
      });
    }

    sendAppUpdateProgress({
      state: "verifying",
      receivedBytes: download.receivedBytes,
      totalBytes: expectedSize || responseContentLength || download.receivedBytes,
      percent: 99
    });

    // Prefer the in-stream hash (same bytes written). Re-hash the file to catch on-disk modification.
    const fileSha = await sha256File(partialPath);
    const actualSha = download.sha256;
    if (fileSha !== actualSha) {
      await fs.promises.rm(partialPath, { force: true }).catch(() => undefined);
      throw new AppUpdateDownloadError(
        "CHECKSUM_MISMATCH",
        "Installer was modified on disk after download. The file was deleted and was not executed.",
        {
          installerFileName: fileName,
          expectedSha256: expectedSha,
          actualSha256: fileSha,
          expectedSize,
          actualSize: download.receivedBytes
        }
      );
    }
    if (actualSha !== expectedSha) {
      await fs.promises.rm(partialPath, { force: true }).catch(() => undefined);
      await fs.promises.rm(destination, { force: true }).catch(() => undefined);
      console.warn("[app-update] checksum mismatch", {
        installerFileName: fileName,
        expectedSize,
        actualSize: download.receivedBytes,
        expectedSha256: expectedSha,
        actualSha256: actualSha,
        dropboxRev: input.dropboxRev ?? null,
        finalUrlHost: (() => {
          try {
            return new URL(download.finalUrl).hostname;
          } catch {
            return null;
          }
        })()
      });
      throw new AppUpdateDownloadError(
        "CHECKSUM_MISMATCH",
        "Installer checksum did not match. The downloaded file was deleted and was not executed.",
        {
          installerFileName: fileName,
          expectedSha256: expectedSha,
          actualSha256: actualSha,
          expectedSize,
          actualSize: download.receivedBytes
        }
      );
    }

    await fs.promises.rename(partialPath, destination);
    verifiedAppUpdatePath = destination;
    verifiedAppUpdateMeta = {
      sha256: actualSha,
      sizeBytes: download.receivedBytes,
      version: String(input.version || "").trim()
    };
    sendAppUpdateProgress({
      state: "ready",
      receivedBytes: download.receivedBytes,
      totalBytes: expectedSize || responseContentLength || download.receivedBytes,
      percent: 100,
      filePath: destination
    });
    return { filePath: destination };
  } catch (error) {
    await fs.promises.rm(partialPath, { force: true }).catch(() => undefined);
    if (error instanceof AppUpdateDownloadError) {
      await fs.promises.rm(destination, { force: true }).catch(() => undefined);
    }
    const cancelled = signal.aborted || (error instanceof Error && /cancel/i.test(error.message));
    const mapped =
      error instanceof AppUpdateDownloadError
        ? error
        : /web page instead of the installer/i.test(error instanceof Error ? error.message : "")
          ? new AppUpdateDownloadError("HTML_RESPONSE", error instanceof Error ? error.message : String(error), {
              installerFileName: fileName,
              expectedSha256: expectedSha,
              expectedSize
            })
          : /download failed \(\d+\)/i.test(error instanceof Error ? error.message : "")
            ? new AppUpdateDownloadError("HTTP_STATUS", error instanceof Error ? error.message : String(error), {
                installerFileName: fileName,
                expectedSha256: expectedSha,
                expectedSize
              })
            : /unexpected host/i.test(error instanceof Error ? error.message : "")
              ? new AppUpdateDownloadError("REDIRECT_HOST", error instanceof Error ? error.message : String(error), {
                  installerFileName: fileName,
                  expectedSha256: expectedSha,
                  expectedSize
                })
              : null;
    const safeError = mapped
      ? mapped.toResult()
      : {
          code: cancelled ? "CANCELLED" : "DOWNLOAD_FAILED",
          message: error instanceof Error ? error.message : String(error),
          installerFileName: fileName,
          expectedSha256: expectedSha,
          expectedSize
        };
    sendAppUpdateProgress({
      state: cancelled ? "cancelled" : "failed",
      receivedBytes: 0,
      totalBytes: expectedSize || 0,
      percent: 0,
      error: cancelled ? undefined : safeError.message,
      details: cancelled ? undefined : safeError
    });
    if (mapped) throw mapped;
    throw error;
  } finally {
    appUpdateAbort = null;
  }
}

ipcMain.handle("app-update:download", async (_event, input: AppUpdateDownloadInput): Promise<AppUpdateDownloadResult> => {
  try {
    const result = await downloadAppUpdate({
      url: String(input?.url || "").trim(),
      sha256: String(input?.sha256 || "").trim(),
      version: String(input?.version || "").trim(),
      installerFileName: String(input?.installerFileName || "").trim(),
      sizeBytes: Number(input?.sizeBytes) || 0,
      dropboxRev: input?.dropboxRev ?? null
    });
    return { ok: true, filePath: result.filePath };
  } catch (error) {
    if (error instanceof AppUpdateDownloadError) {
      return { ok: false, error: error.toResult() };
    }
    return {
      ok: false,
      error: {
        code: "DOWNLOAD_FAILED",
        message: error instanceof Error ? error.message : String(error),
        installerFileName: String(input?.installerFileName || "").trim(),
        expectedSha256: String(input?.sha256 || "").trim().toLowerCase(),
        expectedSize: Number(input?.sizeBytes) || 0
      }
    };
  }
});

ipcMain.handle("app-update:cancel", async () => {
  if (!appUpdateAbort) return { cancelled: false };
  appUpdateAbort.abort();
  return { cancelled: true };
});

ipcMain.handle("app-update:install", async (_event, input?: { filePath?: string; allowBusy?: boolean }) => {
  if (activeDownloads.size > 0 && !input?.allowBusy) {
    throw new Error("Finish or cancel active game downloads before installing the update.");
  }
  const target = path.resolve(String(input?.filePath || verifiedAppUpdatePath || "").trim());
  if (!target || !fs.existsSync(target)) {
    throw new Error("Verified installer was not found. Download the update again.");
  }
  const updatesRoot = path.resolve(appUpdatesRoot());
  if (!target.startsWith(updatesRoot + path.sep)) {
    throw new Error("Installer path is outside the managed Updates folder.");
  }
  if (path.extname(target).toLowerCase() !== ".exe") {
    throw new Error("Installer must be an .exe file.");
  }
  if (verifiedAppUpdatePath && path.resolve(verifiedAppUpdatePath) !== target) {
    throw new Error("Installer has not been verified. Download the update again.");
  }
  if (!verifiedAppUpdateMeta) {
    throw new Error("Installer metadata missing. Download the update again.");
  }

  const helper = resolveUpdaterHelper();
  const relaunchPath = process.execPath;
  const iconCandidates = [
    path.join(process.resourcesPath, "icon.png"),
    path.join(process.resourcesPath, "icon.ico")
  ];
  const iconPath = iconCandidates.find((candidate) => fs.existsSync(candidate));
  const argv = formatUpdaterLaunchArgv({
    installerPath: target,
    sha256: verifiedAppUpdateMeta.sha256,
    installerSize: verifiedAppUpdateMeta.sizeBytes,
    relaunchPath,
    waitForPid: process.pid,
    updatesDir: updatesRoot,
    ...(iconPath ? { iconPath } : {})
  });

  sendAppUpdateProgress({
    state: "handing_off",
    receivedBytes: verifiedAppUpdateMeta.sizeBytes,
    totalBytes: verifiedAppUpdateMeta.sizeBytes,
    percent: 100,
    filePath: target
  });

  // Hand off to the dedicated updater; hide any console host. Never shell-run NSIS from the launcher.
  const child =
    helper.kind === "exe"
      ? spawn(helper.path, argv, { detached: true, stdio: "ignore", windowsHide: true })
      : spawn(process.execPath, [helper.path, ...argv], {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
        });
  child.unref();
  // Quit promptly so the Discord-style updater window owns the screen.
  setTimeout(() => {
    app.quit();
  }, 250);
  return { launched: true, filePath: target, helperPath: helper.path };
});

ipcMain.handle("download:start", (_event, input: StartDownloadInput) => {
  if (!mainWindow) {
    throw new Error("Main window is not ready.");
  }
  cancelledDownloadIds.delete(input.downloadId);
  // Replacing a cancelled/failed retry with the same downloadId must not keep a stale pending entry.
  clearPendingDownload(input.downloadId);
  pendingDownloads.set(input.url, input);
  mainWindow.webContents.downloadURL(input.url);
});
ipcMain.handle("download:cancel", async (_event, downloadId: string) => {
  cancelledDownloadIds.add(downloadId);
  clearPendingDownload(downloadId);
  const item = activeDownloads.get(downloadId);
  if (!item) {
    return { cancelled: false };
  }
  const savePath = item.getSavePath();
  item.cancel();
  // Wait briefly for Chromium to release the Windows file lock, then remove the partial.
  for (let attempt = 0; attempt < 20 && activeDownloads.has(downloadId); attempt += 1) {
    await sleep(50);
  }
  await removePartialDownloadFile(savePath);
  cancelledDownloadIds.delete(downloadId);
  return { cancelled: true };
});
ipcMain.handle("download:show-file", (_event, filePath: string) => {
  if (filePath) {
    shell.showItemInFolder(filePath);
  }
});

/** Best-effort delete of a completed/failed archive under the library Downloads folder (or legacy OS Downloads). */
ipcMain.handle("download:remove-file", async (_event, filePath: string) => {
  const target = path.resolve(String(filePath || "").trim());
  if (!target || !isManagedArchivePath(target)) {
    return { removed: false };
  }
  await removePartialDownloadFile(target);
  return { removed: true };
});

type ExtractInstallInput = {
  gameId: string;
  title?: string;
  archivePath: string;
  executableRelativePath: string;
};

type LaunchInstallInput = {
  installDirectory: string;
  executableRelativePath: string;
};

type VerifyInstallInput = {
  installDirectory: string;
  executableRelativePath: string;
};

const LIBRARY_FOLDER_NAME = "Game Manager Library";

/** Legacy install root (pre-managed-library). Still trusted for validation so old installs keep working. */
function installedGamesRoot(): string {
  return path.join(app.getPath("userData"), "installed-games");
}

function libraryConfigPath(): string {
  return path.join(app.getPath("userData"), "library-config.json");
}

/** Update-safe launcher metadata — lives in userData, never inside asar/release/build. */
function installedGamesDbPath(): string {
  return path.join(app.getPath("userData"), "installed-games.json");
}

function downloadHistoryDbPath(): string {
  return path.join(app.getPath("userData"), "download-history.json");
}

function clientStateDbPath(): string {
  return path.join(app.getPath("userData"), "client-state.json");
}

type PersistedInstallStatus = "downloading" | "extracting" | "installed" | "failed" | "needs_repair" | "uninstalling";

type PersistedInstalledGame = {
  gameId: string;
  title: string;
  installedVersion: string;
  hideVersion?: boolean;
  installDirectory: string;
  executableRelativePath: string;
  thumbnailUrl: string;
  sizeLabel: string;
  installedAt: string;
  lastPlayedAt?: string | null;
  status: PersistedInstallStatus;
  archivePath?: string;
  error?: string;
};

type RescanCatalogGame = {
  gameId: string;
  title: string;
  installedVersion?: string;
  hideVersion?: boolean;
  thumbnailUrl?: string;
  sizeLabel?: string;
  executableRelativePath: string;
};

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath: string, value: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(tempPath, filePath);
}

function normalizePersistedInstallStatus(status: unknown): PersistedInstallStatus {
  if (
    status === "downloading" ||
    status === "extracting" ||
    status === "installed" ||
    status === "failed" ||
    status === "needs_repair" ||
    status === "uninstalling"
  ) {
    return status;
  }
  return "failed";
}

function normalizePersistedInstalledGames(raw: unknown): PersistedInstalledGame[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Partial<PersistedInstalledGame> => Boolean(item && typeof item === "object"))
    .filter((item) => item.gameId && item.title)
    .map((item) => {
      const status = normalizePersistedInstallStatus(item.status);
      const base: PersistedInstalledGame = {
        gameId: String(item.gameId),
        title: String(item.title),
        installedVersion: String(item.installedVersion ?? ""),
        hideVersion: Boolean(item.hideVersion),
        installDirectory: String(item.installDirectory ?? ""),
        executableRelativePath: String(item.executableRelativePath ?? ""),
        thumbnailUrl: String(item.thumbnailUrl ?? ""),
        sizeLabel: String(item.sizeLabel ?? ""),
        installedAt: String(item.installedAt ?? new Date().toISOString()),
        lastPlayedAt: item.lastPlayedAt ?? null,
        status,
        archivePath: item.archivePath,
        error: item.error
      };
      // In-progress installs cannot survive an app restart when loaded from disk.
      if (status === "downloading" || status === "extracting" || status === "uninstalling") {
        return {
          ...base,
          status: "failed" as const,
          error: base.error || "The app closed before installation finished."
        };
      }
      return base;
    });
}

function readInstalledGamesDb(): PersistedInstalledGame[] {
  return normalizePersistedInstalledGames(readJsonFile<unknown>(installedGamesDbPath(), []));
}

function writeInstalledGamesDb(items: PersistedInstalledGame[]): void {
  writeJsonFile(installedGamesDbPath(), items);
}

function installLooksValid(installDirectory: string, executableRelativePath: string): boolean {
  try {
    if (!installDirectory || !executableRelativePath) return false;
    const root = path.resolve(installDirectory);
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return false;
    const resolvedRelative = findExecutableRelative(root, executableRelativePath);
    if (!resolvedRelative) return false;
    const absolute = path.resolve(root, resolvedRelative.replace(/\//g, path.sep));
    if (absolute !== root && !absolute.startsWith(root + path.sep)) return false;
    return fs.existsSync(absolute);
  } catch {
    return false;
  }
}

function candidateInstallDirectories(gameId: string, title: string): string[] {
  const libraryRoot = readLibraryRoot();
  const folderName = sanitizeFolderName(title || gameId, gameId);
  return [
    path.join(libraryRoot, folderName),
    path.join(installedGamesRoot(), gameId)
  ];
}

/**
 * Validate existing records and recover missing ones from the Game Manager Library.
 * Never deletes game folders. Never invents random .exe paths — only the catalog executable.
 */
function rescanInstalledGames(
  catalog: RescanCatalogGame[],
  existing: PersistedInstalledGame[]
): { games: PersistedInstalledGame[]; recoveredCount: number; removedInvalidCount: number } {
  const byId = new Map<string, PersistedInstalledGame>();
  let removedInvalidCount = 0;
  let recoveredCount = 0;

  for (const item of existing) {
    if (item.status === "installed") {
      const exePath = item.executableRelativePath;
      if (installLooksValid(item.installDirectory, exePath)) {
        const resolvedRelative =
          findExecutableRelative(item.installDirectory, exePath) || exePath.replace(/\\/g, "/");
        byId.set(item.gameId, {
          ...item,
          executableRelativePath: resolvedRelative,
          status: "installed",
          error: undefined
        });
      } else {
        // Metadata points at a missing install — drop the record only (never delete folders).
        removedInvalidCount += 1;
      }
      continue;
    }
    // Keep in-progress / failed rows from the live session so Rescan does not wipe them.
    byId.set(item.gameId, item);
  }

  for (const game of catalog) {
    const gameId = String(game.gameId || "").trim();
    const title = String(game.title || "").trim();
    const executableRelativePath = String(game.executableRelativePath || "").trim();
    if (!gameId || !title || !executableRelativePath) continue;

    const current = byId.get(gameId);
    if (current?.status === "installed") continue;
    if (current?.status === "downloading" || current?.status === "extracting" || current?.status === "uninstalling") {
      continue;
    }

    let recovered: PersistedInstalledGame | null = null;
    for (const candidate of candidateInstallDirectories(gameId, title)) {
      if (!fs.existsSync(candidate) || !fs.statSync(candidate).isDirectory()) continue;
      const resolvedRelative = findExecutableRelative(candidate, executableRelativePath);
      if (!resolvedRelative) continue;
      try {
        resolveUnderInstallDir(candidate, resolvedRelative);
      } catch {
        continue;
      }
      recovered = {
        gameId,
        title,
        installedVersion: String(game.installedVersion ?? ""),
        hideVersion: Boolean(game.hideVersion),
        installDirectory: candidate,
        executableRelativePath: resolvedRelative,
        thumbnailUrl: String(game.thumbnailUrl ?? ""),
        sizeLabel: String(game.sizeLabel ?? ""),
        installedAt: current?.installedAt || new Date().toISOString(),
        lastPlayedAt: current?.lastPlayedAt ?? null,
        status: "installed",
        error: undefined
      };
      break;
    }

    if (recovered) {
      byId.set(gameId, recovered);
      recoveredCount += 1;
    }
  }

  const games = Array.from(byId.values());
  writeInstalledGamesDb(games);
  return { games, recoveredCount, removedInvalidCount };
}

/** Default managed library folder — a real, user-visible folder, never a drive root. */
function defaultLibraryRoot(): string {
  return path.join(app.getPath("documents"), LIBRARY_FOLDER_NAME);
}

function readLibraryRoot(): string {
  try {
    const raw = fs.readFileSync(libraryConfigPath(), "utf8");
    const parsed = JSON.parse(raw) as { libraryRoot?: unknown };
    if (typeof parsed.libraryRoot === "string" && parsed.libraryRoot.trim()) {
      return path.resolve(parsed.libraryRoot.trim());
    }
  } catch {
    // Missing/corrupt config falls back to the default library root.
  }
  return defaultLibraryRoot();
}

function writeLibraryRoot(root: string): void {
  fs.writeFileSync(libraryConfigPath(), JSON.stringify({ libraryRoot: root }, null, 2), "utf8");
}

function ensureLibraryRoot(): string {
  const root = readLibraryRoot();
  fs.mkdirSync(root, { recursive: true });
  return root;
}

/**
 * Turn a drive/folder the user picked into a managed library path. Selecting `D:\` (or any
 * folder not already named "Game Manager Library") nests a "Game Manager Library" folder inside,
 * so games never dump straight into a drive root.
 */
function toManagedLibraryRoot(chosen: string): string {
  const resolved = path.resolve(chosen);
  if (path.basename(resolved).toLowerCase() === LIBRARY_FOLDER_NAME.toLowerCase()) {
    return resolved;
  }
  return path.join(resolved, LIBRARY_FOLDER_NAME);
}

function sanitizeFolderName(name: string, fallback: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim();
  return cleaned || fallback;
}

/** Managed roots we allow install operations to touch (current library + legacy folder). */
function managedRoots(): string[] {
  return [path.resolve(readLibraryRoot()), path.resolve(installedGamesRoot())];
}

function assertUnderManagedRoot(dir: string): string {
  const resolved = path.resolve(dir);
  const ok = managedRoots().some(
    (root) => resolved === root || resolved.startsWith(root + path.sep)
  );
  if (!ok) {
    throw new Error("Install folder is outside the managed games directory.");
  }
  return resolved;
}

function assertSafeRelativeExecutable(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, "/").trim();
  if (!normalized) {
    throw new Error("Executable path is missing.");
  }
  if (path.isAbsolute(normalized) || normalized.includes("..") || normalized.startsWith("/")) {
    throw new Error("Executable path must stay inside the install folder.");
  }
  if (!/\.exe$/i.test(normalized) && process.platform === "win32") {
    throw new Error("Executable path must point to a .exe file.");
  }
  return normalized.replace(/\//g, path.sep);
}

function resolveUnderInstallDir(installDirectory: string, relativePath: string): string {
  const root = assertUnderManagedRoot(installDirectory);
  const safeRelative = assertSafeRelativeExecutable(relativePath);
  const resolved = path.resolve(root, safeRelative);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error("Executable path escaped the install folder.");
  }
  return resolved;
}

/**
 * Many game zips wrap everything in a top-level folder (e.g. `Sonic Forces/Game.exe`), so the
 * owner-configured relative path may not match the extracted layout. Admin paths may also include
 * Explorer-style `Game.zip\...` prefixes. Try the exact path first, then path suffixes and
 * basename search. Returns the relative path (posix) that exists inside the install directory, or null.
 */
function findExecutableRelative(installDirectory: string, relativePath: string): string | null {
  const root = path.resolve(installDirectory);
  const candidates = new Set<string>();
  const normalized = stripArchiveNameFromExecutablePath(relativePath);
  if (normalized) candidates.add(normalized);
  const raw = relativePath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (raw) candidates.add(raw);

  // Also try every path suffix (Folder/Sub/Game.exe → Sub/Game.exe → Game.exe).
  for (const candidate of [...candidates]) {
    const parts = candidate.split("/").filter(Boolean);
    for (let i = 0; i < parts.length; i += 1) {
      candidates.add(parts.slice(i).join("/"));
    }
  }

  for (const safeRelative of candidates) {
    const exact = path.resolve(root, safeRelative.replace(/\//g, path.sep));
    if ((exact === root || exact.startsWith(root + path.sep)) && fs.existsSync(exact) && fs.statSync(exact).isFile()) {
      return path.relative(root, exact).split(path.sep).join("/");
    }
  }

  const targetName = path.basename(normalized || raw).toLowerCase();
  if (!targetName || !targetName.endsWith(".exe")) return null;

  const found = searchForFile(root, targetName, 10);
  if (found) {
    return path.relative(root, found).split(path.sep).join("/");
  }
  return null;
}

function searchForFile(dir: string, targetLowerName: string, depth: number): string | null {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  const subdirs: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile()) {
      if (entry.name.toLowerCase() === targetLowerName) return full;
    } else if (entry.isDirectory() && depth > 0) {
      subdirs.push(full);
    }
  }
  for (const sub of subdirs) {
    const hit = searchForFile(sub, targetLowerName, depth - 1);
    if (hit) return hit;
  }
  return null;
}

function listRelativeFilesByExtension(root: string, extension: string, depth = 20): string[] {
  const results: string[] = [];
  const visit = (dir: string, remainingDepth: number): void => {
    if (remainingDepth < 0) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full, remainingDepth - 1);
      } else if (entry.isFile() && path.extname(entry.name).toLowerCase() === extension) {
        results.push(path.relative(root, full).split(path.sep).join("/"));
      }
    }
  };
  visit(root, depth);
  return results.sort((left, right) => left.localeCompare(right));
}

function installExtractDebugPath(): string {
  return path.join(app.getPath("userData"), "install-last-extract-debug.json");
}

function writeInstallExtractDebug(payload: Record<string, unknown>): void {
  try {
    writeJsonFile(installExtractDebugPath(), {
      ...payload,
      writtenAt: new Date().toISOString()
    });
  } catch {
    // Best-effort diagnostics only.
  }
}

function listRelativeDirectoryTree(root: string, depth = 20): string[] {
  const results: string[] = [];
  const visit = (dir: string, remainingDepth: number): void => {
    if (remainingDepth < 0 || results.length >= 500) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const relative = path.relative(root, full).split(path.sep).join("/");
      results.push(entry.isDirectory() ? `${relative}/` : relative);
      if (entry.isDirectory()) visit(full, remainingDepth - 1);
      if (results.length >= 500) return;
    }
  };
  visit(root, depth);
  return results;
}

function directoryHasEntries(dir: string): boolean {
  try {
    return fs.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

function formatBytesShort(bytes: number): string {
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(1)} TB`;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${bytes} B`;
}

function findSevenZipExecutable(): string | null {
  const candidates = [
    process.env.SEVEN_ZIP_PATH,
    "C:\\Program Files\\7-Zip\\7z.exe",
    "C:\\Program Files (x86)\\7-Zip\\7z.exe"
  ].filter((value): value is string => Boolean(value && value.trim()));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

async function getFreeDiskBytes(targetPath: string): Promise<number | null> {
  try {
    const stats = await fs.promises.statfs(path.resolve(targetPath));
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

function assertInsideDestination(destination: string, targetPath: string): void {
  const root = path.resolve(destination);
  const resolved = path.resolve(targetPath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error("Archive entry escaped the install folder.");
  }
}

async function assertEnoughDiskSpace(destinationParent: string, requiredBytes: number): Promise<void> {
  const free = await getFreeDiskBytes(destinationParent);
  if (free == null) return;
  // Zip stays on disk until extract succeeds, so we need room for the unpacked game on top of the archive.
  if (free < requiredBytes) {
    throw new Error(
      `Not enough free space to extract this game. Need about ${formatBytesShort(requiredBytes)} free near ${destinationParent}, but only ${formatBytesShort(free)} is available. Free some disk space and try again.`
    );
  }
}

async function estimateUncompressedZipBytes(archivePath: string): Promise<number> {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const yauzl = require("yauzl") as typeof import("yauzl");
  return new Promise((resolve, reject) => {
    yauzl.open(archivePath, { lazyEntries: true, autoClose: true }, (openError, zipfile) => {
      if (openError || !zipfile) {
        reject(openError || new Error("Could not open zip to measure size."));
        return;
      }
      let total = 0;
      zipfile.readEntry();
      zipfile.on("entry", (entry) => {
        if (!/\/$/.test(entry.fileName)) {
          total += Number(entry.uncompressedSize) || 0;
        }
        zipfile.readEntry();
      });
      zipfile.on("end", () => resolve(total > 0 ? total : fs.statSync(archivePath).size));
      zipfile.on("error", reject);
    });
  });
}

async function extractZipWithSevenZip(archivePath: string, destination: string, sevenZipPath: string): Promise<void> {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execFileAsync = promisify(execFile);
  await fs.promises.mkdir(destination, { recursive: true });
  // -y assume Yes; -bsp0/-bso0 keep stdout quiet so huge archives don't fill buffers.
  await execFileAsync(sevenZipPath, ["x", archivePath, `-o${destination}`, "-y", "-bsp0", "-bso0"], {
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024
  });
}

async function extractZipWithTar(archivePath: string, destination: string): Promise<void> {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execFileAsync = promisify(execFile);
  await fs.promises.mkdir(destination, { recursive: true });
  await execFileAsync("tar.exe", ["-xf", archivePath, "-C", destination], {
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024
  });
}

/** Streaming ZIP64 extract — safe for multi-GB / ~200GB game archives (no Expand-Archive). */
async function extractZipWithYauzl(
  archivePath: string,
  destination: string,
  onProgress?: (phaseProgress: number | null) => void
): Promise<void> {
  const { createRequire } = await import("node:module");
  const { pipeline } = await import("node:stream/promises");
  const require = createRequire(import.meta.url);
  const yauzl = require("yauzl") as typeof import("yauzl");

  await fs.promises.mkdir(destination, { recursive: true });

  await new Promise<void>((resolve, reject) => {
    yauzl.open(archivePath, { lazyEntries: true, autoClose: true }, (openError, zipfile) => {
      if (openError || !zipfile) {
        reject(openError || new Error("Could not open the zip archive."));
        return;
      }

      let failed = false;
      let processedEntries = 0;
      const entryCount = zipfile.entryCount > 0 ? zipfile.entryCount : 0;
      onProgress?.(entryCount > 0 ? 0 : null);
      const fail = (error: Error): void => {
        if (failed) return;
        failed = true;
        try {
          zipfile.close();
        } catch {
          // Ignore.
        }
        reject(error);
      };

      zipfile.readEntry();
      zipfile.on("entry", (entry) => {
        if (failed) return;
        const relative = entry.fileName.replace(/^[/\\]+/, "");
        if (!relative || relative.includes("..")) {
          zipfile.readEntry();
          return;
        }

        const targetPath = path.join(destination, relative);
        try {
          assertInsideDestination(destination, targetPath);
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
          return;
        }

        if (/\/$/.test(entry.fileName)) {
          fs.promises
            .mkdir(targetPath, { recursive: true })
            .then(() => {
              processedEntries += 1;
              if (entryCount > 0) {
                onProgress?.(Math.min(100, Math.round((processedEntries / entryCount) * 100)));
              }
              zipfile.readEntry();
            })
            .catch((error) => fail(error instanceof Error ? error : new Error(String(error))));
          return;
        }

        fs.promises
          .mkdir(path.dirname(targetPath), { recursive: true })
          .then(
            () =>
              new Promise<void>((entryResolve, entryReject) => {
                zipfile.openReadStream(entry, (streamError, readStream) => {
                  if (streamError || !readStream) {
                    entryReject(streamError || new Error(`Could not read zip entry: ${entry.fileName}`));
                    return;
                  }
                  const writeStream = fs.createWriteStream(targetPath);
                  pipeline(readStream, writeStream).then(entryResolve).catch(entryReject);
                });
              })
          )
          .then(() => {
            processedEntries += 1;
            if (entryCount > 0) {
              onProgress?.(Math.min(100, Math.round((processedEntries / entryCount) * 100)));
            }
            zipfile.readEntry();
          })
          .catch((error) => fail(error instanceof Error ? error : new Error(String(error))));
      });

      zipfile.on("end", () => {
        if (!failed) resolve();
      });
      zipfile.on("error", (error) => fail(error instanceof Error ? error : new Error(String(error))));
    });
  });
}

/**
 * Large game zips (multi-GB to ~200GB / ZIP64): never use Expand-Archive.
 * Prefer 7-Zip when installed, then streaming yauzl (ZIP64), then Windows tar.
 */
async function extractZipArchive(
  archivePath: string,
  destination: string,
  onProgress?: (phaseProgress: number | null) => void
): Promise<void> {
  const ext = path.extname(archivePath).toLowerCase();
  if (ext !== ".zip") {
    throw new Error("Only .zip archives can be installed. Re-upload the game as a zip file.");
  }
  if (!fs.existsSync(archivePath)) {
    throw new Error("Downloaded archive was not found.");
  }
  const archiveBytes = fs.statSync(archivePath).size;
  if (archiveBytes < 1024) {
    throw new Error("Downloaded archive is empty or incomplete.");
  }

  let requiredBytes = Math.max(archiveBytes, Math.floor(archiveBytes * 1.05));
  try {
    const uncompressed = await estimateUncompressedZipBytes(archivePath);
    // Keep the zip until success, so require free space ≈ unpacked size (zip already occupies its own space).
    requiredBytes = Math.max(uncompressed, Math.floor(uncompressed * 1.02));
  } catch {
    // Fall back to archive size estimate when central directory can't be summed.
  }
  await assertEnoughDiskSpace(path.dirname(destination), requiredBytes);

  const sevenZipPath = findSevenZipExecutable();
  const attempts: Array<{ name: string; run: () => Promise<void> }> = [];
  if (sevenZipPath) {
    attempts.push({
      name: "7zip",
      run: () => {
        onProgress?.(null);
        return extractZipWithSevenZip(archivePath, destination, sevenZipPath);
      }
    });
  }
  attempts.push({
    name: "yauzl-zip64",
    run: () => extractZipWithYauzl(archivePath, destination, onProgress)
  });
  attempts.push({
    name: "tar",
    run: () => {
      onProgress?.(null);
      return extractZipWithTar(archivePath, destination);
    }
  });

  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      if (fs.existsSync(destination)) {
        await fs.promises.rm(destination, { recursive: true, force: true });
      }
      await attempt.run();
      if (directoryHasEntries(destination)) {
        return;
      }
      errors.push(`${attempt.name}: finished but destination stayed empty`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      errors.push(`${attempt.name}: ${detail}`);
    }
  }

  throw new Error(
    `Could not extract the game archive (${formatBytesShort(archiveBytes)}). ${errors.join(" | ")}`
  );
}

ipcMain.handle("install:extract", async (_event, input: ExtractInstallInput) => {
  const gameId = String(input.gameId || "").trim();
  const archivePath = String(input.archivePath || "").trim();
  const executableRelativePath = String(input.executableRelativePath || "").trim();
  const title = String(input.title || "").trim();
  if (!gameId || !archivePath || !executableRelativePath) {
    throw new Error("Install requires game id, archive path, and executable path.");
  }

  const libraryRoot = ensureLibraryRoot();
  const folderName = sanitizeFolderName(title || gameId, gameId);
  const installDirectory = path.join(libraryRoot, folderName);

  try {
    if (fs.existsSync(installDirectory)) {
      await fs.promises.rm(installDirectory, { recursive: true, force: true });
    }

    sendInstallExtractProgress({ gameId, phase: "validating", phaseProgress: null, detail: "Checking archive..." });
    await extractZipArchive(archivePath, installDirectory, (phaseProgress) => {
      sendInstallExtractProgress({
        gameId,
        phase: "extracting",
        phaseProgress,
        detail: phaseProgress == null ? "Unpacking files..." : undefined
      });
    });

    sendInstallExtractProgress({ gameId, phase: "installing", phaseProgress: null, detail: "Verifying executable..." });

    // Strip Explorer-style "Game.zip\..." prefix only, then resolve exactly once under extraction root.
    // Do not prepend install folder / Downloads / zip basename a second time, and do not fuzzy-search.
    const cleanedRelativeHint = stripArchiveNameFromExecutablePath(executableRelativePath);
    const configuredRelative = assertSafeRelativeExecutable(cleanedRelativeHint || executableRelativePath);
    const executableAbsolutePath = resolveUnderInstallDir(installDirectory, configuredRelative);
    const configuredRelativePosix = configuredRelative.replace(/\\/g, "/");

    if (!app.isPackaged) {
      console.log("[install:extract] extraction root:", installDirectory);
      console.log("[install:extract] extracted relative tree:", listRelativeDirectoryTree(installDirectory));
      console.log("[install:extract] configured executable (raw):", executableRelativePath.replace(/\\/g, "/"));
      console.log("[install:extract] configured executable (cleaned):", configuredRelativePosix);
      console.log("[install:extract] resolved executable:", executableAbsolutePath);
    }

    if (!fs.existsSync(executableAbsolutePath) || !fs.statSync(executableAbsolutePath).isFile()) {
      const extractedTree = listRelativeDirectoryTree(installDirectory);
      const executablesRelative = listRelativeFilesByExtension(installDirectory, ".exe");
      writeInstallExtractDebug({
        outcome: "executable-missing",
        gameId,
        title,
        extractionRoot: installDirectory,
        configuredExecutableRelativeRaw: executableRelativePath.replace(/\\/g, "/"),
        configuredExecutableRelative: configuredRelativePosix,
        resolvedExecutableAbsolute: executableAbsolutePath,
        extractedRelativeTree: extractedTree,
        executablesRelativeToExtractionRoot: executablesRelative,
        installFolderName: folderName,
        note:
          "Resolution is extractionRoot + cleaned relative path (zip/7z/rar filename prefix stripped if present). No fuzzy basename search."
      });
      if (!app.isPackaged) {
        console.error("[install:extract] configured executable was not found. Executables relative to extraction root:", executablesRelative);
      }
      throw new Error("The configured game executable was not found after extraction.");
    }

    await removePartialDownloadFile(archivePath);

    return {
      installDirectory,
      executableAbsolutePath,
      executableRelativePath: configuredRelativePosix
    };
  } catch (error) {
    if (fs.existsSync(installDirectory)) {
      let resolvedExecutableAbsolute: string | undefined;
      let cleanedRelative: string | undefined;
      try {
        cleanedRelative = stripArchiveNameFromExecutablePath(executableRelativePath);
        resolvedExecutableAbsolute = resolveUnderInstallDir(
          installDirectory,
          assertSafeRelativeExecutable(cleanedRelative || executableRelativePath)
        );
      } catch {
        resolvedExecutableAbsolute = undefined;
      }
      writeInstallExtractDebug({
        outcome: "failed",
        gameId,
        title,
        extractionRoot: installDirectory,
        configuredExecutableRelativeRaw: executableRelativePath.replace(/\\/g, "/"),
        configuredExecutableRelative: (cleanedRelative || executableRelativePath).replace(/\\/g, "/"),
        resolvedExecutableAbsolute,
        extractedRelativeTree: listRelativeDirectoryTree(installDirectory),
        executablesRelativeToExtractionRoot: listRelativeFilesByExtension(installDirectory, ".exe"),
        installFolderName: folderName,
        error: error instanceof Error ? error.message : String(error)
      });
    }
    // Failed attempts must not leave a partial library folder or orphaned archive for the next retry.
    await fs.promises.rm(installDirectory, { recursive: true, force: true }).catch(() => undefined);
    await removePartialDownloadFile(archivePath);
    throw error;
  }
});

ipcMain.handle("install:launch", async (_event, input: LaunchInstallInput) => {
  const installDirectory = String(input.installDirectory || "").trim();
  const executableRelativePath = String(input.executableRelativePath || "").trim();
  const executableAbsolutePath = resolveUnderInstallDir(installDirectory, executableRelativePath);
  if (!fs.existsSync(executableAbsolutePath)) {
    throw new Error("Game executable is missing. Re-validate or reinstall from Library.");
  }
  const result = await shell.openPath(executableAbsolutePath);
  if (result) {
    throw new Error(result);
  }
  return { launched: true, executableAbsolutePath };
});

ipcMain.handle("install:open-folder", (_event, installDirectory: string) => {
  const root = assertUnderManagedRoot(String(installDirectory || ""));
  if (!fs.existsSync(root)) {
    throw new Error("Install folder was not found.");
  }
  shell.openPath(root);
});

ipcMain.handle("install:uninstall", async (_event, installDirectory: string) => {
  const root = assertUnderManagedRoot(String(installDirectory || ""));
  if (fs.existsSync(root)) {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
  return { removed: true };
});

ipcMain.handle("library:get-location", () => {
  return { libraryRoot: readLibraryRoot() };
});

ipcMain.handle("library:open-location", async () => {
  const root = ensureLibraryRoot();
  const result = await shell.openPath(root);
  if (result) {
    throw new Error(result);
  }
  return { libraryRoot: root };
});

ipcMain.handle("library:choose-location", async () => {
  const current = readLibraryRoot();
  const result = await dialog.showOpenDialog({
    title: "Choose a folder or drive for your game library",
    defaultPath: current,
    properties: ["openDirectory", "createDirectory"],
    buttonLabel: "Use this location"
  });
  if (result.canceled || !result.filePaths.length) {
    return { libraryRoot: current, changed: false };
  }
  const managed = toManagedLibraryRoot(result.filePaths[0]);
  fs.mkdirSync(managed, { recursive: true });
  writeLibraryRoot(managed);
  return { libraryRoot: managed, changed: true };
});

ipcMain.handle("persist:get-installed-games", () => {
  return readInstalledGamesDb();
});

ipcMain.handle("persist:set-installed-games", (_event, items: unknown) => {
  // Preserve live downloading/extracting rows; only disk-read collapses them to failed.
  const next = Array.isArray(items)
    ? (items as PersistedInstalledGame[])
        .filter((item) => item && item.gameId && item.title)
        .map((item) => ({
          gameId: String(item.gameId),
          title: String(item.title),
          installedVersion: String(item.installedVersion ?? ""),
          hideVersion: Boolean(item.hideVersion),
          installDirectory: String(item.installDirectory ?? ""),
          executableRelativePath: String(item.executableRelativePath ?? ""),
          thumbnailUrl: String(item.thumbnailUrl ?? ""),
          sizeLabel: String(item.sizeLabel ?? ""),
          installedAt: String(item.installedAt ?? new Date().toISOString()),
          lastPlayedAt: item.lastPlayedAt ?? null,
          status: normalizePersistedInstallStatus(item.status),
          archivePath: item.archivePath,
          error: item.error
        }))
    : [];
  writeInstalledGamesDb(next);
  return { ok: true };
});

ipcMain.handle("persist:get-download-history", () => {
  return readJsonFile<unknown[]>(downloadHistoryDbPath(), []);
});

ipcMain.handle("persist:set-download-history", (_event, items: unknown) => {
  writeJsonFile(downloadHistoryDbPath(), Array.isArray(items) ? items : []);
  return { ok: true };
});

ipcMain.handle("persist:get-client-state", () => {
  return readJsonFile<Record<string, unknown> | null>(clientStateDbPath(), null);
});

ipcMain.handle("persist:set-client-state", (_event, state: unknown) => {
  if (state && typeof state === "object") {
    writeJsonFile(clientStateDbPath(), state);
  } else {
    try {
      if (fs.existsSync(clientStateDbPath())) fs.unlinkSync(clientStateDbPath());
    } catch {
      // Best-effort clear.
    }
  }
  return { ok: true };
});

ipcMain.handle(
  "install:rescan",
  (
    _event,
    input: {
      catalog?: RescanCatalogGame[];
      existing?: PersistedInstalledGame[];
    } = {}
  ) => {
    const catalog = Array.isArray(input.catalog) ? input.catalog : [];
    const existing = Array.isArray(input.existing)
      ? input.existing
          .filter((item) => item && item.gameId && item.title)
          .map((item) => ({
            gameId: String(item.gameId),
            title: String(item.title),
            installedVersion: String(item.installedVersion ?? ""),
            hideVersion: Boolean(item.hideVersion),
            installDirectory: String(item.installDirectory ?? ""),
            executableRelativePath: String(item.executableRelativePath ?? ""),
            thumbnailUrl: String(item.thumbnailUrl ?? ""),
            sizeLabel: String(item.sizeLabel ?? ""),
            installedAt: String(item.installedAt ?? new Date().toISOString()),
            lastPlayedAt: item.lastPlayedAt ?? null,
            status: normalizePersistedInstallStatus(item.status),
            archivePath: item.archivePath,
            error: item.error
          }))
      : readInstalledGamesDb();
    return rescanInstalledGames(catalog, existing);
  }
);

ipcMain.handle("install:verify", (_event, input: VerifyInstallInput) => {
  const installDirectory = String(input.installDirectory || "").trim();
  const executableRelativePath = String(input.executableRelativePath || "").trim();
  try {
    const root = assertUnderManagedRoot(installDirectory);
    const cleaned = stripArchiveNameFromExecutablePath(executableRelativePath);
    const resolvedRelative =
      findExecutableRelative(root, cleaned || executableRelativePath) ||
      (cleaned ? assertSafeRelativeExecutable(cleaned).replace(/\\/g, "/") : null);
    if (!resolvedRelative) {
      return { ok: false, error: "Game executable was not found. You can Re-validate again or Reinstall." };
    }
    const executableAbsolutePath = resolveUnderInstallDir(root, resolvedRelative);
    const ok = fs.existsSync(executableAbsolutePath) && fs.statSync(executableAbsolutePath).isFile();
    return {
      ok,
      executableAbsolutePath: ok ? executableAbsolutePath : undefined,
      executableRelativePath: ok ? resolvedRelative : undefined,
      error: ok ? undefined : "Game executable was not found. You can Re-validate again or Reinstall."
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Verification failed." };
  }
});
