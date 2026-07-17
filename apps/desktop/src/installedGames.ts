export type InstallStatus = "downloading" | "extracting" | "installed" | "failed" | "needs_repair" | "uninstalling";

export type InstalledGame = {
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
  status: InstallStatus;
  archivePath?: string;
  error?: string;
};

/** Legacy renderer key — migrated once into Electron userData `installed-games.json`. */
const LEGACY_STORAGE_KEY = "installedGames";

export function normalizeInstalledGames(raw: unknown, options?: { collapseInProgress?: boolean }): InstalledGame[] {
  if (!Array.isArray(raw)) return [];
  const collapseInProgress = options?.collapseInProgress !== false;
  return raw
    .filter((item): item is Partial<InstalledGame> => Boolean(item && typeof item === "object"))
    .filter((item) => item.gameId && item.title)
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
      status: normalizeInstallStatus(item.status),
      archivePath: item.archivePath,
      error: item.error
    }))
    .map((item) => {
      if (
        collapseInProgress &&
        (item.status === "downloading" || item.status === "extracting" || item.status === "uninstalling")
      ) {
        return {
          ...item,
          status: "failed" as const,
          error: item.error || "The app closed before installation finished."
        };
      }
      return item;
    });
}

/** One-time migration source when userData has no installed-games.json yet. */
export function loadLegacyInstalledGamesFromLocalStorage(): InstalledGame[] {
  try {
    return normalizeInstalledGames(JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY) || "[]"));
  } catch {
    return [];
  }
}

export function clearLegacyInstalledGamesLocalStorage(): void {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Ignore.
  }
}

function normalizeInstallStatus(status: unknown): InstallStatus {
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

export function upsertInstalledGame(items: InstalledGame[], next: InstalledGame): InstalledGame[] {
  const without = items.filter((item) => item.gameId !== next.gameId);
  return [next, ...without];
}

export function removeInstalledGame(items: InstalledGame[], gameId: string): InstalledGame[] {
  return items.filter((item) => item.gameId !== gameId);
}
