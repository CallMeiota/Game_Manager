/// <reference types="vite/client" />

type ElectronDownloadUpdate = {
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

type ElectronExtractResult = {
  installDirectory: string;
  executableAbsolutePath: string;
  executableRelativePath: string;
};

type ElectronInstalledGame = {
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

type ElectronRescanCatalogGame = {
  gameId: string;
  title: string;
  installedVersion?: string;
  hideVersion?: boolean;
  thumbnailUrl?: string;
  sizeLabel?: string;
  executableRelativePath: string;
};

interface Window {
  gameManager: {
    platform: string;
    getDeviceInfo: () => Promise<{ hostname: string; platform: string }>;
    minimize: () => Promise<void>;
    maximize: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    onMaximizedChange: (callback: (isMaximized: boolean) => void) => () => void;
    close: () => Promise<void>;
    getAppVersion: () => Promise<string>;
    downloadAppUpdate: (input: {
      url: string;
      sha256: string;
      version: string;
      installerFileName: string;
      sizeBytes?: number;
      dropboxRev?: string | null;
    }) => Promise<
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
    >;
    cancelAppUpdate: () => Promise<{ cancelled: boolean }>;
    installAppUpdate: (input?: { filePath?: string }) => Promise<{ launched: boolean; filePath: string }>;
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
    ) => () => void;
    startDownload: (input: { downloadId: string; url: string; title: string }) => Promise<void>;
    cancelDownload: (downloadId: string) => Promise<void>;
    showDownloadedFile: (filePath: string) => Promise<void>;
    removeDownloadedFile: (filePath: string) => Promise<{ removed: boolean }>;
    onDownloadUpdated: (callback: (update: ElectronDownloadUpdate) => void) => () => void;
    onInstallExtractProgress: (
      callback: (update: {
        gameId: string;
        phase: "validating" | "extracting" | "installing";
        phaseProgress: number | null;
        detail?: string;
      }) => void
    ) => () => void;
    extractInstall: (input: {
      gameId: string;
      title?: string;
      archivePath: string;
      executableRelativePath: string;
    }) => Promise<ElectronExtractResult>;
    launchInstall: (input: {
      installDirectory: string;
      executableRelativePath: string;
    }) => Promise<{ launched: boolean; executableAbsolutePath: string }>;
    openInstallFolder: (installDirectory: string) => Promise<void>;
    uninstallInstall: (installDirectory: string) => Promise<{ removed: boolean }>;
    verifyInstall: (input: {
      installDirectory: string;
      executableRelativePath: string;
    }) => Promise<{
      ok: boolean;
      executableAbsolutePath?: string;
      executableRelativePath?: string;
      error?: string;
    }>;
    getLibraryLocation: () => Promise<{ libraryRoot: string }>;
    openLibraryLocation: () => Promise<{ libraryRoot: string }>;
    chooseLibraryLocation: () => Promise<{ libraryRoot: string; changed: boolean }>;
    getInstalledGames: () => Promise<ElectronInstalledGame[]>;
    setInstalledGames: (items: ElectronInstalledGame[]) => Promise<{ ok: boolean }>;
    getDownloadHistory: () => Promise<unknown[]>;
    setDownloadHistory: (items: unknown[]) => Promise<{ ok: boolean }>;
    getClientState: () => Promise<Record<string, unknown> | null>;
    setClientState: (state: Record<string, unknown> | null) => Promise<{ ok: boolean }>;
    rescanInstalledGames: (input: {
      catalog: ElectronRescanCatalogGame[];
      existing: ElectronInstalledGame[];
    }) => Promise<{
      games: ElectronInstalledGame[];
      recoveredCount: number;
      removedInvalidCount: number;
    }>;
  };
}
