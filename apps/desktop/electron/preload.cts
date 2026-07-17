import { contextBridge, ipcRenderer } from "electron";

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
  status: "downloading" | "extracting" | "installed" | "failed" | "needs_repair" | "uninstalling";
  archivePath?: string;
  error?: string;
};

contextBridge.exposeInMainWorld("gameManager", {
  platform: process.platform,
  getDeviceInfo: () => ipcRenderer.invoke("device:get-info") as Promise<{ hostname: string; platform: string }>,
  minimize: () => ipcRenderer.invoke("window:minimize"),
  maximize: () => ipcRenderer.invoke("window:maximize"),
  isMaximized: () => ipcRenderer.invoke("window:is-maximized"),
  onMaximizedChange: (callback: (isMaximized: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, isMaximized: boolean) => callback(isMaximized);
    ipcRenderer.on("window:maximized-change", listener);
    return () => ipcRenderer.removeListener("window:maximized-change", listener);
  },
  close: () => ipcRenderer.invoke("window:close"),
  getAppVersion: () => ipcRenderer.invoke("app:get-version") as Promise<string>,
  downloadAppUpdate: (input: {
    url: string;
    sha256: string;
    version: string;
    installerFileName: string;
    sizeBytes?: number;
    dropboxRev?: string | null;
  }) =>
    ipcRenderer.invoke("app-update:download", input) as Promise<
      | { ok: true; filePath: string }
      | {
          ok: false;
          error: {
            code: string;
            message: string;
            installerFileName?: string;
            expectedSha256?: string;
            actualSha256?: string;
            expectedSize?: number;
            actualSize?: number;
          };
        }
    >,
  cancelAppUpdate: () => ipcRenderer.invoke("app-update:cancel") as Promise<{ cancelled: boolean }>,
  installAppUpdate: (input?: { filePath?: string }) =>
    ipcRenderer.invoke("app-update:install", input) as Promise<{ launched: boolean; filePath: string }>,
  onAppUpdateProgress: (
    callback: (update: {
      state: "downloading" | "verifying" | "ready" | "cancelled" | "failed";
      receivedBytes: number;
      totalBytes: number;
      percent: number;
      filePath?: string;
      error?: string;
      details?: {
        code: string;
        message: string;
        installerFileName?: string;
        expectedSha256?: string;
        actualSha256?: string;
        expectedSize?: number;
        actualSize?: number;
      };
    }) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      update: {
        state: "downloading" | "verifying" | "ready" | "cancelled" | "failed";
        receivedBytes: number;
        totalBytes: number;
        percent: number;
        filePath?: string;
        error?: string;
        details?: {
          code: string;
          message: string;
          installerFileName?: string;
          expectedSha256?: string;
          actualSha256?: string;
          expectedSize?: number;
          actualSize?: number;
        };
      }
    ) => callback(update);
    ipcRenderer.on("app-update:progress", listener);
    return () => ipcRenderer.removeListener("app-update:progress", listener);
  },
  startDownload: (input: { downloadId: string; url: string; title: string }) => ipcRenderer.invoke("download:start", input),
  cancelDownload: (downloadId: string) => ipcRenderer.invoke("download:cancel", downloadId),
  showDownloadedFile: (filePath: string) => ipcRenderer.invoke("download:show-file", filePath),
  removeDownloadedFile: (filePath: string) =>
    ipcRenderer.invoke("download:remove-file", filePath) as Promise<{ removed: boolean }>,
  onDownloadUpdated: (callback: (update: DownloadUpdate) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, update: DownloadUpdate) => callback(update);
    ipcRenderer.on("download:updated", listener);
    return () => ipcRenderer.removeListener("download:updated", listener);
  },
  extractInstall: (input: { gameId: string; title?: string; archivePath: string; executableRelativePath: string }) =>
    ipcRenderer.invoke("install:extract", input) as Promise<{
      installDirectory: string;
      executableAbsolutePath: string;
      executableRelativePath: string;
    }>,
  onInstallExtractProgress: (
    callback: (update: {
      gameId: string;
      phase: "validating" | "extracting" | "installing";
      phaseProgress: number | null;
      detail?: string;
    }) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      update: {
        gameId: string;
        phase: "validating" | "extracting" | "installing";
        phaseProgress: number | null;
        detail?: string;
      }
    ) => callback(update);
    ipcRenderer.on("install:extract-progress", listener);
    return () => ipcRenderer.removeListener("install:extract-progress", listener);
  },
  launchInstall: (input: { installDirectory: string; executableRelativePath: string }) =>
    ipcRenderer.invoke("install:launch", input) as Promise<{ launched: boolean; executableAbsolutePath: string }>,
  openInstallFolder: (installDirectory: string) => ipcRenderer.invoke("install:open-folder", installDirectory),
  uninstallInstall: (installDirectory: string) =>
    ipcRenderer.invoke("install:uninstall", installDirectory) as Promise<{ removed: boolean }>,
  verifyInstall: (input: { installDirectory: string; executableRelativePath: string }) =>
    ipcRenderer.invoke("install:verify", input) as Promise<{ ok: boolean; executableAbsolutePath?: string; error?: string }>,
  getLibraryLocation: () => ipcRenderer.invoke("library:get-location") as Promise<{ libraryRoot: string }>,
  openLibraryLocation: () => ipcRenderer.invoke("library:open-location") as Promise<{ libraryRoot: string }>,
  chooseLibraryLocation: () =>
    ipcRenderer.invoke("library:choose-location") as Promise<{ libraryRoot: string; changed: boolean }>,
  getInstalledGames: () => ipcRenderer.invoke("persist:get-installed-games") as Promise<PersistedInstalledGame[]>,
  setInstalledGames: (items: PersistedInstalledGame[]) =>
    ipcRenderer.invoke("persist:set-installed-games", items) as Promise<{ ok: boolean }>,
  getDownloadHistory: () => ipcRenderer.invoke("persist:get-download-history") as Promise<unknown[]>,
  setDownloadHistory: (items: unknown[]) =>
    ipcRenderer.invoke("persist:set-download-history", items) as Promise<{ ok: boolean }>,
  getClientState: () => ipcRenderer.invoke("persist:get-client-state") as Promise<Record<string, unknown> | null>,
  setClientState: (state: Record<string, unknown> | null) =>
    ipcRenderer.invoke("persist:set-client-state", state) as Promise<{ ok: boolean }>,
  rescanInstalledGames: (input: {
    catalog: Array<{
      gameId: string;
      title: string;
      installedVersion?: string;
      hideVersion?: boolean;
      thumbnailUrl?: string;
      sizeLabel?: string;
      executableRelativePath: string;
    }>;
    existing: PersistedInstalledGame[];
  }) =>
    ipcRenderer.invoke("install:rescan", input) as Promise<{
      games: PersistedInstalledGame[];
      recoveredCount: number;
      removedInvalidCount: number;
    }>
});
