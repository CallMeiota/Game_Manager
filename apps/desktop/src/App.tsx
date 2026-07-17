import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { PublicGame } from "@game-manager/shared";
import {
  activate,
  checkAppUpdate,
  fetchGames,
  getDownloadLink,
  hydrateClientState,
  loadClientState,
  requestAppUpdateDownload,
  saveClientState,
  type ClientState
} from "./api";
import {
  clearLegacyInstalledGamesLocalStorage,
  loadLegacyInstalledGamesFromLocalStorage,
  normalizeInstalledGames,
  removeInstalledGame,
  upsertInstalledGame,
  type InstalledGame
} from "./installedGames";
import {
  buildInstallProgress,
  installMetaLine,
  installProgressFromDownload,
  phaseLabel,
  type InstallProgressState
} from "./installProgress";
import "./styles.css";

type LoadState = "idle" | "loading" | "error";
type ConnectionState = "checking" | "online" | "offline";
type LauncherView = "store" | "library" | "downloads" | "settings";
type AppUpdateUiState =
  | "idle"
  | "checking"
  | "up_to_date"
  | "available"
  | "downloading"
  | "verifying"
  | "ready"
  | "failed";
type DownloadStatus =
  | "preparing"
  | "downloading"
  | "extracting"
  | "completed"
  | "failed"
  | "cancelled";
type DownloadHistoryItem = {
  id: string;
  attemptId: string;
  gameId: string;
  title: string;
  version: string;
  sizeLabel: string;
  createdAt: string;
  updatedAt: string;
  status: DownloadStatus;
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  bytesPerSecond: number;
  estimatedSecondsRemaining: number | null;
  filePath?: string;
  error?: string;
};

const ACTIVE_DOWNLOAD_STATUSES = new Set<DownloadStatus>(["preparing", "downloading", "extracting"]);
const TERMINAL_DOWNLOAD_STATUSES = new Set<DownloadStatus>(["completed", "failed", "cancelled"]);
const DOWNLOAD_HISTORY_LIMIT = 30;
/** Store Load More + Library page size — matches a typical multi-column card grid. */
const GAMES_PAGE_SIZE = 20;
/** Featured banner rotates through the top catalog entries. */
const FEATURED_POOL_SIZE = 8;
const FEATURED_ROTATE_MS = 12000;

function compareTitles(left: string, right: string): number {
  return left.localeCompare(right, undefined, { sensitivity: "base", numeric: true });
}

function cssBackgroundUrl(url: string): string {
  return `url("${String(url || "").replace(/\\/g, "/").replace(/"/g, '\\"')}")`;
}

/** One stable Downloads-row / Electron downloadId per game — retries replace, never duplicate. */
function stableDownloadId(gameId: string): string {
  return gameId;
}

function newDownloadAttemptId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isActiveDownloadStatus(status: DownloadStatus): boolean {
  return ACTIVE_DOWNLOAD_STATUSES.has(status);
}

function isTerminalDownloadStatus(status: DownloadStatus): boolean {
  return TERMINAL_DOWNLOAD_STATUSES.has(status);
}

/** At most one history row per gameId (active beats terminal; then newest updatedAt). */
function collapseDownloadHistoryByGame(items: DownloadHistoryItem[]): DownloadHistoryItem[] {
  const byGame = new Map<string, DownloadHistoryItem>();
  for (const item of items) {
    const normalized: DownloadHistoryItem = {
      ...item,
      id: stableDownloadId(item.gameId),
      attemptId: item.attemptId || item.id
    };
    const existing = byGame.get(normalized.gameId);
    if (!existing) {
      byGame.set(normalized.gameId, normalized);
      continue;
    }
    const existingActive = isActiveDownloadStatus(existing.status);
    const nextActive = isActiveDownloadStatus(normalized.status);
    if (nextActive && !existingActive) {
      byGame.set(normalized.gameId, normalized);
      continue;
    }
    if (nextActive === existingActive && Date.parse(normalized.updatedAt) >= Date.parse(existing.updatedAt)) {
      byGame.set(normalized.gameId, normalized);
    }
  }
  return [...byGame.values()];
}

/** Keep all active downloads; cap finished history separately so Clear History never touches in-flight work. */
function trimDownloadList(items: DownloadHistoryItem[]): DownloadHistoryItem[] {
  const collapsed = collapseDownloadHistoryByGame(items);
  const active = collapsed.filter((item) => isActiveDownloadStatus(item.status));
  const history = collapsed
    .filter((item) => isTerminalDownloadStatus(item.status))
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
    .slice(0, DOWNLOAD_HISTORY_LIMIT);
  return [...active, ...history];
}

export function App() {
  const [client, setClient] = useState<ClientState>(() => loadClientState());
  const [games, setGames] = useState<PublicGame[]>([]);
  const [query, setQuery] = useState("");
  const [libraryQuery, setLibraryQuery] = useState("");
  const [status, setStatus] = useState<LoadState>("idle");
  const [connection, setConnection] = useState<ConnectionState>("checking");
  const [message, setMessage] = useState("");
  const [activationCode, setActivationCode] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [shakeActivation, setShakeActivation] = useState(false);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<LauncherView>("store");
  const [isMaximized, setIsMaximized] = useState(false);
  const [downloadHistory, setDownloadHistory] = useState<DownloadHistoryItem[]>([]);
  const [installedGames, setInstalledGames] = useState<InstalledGame[]>([]);
  const [libraryLocation, setLibraryLocation] = useState<string>("");
  const [libraryFocusGameId, setLibraryFocusGameId] = useState<string | null>(null);
  const [persistReady, setPersistReady] = useState(false);
  const [storeVisibleCount, setStoreVisibleCount] = useState(GAMES_PAGE_SIZE);
  const [libraryPage, setLibraryPage] = useState(1);
  const [appVersion, setAppVersion] = useState("0.0.0");
  const [updateUiState, setUpdateUiState] = useState<AppUpdateUiState>("idle");
  const [updateLatestVersion, setUpdateLatestVersion] = useState<string | null>(null);
  const [updateNotes, setUpdateNotes] = useState<string | null>(null);
  const [updateSha256, setUpdateSha256] = useState<string | null>(null);
  const [updateInstallerName, setUpdateInstallerName] = useState<string | null>(null);
  const [updateSizeBytes, setUpdateSizeBytes] = useState<number | null>(null);
  const [updateDropboxRev, setUpdateDropboxRev] = useState<string | null>(null);
  const [updatePercent, setUpdatePercent] = useState(0);
  const [updateFilePath, setUpdateFilePath] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState("");
  const [downloadMiniCollapsed, setDownloadMiniCollapsed] = useState(false);
  const abortedDownloadIdsRef = useRef(new Set<string>());
  const gamesRef = useRef(games);
  const downloadHistoryRef = useRef(downloadHistory);
  const installedGamesRef = useRef(installedGames);
  const extractingIdsRef = useRef(new Set<string>());
  /** Game id holding the single install slot (set sync before any await; cleared on terminal). */
  const exclusiveInstallGameIdRef = useRef<string | null>(null);
  const [installProgressByGameId, setInstallProgressByGameId] = useState<Record<string, InstallProgressState>>({});
  const libraryGridTopRef = useRef<HTMLDivElement | null>(null);

  gamesRef.current = games;
  downloadHistoryRef.current = downloadHistory;
  installedGamesRef.current = installedGames;

  function releaseExclusiveInstall(gameId: string) {
    if (exclusiveInstallGameIdRef.current === gameId) {
      exclusiveInstallGameIdRef.current = null;
    }
  }

  // Banner messages (errors and short status notes) clear themselves so they don't stick forever.
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => {
      setMessage("");
      setStatus((current) => (current === "error" ? "idle" : current));
    }, 5500);
    return () => window.clearTimeout(timer);
  }, [message]);

  const isActivated = Boolean(client.token);
  const installedById = useMemo(() => new Map(installedGames.map((item) => [item.gameId, item])), [installedGames]);
  // Library shows every locally-tracked game: installing, extracting, installed, or failed.
  // Ordered A–Z by title so Store and Library match.
  const libraryGames = useMemo(
    () => [...installedGames].sort((a, b) => compareTitles(a.title, b.title)),
    [installedGames]
  );

  const normalizedLibrarySearch = libraryQuery.trim().toLowerCase();
  const isLibrarySearching = normalizedLibrarySearch.length > 0;
  const filteredLibraryGames = useMemo(() => {
    if (!isLibrarySearching) return libraryGames;
    return libraryGames.filter((item) => item.title.toLowerCase().includes(normalizedLibrarySearch));
  }, [libraryGames, isLibrarySearching, normalizedLibrarySearch]);

  useEffect(() => {
    if (!persistReady) return;
    saveClientState(client);
  }, [client, persistReady]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const hydratedClient = await hydrateClientState();
        if (!cancelled) setClient(hydratedClient);

        let installed = normalizeInstalledGames([]);
        if (window.gameManager?.getInstalledGames) {
          installed = normalizeInstalledGames(await window.gameManager.getInstalledGames());
          if (!installed.length) {
            const legacy = loadLegacyInstalledGamesFromLocalStorage();
            if (legacy.length) {
              installed = legacy;
              await window.gameManager.setInstalledGames?.(legacy);
              clearLegacyInstalledGamesLocalStorage();
            }
          }
        } else {
          installed = loadLegacyInstalledGamesFromLocalStorage();
        }
        if (!cancelled) setInstalledGames(installed);

        let history: DownloadHistoryItem[] = [];
        if (window.gameManager?.getDownloadHistory) {
          const fromDisk = await window.gameManager.getDownloadHistory();
          history = normalizeDownloadHistoryList(fromDisk);
          if (!history.length) {
            const legacyHistory = loadLegacyDownloadHistoryFromLocalStorage();
            if (legacyHistory.length) {
              history = legacyHistory;
              await window.gameManager.setDownloadHistory?.(legacyHistory);
              try {
                localStorage.removeItem("downloadHistory");
              } catch {
                // Ignore.
              }
            }
          }
        } else {
          history = loadLegacyDownloadHistoryFromLocalStorage();
        }
        if (!cancelled) setDownloadHistory(history);
      } finally {
        if (!cancelled) setPersistReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setConnection("checking");
    void fetch(`${client.serverUrl.replace(/\/$/, "")}/health`)
      .then((response) => {
        if (!cancelled) setConnection(response.ok ? "online" : "offline");
      })
      .catch(() => {
        if (!cancelled) setConnection("offline");
      });
    return () => {
      cancelled = true;
    };
  }, [client.serverUrl]);

  useEffect(() => {
    if (!window.gameManager?.getAppVersion) return;
    void window.gameManager.getAppVersion().then(setAppVersion).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!window.gameManager?.onAppUpdateProgress) return;
    return window.gameManager.onAppUpdateProgress((update) => {
      setUpdatePercent(update.percent);
      if (update.state === "downloading") {
        setUpdateUiState("downloading");
      } else if (update.state === "verifying") {
        setUpdateUiState("verifying");
      } else if (update.state === "ready") {
        setUpdateUiState("ready");
        setUpdateFilePath(update.filePath || null);
        setUpdateError("");
      } else if (update.state === "cancelled") {
        setUpdateUiState(updateLatestVersion ? "available" : "idle");
        setUpdateError("");
      } else if (update.state === "failed") {
        setUpdateUiState("failed");
        setUpdateError(formatUpdateFailure(update));
      }
    });
  }, [updateLatestVersion]);

  // Persist terminal history to userData (and a short localStorage mirror during migration).
  useEffect(() => {
    if (!persistReady) return;
    const historyOnly = downloadHistory
      .filter((item) => isTerminalDownloadStatus(item.status))
      .slice(0, DOWNLOAD_HISTORY_LIMIT);
    try {
      localStorage.setItem("downloadHistory", JSON.stringify(historyOnly));
    } catch {
      // Ignore quota / private-mode failures.
    }
    if (window.gameManager?.setDownloadHistory) {
      void window.gameManager.setDownloadHistory(historyOnly);
    }
  }, [downloadHistory, persistReady]);

  useEffect(() => {
    if (!persistReady) return;
    if (window.gameManager?.setInstalledGames) {
      void window.gameManager.setInstalledGames(installedGames);
    } else {
      try {
        localStorage.setItem("installedGames", JSON.stringify(installedGames));
      } catch {
        // Ignore.
      }
    }
  }, [installedGames, persistReady]);

  useEffect(() => {
    if (!window.gameManager?.getLibraryLocation) return;
    void window.gameManager
      .getLibraryLocation()
      .then((result) => setLibraryLocation(result.libraryRoot))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!isActivated || !client.token || !persistReady) return;
    void runUpdateCheck({ quiet: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional once per activation/token
  }, [isActivated, client.token, client.serverUrl, persistReady]);

  useEffect(() => {
    if (!window.gameManager?.isMaximized || !window.gameManager?.onMaximizedChange) {
      return;
    }
    void window.gameManager.isMaximized().then(setIsMaximized).catch(() => undefined);
    return window.gameManager.onMaximizedChange(setIsMaximized);
  }, []);

  const extractAfterDownloadRef = useRef<(gameId: string, archivePath: string) => Promise<void>>(async () => undefined);

  function patchInstallProgress(gameId: string, progress: InstallProgressState): void {
    setInstallProgressByGameId((current) => ({ ...current, [gameId]: progress }));
  }

  function clearInstallProgress(gameId: string): void {
    setInstallProgressByGameId((current) => {
      if (!current[gameId]) return current;
      const next = { ...current };
      delete next[gameId];
      return next;
    });
  }

  useEffect(() => {
    if (!window.gameManager?.onInstallExtractProgress) return;
    return window.gameManager.onInstallExtractProgress((update) => {
      patchInstallProgress(
        update.gameId,
        buildInstallProgress(update.phase, update.phaseProgress, update.detail)
      );
    });
  }, []);

  useEffect(() => {
    if (!window.gameManager?.onDownloadUpdated) {
      return;
    }
    return window.gameManager.onDownloadUpdated((update) => {
      setDownloadHistory((items) => {
        const existing = items.find(
          (item) => item.id === update.downloadId || item.gameId === update.downloadId
        );
        // Updates for cleared/unknown ids are ignored so history clear cannot orphan Electron state into a new row.
        if (!existing) return items;

        const nextStatus: DownloadStatus = update.state === "completed" ? "extracting" : update.state;
        const gameId = existing.gameId;
        if (update.state === "downloading") {
          const downloadPhase = existing.status === "preparing" ? "preparing" : "downloading";
          patchInstallProgress(
            gameId,
            installProgressFromDownload(downloadPhase, update.percent, update.bytesPerSecond)
          );
        } else if (update.state === "completed") {
          patchInstallProgress(gameId, buildInstallProgress("validating", null, "Preparing install..."));
        }
        return trimDownloadList(
          items.map((item) =>
            item.id === existing.id
              ? {
                  ...item,
                  id: stableDownloadId(item.gameId),
                  status: nextStatus,
                  receivedBytes: update.receivedBytes,
                  totalBytes: update.totalBytes,
                  percent: update.percent,
                  bytesPerSecond: update.bytesPerSecond,
                  estimatedSecondsRemaining: update.estimatedSecondsRemaining,
                  filePath: update.state === "completed" ? update.filePath ?? item.filePath : undefined,
                  error: update.error,
                  updatedAt: new Date().toISOString()
                }
              : item
          )
        );
      });

      if (update.state === "cancelled") {
        abortedDownloadIdsRef.current.delete(update.downloadId);
        const existing = downloadHistoryRef.current.find(
          (item) => item.id === update.downloadId || item.gameId === update.downloadId
        );
        if (existing) {
          // Cancel is not a failure — drop the temporary install record so Store returns to Install.
          clearInstallProgress(existing.gameId);
          releaseExclusiveInstall(existing.gameId);
          setInstalledGames((items) => removeInstalledGame(items, existing.gameId));
        }
      } else if (update.state === "failed") {
        abortedDownloadIdsRef.current.delete(update.downloadId);
        const existing = downloadHistoryRef.current.find(
          (item) => item.id === update.downloadId || item.gameId === update.downloadId
        );
        if (existing) {
          clearInstallProgress(existing.gameId);
          releaseExclusiveInstall(existing.gameId);
          setInstalledGames((items) =>
            upsertInstalledGame(items, {
              ...(items.find((item) => item.gameId === existing.gameId) || {
                gameId: existing.gameId,
                title: existing.title,
                installedVersion: existing.version,
                installDirectory: "",
                executableRelativePath: "",
                thumbnailUrl: "",
                sizeLabel: existing.sizeLabel,
                installedAt: new Date().toISOString()
              }),
              status: "failed",
              error: update.error || "Download failed."
            })
          );
        }
      }

      if (update.state === "completed" && update.filePath) {
        const existing = downloadHistoryRef.current.find(
          (item) => item.id === update.downloadId || item.gameId === update.downloadId
        );
        const gameId = existing?.gameId || update.downloadId;
        if (gameId) {
          void extractAfterDownloadRef.current(gameId, update.filePath);
        }
      }
    });
  }, []);

  useEffect(() => {
    if (!isActivated) return;
    void loadGames();
  }, [isActivated, client.serverUrl, client.token]);

  async function checkConnection() {
    setConnection("checking");
    try {
      const response = await fetch(`${client.serverUrl.replace(/\/$/, "")}/health`);
      setConnection(response.ok ? "online" : "offline");
    } catch {
      setConnection("offline");
    }
  }

  async function runUpdateCheck(options?: { quiet?: boolean }) {
    if (!client.token) return;
    setUpdateUiState("checking");
    setUpdateError("");
    try {
      const current =
        appVersion && appVersion !== "0.0.0"
          ? appVersion
          : window.gameManager?.getAppVersion
            ? await window.gameManager.getAppVersion()
            : appVersion;
      if (current && current !== appVersion) setAppVersion(current);
      const result = await checkAppUpdate(client.serverUrl, client.token, current);
      if (result.updateAvailable && result.latestVersion) {
        setUpdateUiState("available");
        setUpdateLatestVersion(result.latestVersion);
        setUpdateNotes(result.notes);
        setUpdateSha256(result.sha256);
        setUpdateInstallerName(result.installerFileName);
        setUpdateSizeBytes(result.sizeBytes);
        setUpdateDropboxRev(result.dropboxRevision ?? null);
        setUpdateFilePath(null);
        setUpdatePercent(0);
        if (!options?.quiet) {
          setMessage(`Update ${result.latestVersion} is available.`);
          setStatus("idle");
        }
      } else {
        setUpdateUiState("up_to_date");
        setUpdateLatestVersion(result.latestVersion);
        setUpdateNotes(result.notes);
        setUpdateSha256(null);
        setUpdateInstallerName(null);
        setUpdateSizeBytes(null);
        setUpdateDropboxRev(null);
        setUpdateFilePath(null);
        setUpdatePercent(0);
        if (!options?.quiet) {
          setMessage("Game Manager is up to date.");
          setStatus("idle");
        }
      }
    } catch (error) {
      setUpdateUiState("failed");
      setUpdateError(friendlyError(error, "Could not check for updates."));
      if (!options?.quiet) {
        setMessage(friendlyError(error, "Could not check for updates."));
        setStatus("error");
      }
    }
  }

  async function handleDownloadUpdate() {
    if (!client.token || !window.gameManager?.downloadAppUpdate) return;
    setUpdateError("");
    setUpdateUiState("downloading");
    setUpdatePercent(0);
    try {
      const current = appVersion || (await window.gameManager.getAppVersion());
      const link = await requestAppUpdateDownload(client.serverUrl, client.token, current);
      setUpdateLatestVersion(link.version);
      setUpdateNotes(link.notes);
      setUpdateSha256(link.sha256);
      setUpdateInstallerName(link.installerFileName);
      setUpdateSizeBytes(link.sizeBytes);
      setUpdateDropboxRev(link.dropboxRevision ?? null);
      const result = await window.gameManager.downloadAppUpdate({
        url: link.url,
        sha256: link.sha256,
        version: link.version,
        installerFileName: link.installerName || link.installerFileName,
        sizeBytes: link.sizeBytes,
        dropboxRev: link.dropboxRevision ?? null
      });
      if (!result.ok) {
        throw new Error(formatUpdateFailure({ details: result.error }));
      }
      setUpdateFilePath(result.filePath);
      setUpdateUiState("ready");
      setMessage(`Update ${link.version} downloaded and verified.`);
      setStatus("idle");
    } catch (error) {
      const text = friendlyError(error, "Could not download the update.");
      if (/cancel/i.test(text)) {
        setUpdateUiState("available");
        setUpdateError("");
        return;
      }
      setUpdateUiState("failed");
      setUpdateError(text);
      setMessage(text);
      setStatus("error");
    }
  }

  async function handleCancelUpdateDownload() {
    if (!window.gameManager?.cancelAppUpdate) return;
    await window.gameManager.cancelAppUpdate();
  }

  async function handleInstallUpdate() {
    if (!window.gameManager?.installAppUpdate) return;
    if (activeDownloadCount > 0 || Object.keys(installProgressByGameId).length > 0) {
      setMessage("Finish or cancel active game installs before updating Game Manager.");
      setStatus("error");
      return;
    }
    try {
      await window.gameManager.installAppUpdate(updateFilePath ? { filePath: updateFilePath } : undefined);
    } catch (error) {
      setMessage(friendlyError(error, "Could not launch the updater."));
      setStatus("error");
    }
  }

  const selectedGame = useMemo(
    () => games.find((game) => game.id === selectedGameId) ?? null,
    [games, selectedGameId]
  );

  const normalizedSearch = query.trim().toLowerCase();
  const isSearching = normalizedSearch.length > 0;

  // Full enabled library — independent of search. Public API already returns enabled games.
  const orderedGames = useMemo(
    () =>
      [...games]
        .filter((game) => game.enabled)
        .sort((left, right) => compareTitles(left.title, right.title)),
    [games]
  );

  const displayedGames = useMemo(() => {
    if (!isSearching) return orderedGames;
    return orderedGames.filter((game) => game.title.toLowerCase().includes(normalizedSearch));
  }, [orderedGames, isSearching, normalizedSearch]);

  // Search (or clearing search) always restarts the Store “All games” batch from the first page of results.
  useEffect(() => {
    setStoreVisibleCount(GAMES_PAGE_SIZE);
  }, [normalizedSearch]);

  // Leaving Store unloads the expanded Load more batch so returning starts from the first page again.
  useEffect(() => {
    if (activeView !== "store") {
      setStoreVisibleCount(GAMES_PAGE_SIZE);
    }
  }, [activeView]);

  const storeVisibleGames = useMemo(
    () => displayedGames.slice(0, storeVisibleCount),
    [displayedGames, storeVisibleCount]
  );
  const storeHasMore = storeVisibleCount < displayedGames.length;

  const libraryPageCount = Math.max(1, Math.ceil(filteredLibraryGames.length / GAMES_PAGE_SIZE));
  const safeLibraryPage = Math.min(Math.max(1, libraryPage), libraryPageCount);
  const libraryPageGames = useMemo(() => {
    const start = (safeLibraryPage - 1) * GAMES_PAGE_SIZE;
    return filteredLibraryGames.slice(start, start + GAMES_PAGE_SIZE);
  }, [filteredLibraryGames, safeLibraryPage]);

  // Keep Library page in range when games are added/removed (e.g. uninstall emptied the last page).
  useEffect(() => {
    if (libraryPage !== safeLibraryPage) {
      setLibraryPage(safeLibraryPage);
    }
  }, [libraryPage, safeLibraryPage]);

  useEffect(() => {
    setLibraryPage(1);
  }, [normalizedLibrarySearch]);

  function goToLibraryPage(nextPage: number) {
    const clamped = Math.min(Math.max(1, nextPage), libraryPageCount);
    setLibraryPage(clamped);
    // Keep the grid top in view without jumping the whole window abruptly.
    window.requestAnimationFrame(() => {
      libraryGridTopRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  const activeDownloadItems = useMemo(
    () => downloadHistory.filter((item) => isActiveDownloadStatus(item.status)),
    [downloadHistory]
  );
  const terminalDownloadItems = useMemo(
    () => downloadHistory.filter((item) => isTerminalDownloadStatus(item.status)),
    [downloadHistory]
  );
  const activeDownloadGameIds = useMemo(() => {
    return new Set(
      activeDownloadItems.map((item) => item.gameId)
    );
  }, [activeDownloadItems]);
  const activeDownloadByGameId = useMemo(() => {
    const map = new Map<string, DownloadHistoryItem>();
    for (const item of activeDownloadItems) map.set(item.gameId, item);
    return map;
  }, [activeDownloadItems]);
  const activeDownloadCount = activeDownloadItems.length;

  async function loadGames() {
    if (!client.token) return;
    setStatus("loading");
    setMessage("");
    try {
      const loaded = await fetchGames(client.serverUrl, client.token);
      setGames(loaded);
      await runInstallRescan(loaded, { quietWhenEmpty: true });
      setStatus("idle");
    } catch (error) {
      setStatus("error");
      const revoked = isDeviceRevokedError(error);
      const message = friendlyError(error, "Could not load games.");
      if (revoked || String(error).includes("Activation")) {
        signOut(revoked ? message : "");
        return;
      }
      setMessage(message);
    }
  }

  async function runInstallRescan(
    catalog: PublicGame[],
    options?: { quietWhenEmpty?: boolean; forceMessage?: boolean }
  ): Promise<{ recoveredCount: number; removedInvalidCount: number } | null> {
    if (!window.gameManager?.rescanInstalledGames) return null;
    try {
      const result = await window.gameManager.rescanInstalledGames({
        catalog: catalog.map((game) => ({
          gameId: game.id,
          title: game.title,
          installedVersion: game.version,
          hideVersion: Boolean(game.hideVersion),
          thumbnailUrl: game.thumbnailUrl,
          sizeLabel: game.sizeLabel,
          executableRelativePath: game.executableRelativePath || ""
        })),
        existing: installedGamesRef.current
      });
      setInstalledGames(normalizeInstalledGames(result.games, { collapseInProgress: false }));
      if (result.recoveredCount > 0) {
        setMessage(
          result.recoveredCount === 1
            ? "Recovered 1 installed game."
            : `Recovered ${result.recoveredCount} installed games.`
        );
        setStatus("idle");
      } else if (options?.forceMessage || !options?.quietWhenEmpty) {
        setMessage("No missing installations were found.");
        setStatus("idle");
      }
      return result;
    } catch (error) {
      setMessage(friendlyError(error, "Could not rescan installed games."));
      setStatus("error");
      return null;
    }
  }

  async function handleRescanInstalledGames() {
    if (!games.length) {
      setMessage("Load the Store catalog first, then rescan.");
      setStatus("error");
      return;
    }
    setStatus("loading");
    const result = await runInstallRescan(games, { forceMessage: true });
    if (result) setStatus("idle");
  }

  async function handleActivate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("loading");
    setMessage("");
    try {
      const result = await activate(client.serverUrl, activationCode.trim().toUpperCase());
      setClient({
        ...client,
        token: result.token,
        device: result.device,
        assignedName: result.assignedName || ""
      });
      setActivationCode("");
      setStatus("idle");
      setMessage("Device activated. Opening library...");
      const loaded = await fetchGames(client.serverUrl, result.token);
      setGames(loaded);
      await runInstallRescan(loaded, { quietWhenEmpty: true });
      setSelectedGameId(null);
      setMessage("");
    } catch (error) {
      setStatus("error");
      setMessage(friendlyError(error, "Activation failed."));
      setShakeActivation(true);
      window.setTimeout(() => setShakeActivation(false), 420);
    }
  }

  async function extractAfterDownload(gameId: string, archivePath: string) {
    if (extractingIdsRef.current.has(gameId)) return;
    extractingIdsRef.current.add(gameId);
    const game = gamesRef.current.find((entry) => entry.id === gameId);
    const executableRelativePath = (game?.executableRelativePath || "").trim();
    const title = game?.title || downloadHistoryRef.current.find((item) => item.gameId === gameId)?.title || "Game";
    const downloadId = stableDownloadId(gameId);

    patchInstallProgress(gameId, buildInstallProgress("validating", null, "Checking install settings..."));

    setInstalledGames((items) =>
      upsertInstalledGame(items, {
        gameId,
        title,
        installedVersion: game?.version || "",
        hideVersion: Boolean(game?.hideVersion),
        installDirectory: items.find((item) => item.gameId === gameId)?.installDirectory || "",
        executableRelativePath,
        thumbnailUrl: game?.thumbnailUrl || "",
        sizeLabel: game?.sizeLabel || "",
        installedAt: items.find((item) => item.gameId === gameId)?.installedAt || new Date().toISOString(),
        lastPlayedAt: items.find((item) => item.gameId === gameId)?.lastPlayedAt ?? null,
        status: "extracting",
        archivePath,
        error: undefined
      })
    );

    try {
      if (!executableRelativePath) {
        throw new Error("This game cannot be installed because its launch executable is not configured.");
      }
      if (!window.gameManager?.extractInstall) {
        throw new Error("Installation is only available in the desktop app.");
      }
      const result = await window.gameManager.extractInstall({
        gameId,
        title,
        archivePath,
        executableRelativePath
      });
      setInstalledGames((items) =>
        upsertInstalledGame(items, {
          gameId,
          title,
          installedVersion: game?.version || "",
          hideVersion: Boolean(game?.hideVersion),
          installDirectory: result.installDirectory,
          executableRelativePath: result.executableRelativePath,
          thumbnailUrl: game?.thumbnailUrl || "",
          sizeLabel: game?.sizeLabel || "",
          installedAt: new Date().toISOString(),
          lastPlayedAt: items.find((item) => item.gameId === gameId)?.lastPlayedAt ?? null,
          status: "installed",
          error: undefined
        })
      );
      patchInstallProgress(gameId, buildInstallProgress("installed", 100));
      window.setTimeout(() => clearInstallProgress(gameId), 1200);
      releaseExclusiveInstall(gameId);
      // Archive is removed by main on success; clear the path on the same history row.
      setDownloadHistory((items) =>
        trimDownloadList(
          items.map((item) =>
            item.gameId === gameId
              ? {
                  ...item,
                  id: downloadId,
                  status: "completed",
                  percent: 100,
                  bytesPerSecond: 0,
                  estimatedSecondsRemaining: null,
                  filePath: undefined,
                  error: undefined,
                  updatedAt: new Date().toISOString()
                }
              : item
          )
        )
      );
    } catch (error) {
      clearInstallProgress(gameId);
      releaseExclusiveInstall(gameId);
      setInstalledGames((items) =>
        upsertInstalledGame(items, {
          gameId,
          title,
          installedVersion: game?.version || "",
          hideVersion: Boolean(game?.hideVersion),
          installDirectory: "",
          executableRelativePath,
          thumbnailUrl: game?.thumbnailUrl || "",
          sizeLabel: game?.sizeLabel || "",
          installedAt: items.find((item) => item.gameId === gameId)?.installedAt || new Date().toISOString(),
          status: "failed",
          archivePath: undefined,
          error: "Installation issue"
        })
      );
      // Keep one logical Downloads row: mark the same attempt failed (do not leave a "Complete" ghost).
      setDownloadHistory((items) => {
        const prior = items.find((item) => item.gameId === gameId);
        const failedItem: DownloadHistoryItem = {
          id: downloadId,
          attemptId: prior?.attemptId || newDownloadAttemptId(),
          gameId,
          title,
          version: game?.version || prior?.version || "",
          sizeLabel: game?.sizeLabel || prior?.sizeLabel || "",
          createdAt: prior?.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          status: "failed",
          receivedBytes: prior?.receivedBytes ?? 0,
          totalBytes: prior?.totalBytes ?? 0,
          percent: prior?.percent ?? 0,
          bytesPerSecond: 0,
          estimatedSecondsRemaining: null,
          filePath: undefined,
          error: "Installation issue"
        };
        return trimDownloadList([failedItem, ...items.filter((item) => item.gameId !== gameId)]);
      });
    } finally {
      extractingIdsRef.current.delete(gameId);
    }
  }

  extractAfterDownloadRef.current = extractAfterDownload;

  /** Delete prior archives for this game only (Downloads folder), before replacing the attempt. */
  async function cleanupPriorAttemptFiles(gameId: string): Promise<void> {
    const paths = new Set<string>();
    for (const item of downloadHistoryRef.current) {
      if (item.gameId === gameId && item.filePath) paths.add(item.filePath);
    }
    const installed = installedGamesRef.current.find((item) => item.gameId === gameId);
    if (installed?.archivePath) paths.add(installed.archivePath);
    if (!window.gameManager?.removeDownloadedFile) return;
    await Promise.all(
      [...paths].map((filePath) => window.gameManager.removeDownloadedFile(filePath).catch(() => ({ removed: false })))
    );
  }

  async function startGameDownload(game: PublicGame) {
    const otherActive =
      (exclusiveInstallGameIdRef.current !== null && exclusiveInstallGameIdRef.current !== game.id) ||
      downloadHistoryRef.current.some(
        (item) => item.gameId !== game.id && isActiveDownloadStatus(item.status)
      ) ||
      installedGamesRef.current.some(
        (item) =>
          item.gameId !== game.id &&
          (item.status === "downloading" || item.status === "extracting")
      );
    if (otherActive) {
      setMessage("Only one download at a time.");
      setStatus("idle");
      setActiveView("downloads");
      return;
    }

    // Claim before any await (JS is single-threaded until await, so this is atomic vs other starts).
    exclusiveInstallGameIdRef.current = game.id;

    const downloadId = stableDownloadId(game.id);
    const attemptId = newDownloadAttemptId();
    const now = new Date().toISOString();
    const priorForGame = downloadHistoryRef.current.filter((item) => item.gameId === game.id);
    const createdAt = priorForGame.map((item) => item.createdAt).sort()[0] || now;
    const priorInstalled = installedGamesRef.current.find((item) => item.gameId === game.id);

    const preparingItem: DownloadHistoryItem = {
      id: downloadId,
      attemptId,
      gameId: game.id,
      title: game.title,
      version: game.version,
      sizeLabel: game.sizeLabel,
      createdAt,
      updatedAt: now,
      status: "preparing",
      receivedBytes: 0,
      totalBytes: 0,
      percent: 0,
      bytesPerSecond: 0,
      estimatedSecondsRemaining: null,
      filePath: undefined,
      error: undefined
    };

    downloadHistoryRef.current = trimDownloadList([
      preparingItem,
      ...downloadHistoryRef.current.filter((item) => item.gameId !== game.id)
    ]);
    installedGamesRef.current = upsertInstalledGame(installedGamesRef.current, {
      gameId: game.id,
      title: game.title,
      installedVersion: game.version,
      hideVersion: Boolean(game.hideVersion),
      installDirectory: "",
      executableRelativePath: game.executableRelativePath || "",
      thumbnailUrl: game.thumbnailUrl,
      sizeLabel: game.sizeLabel,
      installedAt: priorInstalled?.installedAt || now,
      lastPlayedAt: priorInstalled?.lastPlayedAt ?? null,
      status: "downloading",
      archivePath: undefined,
      error: undefined
    });

    abortedDownloadIdsRef.current.delete(downloadId);
    setMessage("");
    setActiveView("downloads");
    patchInstallProgress(game.id, buildInstallProgress("preparing", null, "Requesting secure link..."));
    setInstalledGames(installedGamesRef.current);
    // One row per game: drop every prior history entry for this gameId (failed, completed, cancelled, …).
    setDownloadHistory(downloadHistoryRef.current);

    // Replace the failed attempt: remove old archives for this game only, then reuse the same logical row.
    await cleanupPriorAttemptFiles(game.id);

    try {
      const link = await getDownloadLink(client.serverUrl, client.token, game.id);
      if (abortedDownloadIdsRef.current.has(downloadId)) {
        abortedDownloadIdsRef.current.delete(downloadId);
        releaseExclusiveInstall(game.id);
        return;
      }
      await window.gameManager.startDownload({ downloadId, url: link.url, title: game.title });
      if (abortedDownloadIdsRef.current.has(downloadId)) {
        await window.gameManager.cancelDownload(downloadId);
        // Slot clears on cancelled download IPC.
        return;
      }
      setDownloadHistory((items) =>
        trimDownloadList(
          items.map((item) =>
            item.id === downloadId
              ? { ...item, status: "downloading", updatedAt: new Date().toISOString(), error: undefined }
              : item
          )
        )
      );
    } catch (error) {
      if (abortedDownloadIdsRef.current.has(downloadId)) {
        abortedDownloadIdsRef.current.delete(downloadId);
        releaseExclusiveInstall(game.id);
        return;
      }
      const friendlyMessage = friendlyError(error, "Download failed.");
      releaseExclusiveInstall(game.id);
      if (isDeviceRevokedError(error)) {
        signOut(friendlyMessage);
        return;
      }
      setInstalledGames((items) =>
        upsertInstalledGame(items, {
          gameId: game.id,
          title: game.title,
          installedVersion: game.version,
          hideVersion: Boolean(game.hideVersion),
          installDirectory: "",
          executableRelativePath: game.executableRelativePath || "",
          thumbnailUrl: game.thumbnailUrl,
          sizeLabel: game.sizeLabel,
          installedAt: now,
          status: "failed",
          error: friendlyMessage
        })
      );
      setDownloadHistory((items) =>
        trimDownloadList(
          items.map((item) =>
            item.id === downloadId
              ? {
                  ...item,
                  status: "failed",
                  error: friendlyMessage,
                  updatedAt: new Date().toISOString()
                }
              : item
          )
        )
      );
    }
  }

  async function handleInstall(game: PublicGame) {
    if (!game.executableRelativePath?.trim()) {
      setMessage("This game cannot be installed because its launch executable is not configured.");
      setStatus("error");
      return;
    }
    const existing = installedById.get(game.id);
    if (existing?.status === "downloading" || existing?.status === "extracting" || activeDownloadGameIds.has(game.id)) {
      setActiveView("downloads");
      return;
    }
    if (isAnotherInstallBusy(game.id)) {
      setMessage("Only one download at a time.");
      setStatus("idle");
      setActiveView("downloads");
      return;
    }
    await startGameDownload(game);
  }

  async function handlePlay(installed: InstalledGame) {
    if (!installed.installDirectory || !installed.executableRelativePath) {
      setMessage("This install is missing launch metadata. Reinstall from the Store.");
      setStatus("error");
      return;
    }
    try {
      await window.gameManager.launchInstall({
        installDirectory: installed.installDirectory,
        executableRelativePath: installed.executableRelativePath
      });
      setInstalledGames((items) =>
        upsertInstalledGame(items, {
          ...installed,
          lastPlayedAt: new Date().toISOString()
        })
      );
    } catch (error) {
      setMessage(friendlyError(error, "Could not launch the game."));
      setStatus("error");
    }
  }

  async function handleUninstall(installed: InstalledGame) {
    setInstalledGames((items) => upsertInstalledGame(items, { ...installed, status: "uninstalling", error: undefined }));
    try {
      if (installed.installDirectory) {
        await window.gameManager.uninstallInstall(installed.installDirectory);
      }
      setInstalledGames((items) => removeInstalledGame(items, installed.gameId));
      if (selectedGameId === installed.gameId) setSelectedGameId(null);
    } catch (error) {
      setInstalledGames((items) =>
        upsertInstalledGame(items, {
          ...installed,
          status: "installed",
          error: friendlyError(error, "Uninstall failed.")
        })
      );
      setMessage(friendlyError(error, "Uninstall failed."));
      setStatus("error");
    }
  }

  async function handleVerify(installed: InstalledGame) {
    if (!installed.installDirectory) {
      setMessage("This game has no install folder to validate. Use Try Again to reinstall.");
      setStatus("error");
      return;
    }
    try {
      const result = await window.gameManager.verifyInstall({
        installDirectory: installed.installDirectory,
        executableRelativePath: installed.executableRelativePath
      });
      if (!result.ok) {
        // Keep the install folder — this is a validation issue, not a fresh install failure.
        setInstalledGames((items) =>
          upsertInstalledGame(items, {
            ...installed,
            status: "needs_repair",
            error: "Validation issue"
          })
        );
        setMessage(`${installed.title} needs attention. Re-validate or Reinstall from Library.`);
        setStatus("error");
        return;
      }
      setInstalledGames((items) =>
        upsertInstalledGame(items, {
          ...installed,
          executableRelativePath: result.executableRelativePath || installed.executableRelativePath,
          status: "installed",
          error: undefined
        })
      );
      setMessage(`Verified ${installed.title}.`);
      setStatus("idle");
    } catch (error) {
      setMessage(friendlyError(error, "Validation failed."));
      setStatus("error");
    }
  }

  async function handleOpenInstallFolder(installed: InstalledGame) {
    try {
      await window.gameManager.openInstallFolder(installed.installDirectory);
    } catch (error) {
      setMessage(friendlyError(error, "Could not open the install folder."));
      setStatus("error");
    }
  }

  /** Failed / partial install: delete any extracted folder and drop the local record. */
  async function handleRemovePartial(installed: InstalledGame) {
    try {
      if (installed.installDirectory) {
        await window.gameManager.uninstallInstall(installed.installDirectory).catch(() => undefined);
      }
    } finally {
      setInstalledGames((items) => removeInstalledGame(items, installed.gameId));
      if (selectedGameId === installed.gameId) setSelectedGameId(null);
    }
  }

  function handleRetryInstall(installed: InstalledGame) {
    const catalogGame = gamesRef.current.find((game) => game.id === installed.gameId);
    if (!catalogGame) {
      setMessage("This game is no longer available in the Store.");
      setStatus("error");
      return;
    }
    // Same path as Install / Downloads Retry — replaces the failed attempt, no second history row.
    void handleInstall(catalogGame);
  }

  async function handleChooseLibraryLocation() {
    if (!window.gameManager?.chooseLibraryLocation) return;
    try {
      const result = await window.gameManager.chooseLibraryLocation();
      setLibraryLocation(result.libraryRoot);
      if (result.changed) {
        setMessage(`New games will install to ${result.libraryRoot}. Already-installed games stay where they are.`);
        setStatus("idle");
      }
    } catch (error) {
      setMessage(friendlyError(error, "Could not change the install location."));
      setStatus("error");
    }
  }

  async function handleOpenLibraryLocation() {
    if (!window.gameManager?.openLibraryLocation) return;
    try {
      const result = await window.gameManager.openLibraryLocation();
      setLibraryLocation(result.libraryRoot);
    } catch (error) {
      setMessage(friendlyError(error, "Could not open the install location."));
      setStatus("error");
    }
  }

  function storePrimaryLabel(game: PublicGame): string {
    const installed = installedById.get(game.id);
    const progress =
      installProgressByGameId[game.id] ??
      resolveInstallProgressForGame(installed, activeDownloadByGameId.get(game.id), undefined);
    if (progress && progress.phase !== "installed") {
      return phaseLabel(progress.phase);
    }
    if (installed?.status === "installed") return "Installed";
    if (installed?.status === "needs_repair") return "Check files";
    if (installed?.status === "failed") return "Try Again";
    return "Install";
  }

  function isAnotherInstallBusy(gameId?: string): boolean {
    if (exclusiveInstallGameIdRef.current && exclusiveInstallGameIdRef.current !== gameId) {
      return true;
    }
    if (
      Object.entries(installProgressByGameId).some(
        ([id, progress]) => id !== gameId && progress.phase !== "installed"
      )
    ) {
      return true;
    }
    if (
      downloadHistory.some(
        (item) => (!gameId || item.gameId !== gameId) && isActiveDownloadStatus(item.status)
      )
    ) {
      return true;
    }
    return installedGames.some(
      (item) =>
        (!gameId || item.gameId !== gameId) &&
        (item.status === "downloading" || item.status === "extracting")
    );
  }

  function storePrimaryDisabled(game: PublicGame): boolean {
    const installed = installedById.get(game.id);
    const thisBusy =
      Boolean(installProgressByGameId[game.id]) ||
      installed?.status === "downloading" ||
      installed?.status === "extracting" ||
      activeDownloadGameIds.has(game.id);
    if (thisBusy) return true;
    // Installed / Check files still navigate to Library while another install runs.
    if (installed?.status === "installed" || installed?.status === "needs_repair") return false;
    return isAnotherInstallBusy(game.id);
  }

  function handleStorePrimary(game: PublicGame) {
    const installed = installedById.get(game.id);
    if (installed?.status === "installed" || installed?.status === "needs_repair") {
      openInLibrary(game.id);
      return;
    }
    void handleInstall(game);
  }

  function openInLibrary(gameId: string) {
    setSelectedGameId(null);
    setLibraryQuery("");
    const index = libraryGames.findIndex((item) => item.gameId === gameId);
    if (index >= 0) {
      setLibraryPage(Math.floor(index / GAMES_PAGE_SIZE) + 1);
    }
    setLibraryFocusGameId(gameId);
    setActiveView("library");
  }

  useEffect(() => {
    if (activeView !== "library" || !libraryFocusGameId) return;
    const index = libraryGames.findIndex((item) => item.gameId === libraryFocusGameId);
    if (index >= 0) {
      const pageForFocus = Math.floor(index / GAMES_PAGE_SIZE) + 1;
      if (pageForFocus !== safeLibraryPage) {
        setLibraryPage(pageForFocus);
        return;
      }
    }
    const frame = window.requestAnimationFrame(() => {
      const node = document.getElementById(`library-game-${libraryFocusGameId}`);
      if (node) {
        node.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
      }
    });
    const clearTimer = window.setTimeout(() => setLibraryFocusGameId(null), 2200);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(clearTimer);
    };
  }, [activeView, libraryFocusGameId, libraryGames, safeLibraryPage]);

  async function cancelDownload(downloadId: string) {
    abortedDownloadIdsRef.current.add(downloadId);
    const existing = downloadHistoryRef.current.find((item) => item.id === downloadId);
    // Preparing never reaches Electron — free the slot here. Active downloads free it on cancelled IPC.
    if (existing?.status === "preparing") {
      releaseExclusiveInstall(existing.gameId);
    }
    setDownloadHistory((items) =>
      trimDownloadList(
        items.map((item) =>
          item.id === downloadId && item.status === "preparing"
            ? {
                ...item,
                status: "cancelled",
                bytesPerSecond: 0,
                estimatedSecondsRemaining: null,
                updatedAt: new Date().toISOString()
              }
            : item
        )
      )
    );
    if (existing) {
      setInstalledGames((items) => removeInstalledGame(items, existing.gameId));
    }
    await window.gameManager.cancelDownload(downloadId);
  }

  function retryDownload(item: DownloadHistoryItem) {
    if (!isTerminalDownloadStatus(item.status)) return;
    if (activeDownloadGameIds.has(item.gameId)) {
      setActiveView("downloads");
      return;
    }
    if (isAnotherInstallBusy(item.gameId)) {
      setMessage("Only one download at a time.");
      setStatus("idle");
      setActiveView("downloads");
      return;
    }
    const game = games.find((entry) => entry.id === item.gameId);
    if (!game) {
      setActiveView("store");
      setStatus("error");
      setMessage("Refresh the store before retrying this download.");
      return;
    }
    void startGameDownload(game);
  }

  function signOut(nextMessage = "") {
    setClient({ ...client, token: "", device: null, assignedName: "" });
    setGames([]);
    setSelectedGameId(null);
    setActiveView("store");
    setStatus("idle");
    setMessage(nextMessage);
  }

  function clearDownloadHistory() {
    setDownloadHistory((items) => items.filter((item) => isActiveDownloadStatus(item.status)));
  }

  function isDeviceRevokedError(error: unknown): boolean {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    const message = error instanceof Error ? error.message : String(error);
    return code === "DEVICE_REVOKED" || /\brevoked\b/i.test(message) || message.includes("no longer activated");
  }

  function formatUpdateFailure(update: {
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
  }): string {
    const details = update.details;
    if (!details) return update.error || "Update download failed.";
    if (details.code === "CHECKSUM_MISMATCH") {
      const sizeLine =
        details.expectedSize || details.actualSize
          ? ` Expected size ${formatBytes(details.expectedSize || 0)}, downloaded ${formatBytes(details.actualSize || 0)}.`
          : "";
      const hashLine =
        details.expectedSha256 && details.actualSha256
          ? ` Expected SHA-256 ${details.expectedSha256}; downloaded ${details.actualSha256}.`
          : "";
      return `${details.installerFileName || "Installer"} failed checksum verification and was deleted. It was not executed.${sizeLine}${hashLine}`;
    }
    if (details.code === "SIZE_MISMATCH") {
      return `${details.installerFileName || "Installer"} downloaded ${formatBytes(details.actualSize || 0)}, expected ${formatBytes(details.expectedSize || 0)}. The file was deleted and was not executed.`;
    }
    return details.message || update.error || "Update download failed.";
  }

  function friendlyError(error: unknown, fallback: string): string {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    const message = error instanceof Error ? error.message : fallback;
    if (code === "DEVICE_REVOKED" || /\brevoked\b/i.test(message) || message.includes("no longer activated")) {
      return "This device has been revoked. Enter a new activation code to continue.";
    }
    if (code === "ACTIVATION_CODE_DISABLED" || /\bdisabled\b/i.test(message) && /activation code/i.test(message)) {
      return "This activation code has been disabled. Ask for a new code.";
    }
    if (message.includes("Failed to fetch")) {
      return "Could not reach the Game Manager server. Check the server URL and make sure the server is running.";
    }
    if (message.includes("401")) {
      return "Your session or Dropbox token was rejected. Try refreshing activation or check Dropbox settings.";
    }
    if (message.includes("status code") || /^ACTIVATION_CODE_/.test(message) || /^DEVICE_/.test(message)) {
      return fallback;
    }
    return message;
  }

  function formatCode(value: string): string {
    const cleaned = value
      .toUpperCase()
      .replace(/^GM/, "")
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 12);
    const groups = cleaned.match(/.{1,4}/g) ?? [];
    return cleaned ? `GM-${groups.join("-")}` : "";
  }

  function handleCodePaste(event: React.ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    setActivationCode(formatCode(event.clipboardData.getData("text")));
  }

  return (
    <div className="app">
      <TitleBar isMaximized={isMaximized} />

      {!isActivated ? (
        <main className="activation-screen">
          <form className={`activation-card ${shakeActivation ? "shake" : ""}`} onSubmit={handleActivate}>
            <div className="activation-logo">
              <span className="brand-dot" />
              <span>Game Manager</span>
            </div>
            <h1>Welcome to Game Manager</h1>
            <p>Enter your activation code to open the Private Game Store.</p>
            <div className={`connection ${connection}`}>
              <span />
              {connection === "checking" ? "Checking server" : connection === "online" ? "Server online" : "Server offline"}
            </div>
            <input
              className="activation-input"
              value={activationCode}
              onChange={(event) => setActivationCode(formatCode(event.target.value))}
              onPaste={handleCodePaste}
              placeholder="GM-____-____-____"
              autoFocus
            />
            <button className="primary-button" disabled={status === "loading" || connection === "offline"}>
              {status === "loading" ? "Activating device..." : "Activate device"}
            </button>
            <button className="link-button" type="button" onClick={() => setShowAdvanced(!showAdvanced)}>
              Advanced settings
            </button>
            {showAdvanced ? (
              <label className="advanced-field">
                Server URL
                <input
                  value={client.serverUrl}
                  onChange={(event) => setClient({ ...client, serverUrl: event.target.value })}
                  placeholder="http://localhost:4177"
                />
              </label>
            ) : null}
            {message ? <p className={status === "error" ? "message error" : "message"}>{message}</p> : null}
          </form>
        </main>
      ) : (
        <main className="app-body">
          <StatusToast message={message} isError={status === "error"} />
          <aside className="sidebar">
            <nav aria-label="Main navigation">
              <button className={`nav-item ${activeView === "store" ? "active" : ""}`} onClick={() => setActiveView("store")} title="Store" aria-current={activeView === "store" ? "page" : undefined}>
                <StoreIcon />
                <span className="nav-item-label">Store</span>
              </button>
              <button className={`nav-item ${activeView === "library" ? "active" : ""}`} onClick={() => setActiveView("library")} title="Library" aria-current={activeView === "library" ? "page" : undefined}>
                <LibraryIcon />
                <span className="nav-item-label">Library</span>
              </button>
              <button className={`nav-item ${activeView === "downloads" ? "active" : ""}`} onClick={() => setActiveView("downloads")} title="Downloads" aria-current={activeView === "downloads" ? "page" : undefined}>
                <DownloadsIcon />
                <span className="nav-item-label">Downloads</span>
                {activeDownloadCount ? <strong className="nav-badge">{activeDownloadCount}</strong> : null}
              </button>
              <button className={`nav-item ${activeView === "settings" ? "active" : ""}`} onClick={() => setActiveView("settings")} title="Settings" aria-current={activeView === "settings" ? "page" : undefined}>
                <SettingsIcon />
                <span className="nav-item-label">Settings</span>
              </button>
            </nav>
            <div className="sidebar-device-status">
              <span className="device-status-dot" aria-hidden="true" />
              <div className="device-status-copy">
                <span className="device-status-title">Device active</span>
              </div>
            </div>
          </aside>

          {activeDownloadItems.length && activeView !== "downloads" ? (
            <div
              className={`download-mini${downloadMiniCollapsed ? " collapsed" : ""}`}
              role="status"
              aria-live="polite"
            >
              <div className="download-mini-body">
                <button
                  type="button"
                  className="download-mini-title"
                  onClick={() => setActiveView("downloads")}
                  title="Open downloads"
                >
                  {activeDownloadItems.length === 1
                    ? activeDownloadItems[0].title
                    : `${activeDownloadItems.length} downloads`}
                </button>
                <small className="download-mini-status">
                  {formatDownloadMiniStatus(
                    activeDownloadItems[0],
                    installProgressByGameId[activeDownloadItems[0].gameId]
                  )}
                </small>
              </div>
              <button
                type="button"
                className="download-mini-toggle"
                onClick={() => setDownloadMiniCollapsed((current) => !current)}
                aria-expanded={!downloadMiniCollapsed}
                aria-label={downloadMiniCollapsed ? "Expand download progress" : "Collapse download progress"}
                title={downloadMiniCollapsed ? "Expand" : "Collapse"}
              >
                <DownloadsIcon />
              </button>
            </div>
          ) : null}

          {activeView === "store" ? (
          <section className="main-content">
            <header className="library-header">
              <div>
                <p className="eyebrow">Private Game Store</p>
                <h1>Your Store</h1>
              </div>
              <GamesSearchField value={query} onChange={setQuery} placeholder="Search games..." />
            </header>

            {!isSearching && orderedGames.length ? (
              <FeaturedHero
                games={orderedGames}
                installedById={installedById}
                storePrimaryLabel={storePrimaryLabel}
                storePrimaryDisabled={storePrimaryDisabled}
                onViewDetails={(gameId) => setSelectedGameId(gameId)}
                onOpenLibrary={(gameId) => openInLibrary(gameId)}
                onStorePrimary={(game) => handleStorePrimary(game)}
              />
            ) : null}

            {!isSearching && !orderedGames.length && status === "loading" ? (
              <div className="empty-state">Loading store...</div>
            ) : null}

            {!isSearching && !orderedGames.length && status !== "loading" ? (
              <div className="empty-state">No games available yet.</div>
            ) : null}

            <div className="section-row">
              <div>
                <h2>{isSearching ? "Search results" : "All games"}</h2>
                {isSearching ? (
                  <p className="library-game-count" aria-live="polite">
                    {displayedGames.length === 1 ? "1 game found" : `${displayedGames.length} games found`}
                  </p>
                ) : orderedGames.length > 0 ? (
                  <p className="library-game-count">
                    {orderedGames.length === 1 ? "1 game" : `${orderedGames.length} games`}
                  </p>
                ) : null}
              </div>
              {!isSearching ? (
                <button className="secondary-button" onClick={() => void loadGames()} disabled={status === "loading"}>
                  {status === "loading" ? "Refreshing..." : "Refresh"}
                </button>
              ) : null}
            </div>

            <div className="game-grid">
              {storeVisibleGames.map((game, index) => (
                <StoreGameCard
                  key={game.id}
                  game={game}
                  staggerIndex={index % GAMES_PAGE_SIZE}
                  installed={installedById.get(game.id)}
                  activeDownload={activeDownloadByGameId.get(game.id)}
                  installProgress={installProgressByGameId[game.id]}
                  primaryLabel={storePrimaryLabel(game)}
                  primaryDisabled={storePrimaryDisabled(game)}
                  onViewDetails={() => setSelectedGameId(game.id)}
                  onPrimary={() => handleStorePrimary(game)}
                  onViewInLibrary={() => openInLibrary(game.id)}
                />
              ))}
            </div>

            {storeHasMore ? (
              <div className="list-paging list-paging-stack">
                <span className="list-paging-meta">
                  Showing {storeVisibleGames.length} of {displayedGames.length}
                </span>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setStoreVisibleCount((count) => count + GAMES_PAGE_SIZE)}
                >
                  Load more
                </button>
              </div>
            ) : null}

            {isSearching && !displayedGames.length && status !== "loading" ? (
              <div className="empty-state">No games matched your search.</div>
            ) : null}
          </section>
          ) : null}

          {activeView === "library" ? (
            <section className="main-content library-content">
              <header className="library-header">
                <div>
                  <p className="eyebrow">Installed Games</p>
                  <h1>Library</h1>
                </div>
                <GamesSearchField
                  value={libraryQuery}
                  onChange={setLibraryQuery}
                  placeholder="Search installed games..."
                />
              </header>

              {!libraryGames.length ? (
                <div className="empty-state library-empty">
                  <h2>Your library is empty</h2>
                  <p>Install games from the Private Game Store and they will appear here.</p>
                </div>
              ) : isLibrarySearching && !filteredLibraryGames.length ? (
                <div className="empty-state library-empty">
                  <h2>No matches</h2>
                  <p>No installed games matched your search.</p>
                </div>
              ) : (
                <>
                  <div className="section-row" ref={libraryGridTopRef}>
                    <div>
                      <h2>{isLibrarySearching ? "Search results" : "Your games"}</h2>
                      <p className="library-game-count">
                        {isLibrarySearching
                          ? filteredLibraryGames.length === 1
                            ? "1 game found"
                            : `${filteredLibraryGames.length} games found`
                          : libraryGames.length === 1
                            ? "1 game"
                            : `${libraryGames.length} games`}
                        {libraryPageCount > 1 ? ` • Page ${safeLibraryPage} of ${libraryPageCount}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="game-grid">
                    {libraryPageGames.map((installed, index) => {
                      const catalogGame = games.find((game) => game.id === installed.gameId);
                      const activeDl = activeDownloadByGameId.get(installed.gameId);
                      const installProgress = resolveInstallProgressForGame(
                        installed,
                        activeDl,
                        installProgressByGameId[installed.gameId]
                      );
                      const isUninstalling = installed.status === "uninstalling";
                      const isFailed = installed.status === "failed";
                      const isNeedsRepair = installed.status === "needs_repair";
                      const isInstalled = installed.status === "installed";
                      return (
                        <LibraryInstalledCard
                          key={installed.gameId}
                          installed={installed}
                          staggerIndex={index}
                          catalogGame={catalogGame}
                          installProgress={installProgress}
                          isUninstalling={isUninstalling}
                          isFailed={isFailed}
                          isNeedsRepair={isNeedsRepair}
                          isInstalled={isInstalled}
                          focused={libraryFocusGameId === installed.gameId}
                          onOpenDetails={() => {
                            if (catalogGame) setSelectedGameId(catalogGame.id);
                          }}
                          onPlay={() => void handlePlay(installed)}
                          onOpenFolder={() => void handleOpenInstallFolder(installed)}
                          onVerify={() => void handleVerify(installed)}
                          onUninstall={() => void handleUninstall(installed)}
                          onRetry={() => handleRetryInstall(installed)}
                          onRemovePartial={() => void handleRemovePartial(installed)}
                        />
                      );
                    })}
                  </div>
                  {libraryPageCount > 1 ? (
                    <div className="list-paging" role="navigation" aria-label="Library pages">
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={safeLibraryPage <= 1}
                        onClick={() => goToLibraryPage(safeLibraryPage - 1)}
                      >
                        Previous
                      </button>
                      <span className="list-paging-meta">
                        Page {safeLibraryPage} of {libraryPageCount}
                      </span>
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={safeLibraryPage >= libraryPageCount}
                        onClick={() => goToLibraryPage(safeLibraryPage + 1)}
                      >
                        Next
                      </button>
                    </div>
                  ) : null}
                </>
              )}
            </section>
          ) : null}

          {activeView === "downloads" ? (
            <section className="main-content">
              <header className="library-header">
                <div>
                  <p className="eyebrow">Device Activity</p>
                  <h1>Downloads</h1>
                </div>
                <button className="secondary-button" onClick={clearDownloadHistory} disabled={!terminalDownloadItems.length}>Clear history</button>
              </header>

              <div className="download-list">
                {downloadHistory.map((item) => (
                  <article className="download-row" key={item.id}>
                    <div className="download-main">
                      <h3>{item.title}</h3>
                      <span>{item.version || "No version"} • {item.sizeLabel || "Size unknown"} • {new Date(item.createdAt).toLocaleString()}</span>
                      <div className="download-progress" aria-label={`${item.title} install progress`}>
                        <span
                          style={{
                            width: `${resolveInstallProgressForDownloadRow(item, installProgressByGameId[item.gameId])?.overallProgress ?? item.percent}%`
                          }}
                        />
                      </div>
                      <small>
                        {downloadProgressText(item, installProgressByGameId[item.gameId])}
                        {item.error ? ` • ${item.error}` : ""}
                      </small>
                    </div>
                    <span className={`status-pill ${item.status}`}>
                      {downloadStatusLabel(item, installProgressByGameId[item.gameId])}
                    </span>
                    <div className="download-actions">
                      {item.status === "preparing" || item.status === "downloading" ? (
                        <button className="secondary-button" onClick={() => void cancelDownload(item.id)}>Cancel</button>
                      ) : null}
                      {item.status === "completed" && item.filePath ? (
                        <button className="secondary-button" onClick={() => void window.gameManager.showDownloadedFile(item.filePath!)}>Open folder</button>
                      ) : null}
                      {item.status === "failed" || item.status === "cancelled" ? (
                        <button
                          className="secondary-button"
                          onClick={() => retryDownload(item)}
                          disabled={isAnotherInstallBusy(item.gameId)}
                        >
                          Retry
                        </button>
                      ) : null}
                    </div>
                  </article>
                ))}
                {!downloadHistory.length ? (
                  <div className="empty-state panel-state">
                    <h2>No downloads yet</h2>
                    <p>When you click Download, Game Manager will save the file to this PC and show progress here.</p>
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}

          {activeView === "settings" ? (
            <section className="main-content">
              <header className="library-header">
                <div>
                  <p className="eyebrow">Launcher Settings</p>
                  <h1>Settings</h1>
                </div>
                <div className={`connection ${connection}`}>
                  <span />
                  {connection === "checking" ? "Checking server" : connection === "online" ? "Server online" : "Server offline"}
                </div>
              </header>

              <div className="settings-grid">
                <section className="settings-card">
                  <h2>Server</h2>
                  <p>Change this only if the server moves to a different address.</p>
                  <label>
                    Server URL
                    <input value={client.serverUrl} onChange={(event) => setClient({ ...client, serverUrl: event.target.value })} />
                  </label>
                  <button className="secondary-button" onClick={() => void checkConnection()}>Check connection</button>
                </section>

                <section className="settings-card">
                  <h2>Activated device</h2>
                  <p>This device is activated for this private library.</p>
                  <button className="secondary-button" onClick={() => void loadGames()}>Refresh library</button>
                  <button className="danger-button" onClick={() => signOut()}>Reset activation</button>
                </section>

                <section className="settings-card">
                  <h2>App update</h2>
                  <p>
                    Current version <strong>{appVersion}</strong>
                    {updateLatestVersion ? (
                      <>
                        {" "}
                        • Latest <strong>{updateLatestVersion}</strong>
                      </>
                    ) : null}
                  </p>
                  <p className="settings-update-status">
                    {updateUiState === "checking"
                      ? "Checking for updates..."
                      : updateUiState === "up_to_date"
                        ? "You are up to date."
                        : updateUiState === "available"
                          ? `Update ${updateLatestVersion} is available.`
                          : updateUiState === "downloading"
                            ? `Downloading update… ${updatePercent}%`
                            : updateUiState === "verifying"
                              ? "Verifying installer..."
                              : updateUiState === "ready"
                                ? "Update downloaded and verified. Install when ready."
                                : updateUiState === "failed"
                                  ? updateError || "Update check failed."
                                  : "Check for updates when you want a newer launcher build."}
                  </p>
                  {updateNotes && (updateUiState === "available" || updateUiState === "ready") ? (
                    <p className="settings-update-notes">{updateNotes}</p>
                  ) : null}
                  {updateSizeBytes && updateUiState === "available" ? (
                    <p className="settings-update-notes">Installer size about {formatBytes(updateSizeBytes)}.</p>
                  ) : null}
                  <div className="settings-actions">
                    <button
                      className="secondary-button"
                      onClick={() => void runUpdateCheck()}
                      disabled={updateUiState === "checking" || updateUiState === "downloading" || updateUiState === "verifying"}
                    >
                      Check for updates
                    </button>
                    {updateUiState === "available" || updateUiState === "failed" ? (
                      <button className="primary-button" onClick={() => void handleDownloadUpdate()}>
                        Download update
                      </button>
                    ) : null}
                    {updateUiState === "downloading" || updateUiState === "verifying" ? (
                      <button className="secondary-button" onClick={() => void handleCancelUpdateDownload()}>
                        Cancel download
                      </button>
                    ) : null}
                    {updateUiState === "ready" ? (
                      <button className="primary-button" onClick={() => void handleInstallUpdate()}>
                        Install &amp; Restart
                      </button>
                    ) : null}
                  </div>
                </section>

                <section className="settings-card">
                  <h2>Game Library</h2>
                  <p>Games download and install here.</p>
                  <label>
                    Library location
                    <input value={libraryLocation || "Loading..."} readOnly />
                  </label>
                  <div className="settings-actions">
                    <button className="secondary-button" onClick={() => void handleChooseLibraryLocation()}>Change Folder</button>
                    <button className="secondary-button" onClick={() => void handleOpenLibraryLocation()}>Open Folder</button>
                    <button className="secondary-button" onClick={() => void handleRescanInstalledGames()} disabled={status === "loading"}>
                      Rescan Installed Games
                    </button>
                  </div>
                </section>
              </div>
            </section>
          ) : null}

          {(activeView === "store" || activeView === "library") && selectedGame ? (
            <GameDetailsDrawer
              game={selectedGame}
              primaryLabel={storePrimaryLabel(selectedGame)}
              primaryDisabled={storePrimaryDisabled(selectedGame)}
              isInstalled={installedById.get(selectedGame.id)?.status === "installed"}
              onClose={() => setSelectedGameId(null)}
              onPrimary={() => handleStorePrimary(selectedGame)}
              onViewLibrary={() => openInLibrary(selectedGame.id)}
            />
          ) : null}
        </main>
      )}
    </div>
  );
}

function TitleBar({ isMaximized }: { isMaximized: boolean }) {
  return (
    <header className="titlebar">
      <div className="titlebar-brand">
        <TitlebarMarkIcon />
        <span className="titlebar-title">Game Manager</span>
      </div>
      <div className="drag-region" onDoubleClick={() => void window.gameManager.maximize()} />
      <div className="window-controls">
        <button className="window-control" onClick={() => void window.gameManager.minimize()} aria-label="Minimize window">
          <MinimizeIcon />
        </button>
        <button className="window-control" onClick={() => void window.gameManager.maximize()} aria-label={isMaximized ? "Restore window" : "Maximize window"}>
          {isMaximized ? <RestoreIcon /> : <MaximizeIcon />}
        </button>
        <button className="window-control close" onClick={() => void window.gameManager.close()} aria-label="Close window">
          <CloseIcon />
        </button>
      </div>
    </header>
  );
}

function normalizeDownloadHistoryList(raw: unknown): DownloadHistoryItem[] {
  if (!Array.isArray(raw)) return [];
  const mapped = raw
    .filter((item): item is Omit<Partial<DownloadHistoryItem>, "status"> & { status?: string; url?: string } =>
      Boolean(item && typeof item === "object")
    )
    .filter((item) => item.id && item.gameId && item.title)
    .map((item) => {
      const legacyOpened = item.status === "opened";
      const normalizedStatus = legacyOpened ? "completed" : normalizeDownloadStatus(item.status);
      const staleActive = isActiveDownloadStatus(normalizedStatus);
      const gameId = String(item.gameId);
      return {
        id: stableDownloadId(gameId),
        attemptId: String(item.attemptId || item.id),
        gameId,
        title: String(item.title),
        version: String(item.version ?? ""),
        sizeLabel: String(item.sizeLabel ?? ""),
        createdAt: String(item.createdAt ?? new Date().toISOString()),
        updatedAt: String(item.updatedAt ?? item.createdAt ?? new Date().toISOString()),
        status: staleActive ? ("failed" as const) : normalizedStatus,
        receivedBytes: Number(item.receivedBytes ?? 0),
        totalBytes: Number(item.totalBytes ?? 0),
        percent: legacyOpened ? 100 : Number(item.percent ?? 0),
        bytesPerSecond: 0,
        estimatedSecondsRemaining: null,
        filePath: item.filePath,
        error: item.error ?? (staleActive ? "The app closed before this download finished." : undefined)
      };
    })
    .filter((item) => isTerminalDownloadStatus(item.status));
  return trimDownloadList(mapped);
}

function loadLegacyDownloadHistoryFromLocalStorage(): DownloadHistoryItem[] {
  try {
    return normalizeDownloadHistoryList(JSON.parse(localStorage.getItem("downloadHistory") || "[]"));
  } catch {
    return [];
  }
}

function normalizeDownloadStatus(status: string | undefined): DownloadStatus {
  if (status === "queued" || status === "paused") return "downloading";
  if (
    status === "preparing" ||
    status === "downloading" ||
    status === "extracting" ||
    status === "completed" ||
    status === "cancelled" ||
    status === "failed"
  ) {
    return status;
  }
  return "failed";
}

function downloadStatusLabel(item: DownloadHistoryItem, tracked?: InstallProgressState): string {
  const progress = resolveInstallProgressForDownloadRow(item, tracked);
  if (progress && item.status !== "completed" && item.status !== "failed" && item.status !== "cancelled") {
    return phaseLabel(progress.phase);
  }
  return downloadStatusLabelForStatus(item.status);
}

function downloadStatusLabelForStatus(status: DownloadStatus): string {
  switch (status) {
    case "preparing":
      return "Preparing";
    case "downloading":
      return "Downloading";
    case "extracting":
      return "Extracting";
    case "completed":
      return "Complete";
    case "cancelled":
      return "Cancelled";
    case "failed":
      return "Failed";
  }
}

function downloadProgressText(item: DownloadHistoryItem, tracked?: InstallProgressState): string {
  const progress = resolveInstallProgressForDownloadRow(item, tracked);
  if (progress) {
    const label = phaseLabel(progress.phase);
    if (progress.phase === "downloading") {
      const sizeText = item.totalBytes > 0
        ? `${formatBytes(item.receivedBytes)} of ${formatBytes(item.totalBytes)}`
        : item.receivedBytes > 0
          ? formatBytes(item.receivedBytes)
          : item.sizeLabel || "Size unknown";
      const remainingText = item.estimatedSecondsRemaining ? ` • ${formatDuration(item.estimatedSecondsRemaining)} left` : "";
      const speedText = item.bytesPerSecond > 0 ? ` • ${formatBytes(item.bytesPerSecond)}/s` : "";
      return `${progress.overallProgress}% • ${label} • ${sizeText}${speedText}${remainingText}`;
    }
    if (progress.phaseProgress != null) {
      return `${progress.phaseProgress}% • ${label}`;
    }
    return progress.detail ? `${label} • ${progress.detail}` : label;
  }
  if (item.status === "preparing") {
    return "Requesting secure Dropbox link...";
  }
  if (item.status === "extracting") {
    return "Validating and extracting...";
  }
  if (item.status === "completed" && !item.filePath) {
    return "Completed in a previous app version.";
  }
  const sizeText = item.totalBytes > 0
    ? `${formatBytes(item.receivedBytes)} of ${formatBytes(item.totalBytes)}`
    : item.receivedBytes > 0
      ? formatBytes(item.receivedBytes)
      : item.sizeLabel || "Size unknown";
  if (item.status === "downloading") {
    const remainingText = item.estimatedSecondsRemaining ? ` • ${formatDuration(item.estimatedSecondsRemaining)} left` : "";
    return `${item.percent}% • ${sizeText} • ${formatBytes(item.bytesPerSecond)}/s${remainingText}`;
  }
  return `${item.percent}% • ${sizeText}`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "a moment";
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

function resolveInstallProgressForGame(
  installed: InstalledGame | undefined,
  activeDownload: DownloadHistoryItem | undefined,
  tracked: InstallProgressState | undefined
): InstallProgressState | undefined {
  if (tracked) return tracked;
  if (activeDownload?.status === "preparing" || activeDownload?.status === "downloading") {
    return installProgressFromDownload(activeDownload.status, activeDownload.percent, activeDownload.bytesPerSecond);
  }
  if (activeDownload?.status === "extracting" || installed?.status === "extracting") {
    return buildInstallProgress("validating", null, "Preparing install...");
  }
  if (installed?.status === "downloading") {
    return buildInstallProgress("downloading", activeDownload?.percent ?? 0);
  }
  return undefined;
}

function resolveInstallProgressForDownloadRow(
  item: DownloadHistoryItem,
  tracked: InstallProgressState | undefined
): InstallProgressState | undefined {
  if (tracked) return tracked;
  if (item.status === "preparing" || item.status === "downloading") {
    return installProgressFromDownload(item.status, item.percent, item.bytesPerSecond);
  }
  if (item.status === "extracting") {
    return buildInstallProgress("validating", null, "Preparing install...");
  }
  return undefined;
}

function formatDownloadMiniStatus(item: DownloadHistoryItem, tracked?: InstallProgressState): string {
  const progress = resolveInstallProgressForDownloadRow(item, tracked);
  if (progress) {
    const label = phaseLabel(progress.phase);
    if (progress.phaseProgress != null) {
      return `${progress.phaseProgress}% • ${label}`;
    }
    return label;
  }
  return item.status === "preparing" ? "Preparing" : `${item.percent}% downloaded`;
}

function storeCardMetaLine(
  game: PublicGame,
  installed: InstalledGame | undefined,
  activeDownload: DownloadHistoryItem | undefined,
  installProgress?: InstallProgressState
): string {
  const size = game.sizeLabel || "Size unknown";
  const base = game.hideVersion ? size : `${game.version || "No version"} • ${size}`;
  if (installed?.status === "installed") {
    return `${base} • Installed`;
  }
  const progressLine = installMetaLine(
    installProgress ?? resolveInstallProgressForGame(installed, activeDownload, undefined)
  );
  if (progressLine) {
    return `${base} • ${progressLine}`;
  }
  if (installed?.status === "failed") {
    return `${base} • Installation issue`;
  }
  if (installed?.status === "needs_repair") {
    return `${base} • Needs validation`;
  }
  return base;
}

function CardActionMenu({
  onOpenFolder,
  onVerify,
  onUninstall
}: {
  onOpenFolder: () => void;
  onVerify: () => void;
  onUninstall: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const GAP = 8;
  const VIEW_PAD = 8;

  function setMenuOpen(next: boolean) {
    setOpen(next);
    if (!next) {
      setCoords(null);
      // Blur so :focus-within does not stick and block normal hover after the menu closes.
      window.requestAnimationFrame(() => triggerRef.current?.blur());
    }
  }

  function positionMenu() {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = menu?.offsetWidth || 158;
    const menuHeight = menu?.offsetHeight || 132;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let top = rect.bottom + GAP;
    let left = rect.right - menuWidth;

    // Flip above the button when there is not enough room below.
    if (top + menuHeight > vh - VIEW_PAD && rect.top - GAP - menuHeight >= VIEW_PAD) {
      top = rect.top - GAP - menuHeight;
    }

    left = Math.min(Math.max(VIEW_PAD, left), Math.max(VIEW_PAD, vw - menuWidth - VIEW_PAD));
    top = Math.min(Math.max(VIEW_PAD, top), Math.max(VIEW_PAD, vh - menuHeight - VIEW_PAD));
    setCoords({ top, left });
  }

  useEffect(() => {
    if (!open) return;

    // Seed a position from the trigger, then refine after the portal mounts and measures.
    positionMenu();
    const frame = window.requestAnimationFrame(() => {
      positionMenu();
      menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    });

    const handlePointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleReposition = () => positionMenu();

    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open]);

  function runAction(action: () => void) {
    setMenuOpen(false);
    action();
  }

  return (
    <div className="card-menu">
      <button
        ref={triggerRef}
        type="button"
        className="card-menu-trigger"
        aria-label="Game actions"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setMenuOpen(!open);
        }}
      >
        <MoreIcon />
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className={`card-menu-dropdown${coords ? "" : " card-menu-dropdown-pending"}`}
              role="menu"
              style={coords ? { top: coords.top, left: coords.left } : undefined}
            >
              <button
                type="button"
                role="menuitem"
                onClick={(event) => {
                  event.stopPropagation();
                  runAction(onOpenFolder);
                }}
              >
                Open Folder
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(event) => {
                  event.stopPropagation();
                  runAction(onVerify);
                }}
              >
                Re-validate
              </button>
              <button
                type="button"
                role="menuitem"
                className="card-menu-danger"
                onClick={(event) => {
                  event.stopPropagation();
                  runAction(onUninstall);
                }}
              >
                Uninstall
              </button>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

/** Library installed/in-progress card — same visual panels; menu lives above the info block. */
function LibraryInstalledCard({
  installed,
  staggerIndex = 0,
  catalogGame,
  installProgress,
  isUninstalling,
  isFailed,
  isNeedsRepair,
  isInstalled,
  focused,
  onOpenDetails,
  onPlay,
  onOpenFolder,
  onVerify,
  onUninstall,
  onRetry,
  onRemovePartial
}: {
  installed: InstalledGame;
  staggerIndex?: number;
  catalogGame: PublicGame | undefined;
  installProgress?: InstallProgressState;
  isUninstalling: boolean;
  isFailed: boolean;
  isNeedsRepair: boolean;
  isInstalled: boolean;
  focused: boolean;
  onOpenDetails: () => void;
  onPlay: () => void;
  onOpenFolder: () => void;
  onVerify: () => void;
  onUninstall: () => void;
  onRetry: () => void;
  onRemovePartial: () => void;
}) {
  const showInstallProgress = Boolean(
    installProgress &&
      !isInstalled &&
      !isFailed &&
      !isNeedsRepair &&
      !isUninstalling &&
      installProgress.phase !== "installed"
  );

  return (
    <article
      className={`game-card library-card ${installed.status}${focused ? " library-focus" : ""}`}
      id={`library-game-${installed.gameId}`}
      style={{ ["--card-stagger-index" as string]: staggerIndex } as CSSProperties}
    >
      <div className="card-artwork">
        <img src={installed.thumbnailUrl || catalogGame?.thumbnailUrl || ""} alt="" />

        {isInstalled ? (
          <div className="card-overlay">
            <button
              type="button"
              className="primary-button"
              onClick={(event) => {
                event.stopPropagation();
                onPlay();
              }}
            >
              Play
            </button>
          </div>
        ) : (
          <div className="card-status">
            {showInstallProgress && installProgress ? (
              <>
                <CircularProgress
                  overallPercent={installProgress.overallProgress}
                  phasePercent={installProgress.phaseProgress}
                  indeterminate={installProgress.phaseProgress == null}
                />
                <span className="card-status-label">{phaseLabel(installProgress.phase)}</span>
                <span className="card-status-detail">
                  {installProgress.phaseProgress != null
                    ? `${installProgress.phaseProgress}%`
                    : installProgress.detail ||
                      (installProgress.phase === "downloading" ? "Starting..." : "Working...")}
                </span>
              </>
            ) : isUninstalling ? (
              <>
                <div className="card-spinner" aria-hidden />
                <span className="card-status-label">Removing...</span>
              </>
            ) : isNeedsRepair ? (
              <>
                <span className="card-status-icon" aria-hidden>!</span>
                <span className="card-status-label">Validation issue</span>
                <div className="card-status-actions">
                  <button
                    className="primary-button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onVerify();
                    }}
                  >
                    Re-validate
                  </button>
                  <button
                    className="secondary-button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRetry();
                    }}
                  >
                    Reinstall
                  </button>
                </div>
              </>
            ) : isFailed ? (
              <>
                <span className="card-status-icon" aria-hidden>!</span>
                <span className="card-status-label">Installation issue</span>
                <div className="card-status-actions">
                  <button
                    className="primary-button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRetry();
                    }}
                  >
                    Try Again
                  </button>
                  <button
                    className="danger-button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRemovePartial();
                    }}
                  >
                    Remove
                  </button>
                </div>
              </>
            ) : null}
          </div>
        )}
      </div>

      {isInstalled || isNeedsRepair ? (
        <CardActionMenu
          onOpenFolder={onOpenFolder}
          onVerify={onVerify}
          onUninstall={onUninstall}
        />
      ) : null}

      <div className="game-card-info">
        <button className="card-title-button" onClick={onOpenDetails}>
          {installed.title}
        </button>
        {catalogGame ? <GameEditionBadges game={catalogGame} /> : null}
        <span>
          {showInstallProgress && installProgress
            ? installMetaLine(installProgress) || phaseLabel(installProgress.phase)
            : isNeedsRepair
              ? "Validation issue"
              : isFailed
                ? "Installation issue"
                : `${installed.hideVersion ? "" : `${installed.installedVersion || "No version"} • `}${installed.sizeLabel || "Size unknown"}${installed.lastPlayedAt ? ` • Last played ${new Date(installed.lastPlayedAt).toLocaleDateString()}` : ""}`}
        </span>
      </div>
    </article>
  );
}

/** Storefront card only — install-related actions. No Library management UI. */
function StoreGameCard({
  game,
  staggerIndex = 0,
  installed,
  activeDownload,
  installProgress,
  primaryLabel,
  primaryDisabled,
  onViewDetails,
  onPrimary,
  onViewInLibrary
}: {
  game: PublicGame;
  staggerIndex?: number;
  installed: InstalledGame | undefined;
  activeDownload: DownloadHistoryItem | undefined;
  installProgress?: InstallProgressState;
  primaryLabel: string;
  primaryDisabled: boolean;
  onViewDetails: () => void;
  onPrimary: () => void;
  onViewInLibrary: () => void;
}) {
  const isInstalled = installed?.status === "installed";

  return (
    <article
      className="game-card"
      style={{ ["--card-stagger-index" as string]: staggerIndex } as CSSProperties}
    >
      <div className="game-card-media">
        <img src={game.thumbnailUrl} alt="" />
        <div className="card-overlay">
          <button
            type="button"
            className="secondary-button"
            onClick={(event) => {
              event.stopPropagation();
              onViewDetails();
            }}
          >
            View details
          </button>
          {isInstalled ? (
            <button
              type="button"
              className="primary-button"
              onClick={(event) => {
                event.stopPropagation();
                onViewInLibrary();
              }}
            >
              View in Library
            </button>
          ) : (
            <button
              type="button"
              className="primary-button"
              onClick={(event) => {
                event.stopPropagation();
                onPrimary();
              }}
              disabled={primaryDisabled}
            >
              {primaryLabel}
            </button>
          )}
        </div>
      </div>
      <div className="game-card-info">
        <button type="button" className="card-title-button" onClick={onViewDetails}>
          {game.title}
        </button>
        <GameEditionBadges game={game} />
        <span>{storeCardMetaLine(game, installed, activeDownload, installProgress)}</span>
      </div>
    </article>
  );
}

function CircularProgress({
  overallPercent,
  phasePercent,
  indeterminate = false
}: {
  overallPercent: number;
  phasePercent: number | null;
  indeterminate?: boolean;
}) {
  const ringValue = Math.max(0, Math.min(100, Math.round(overallPercent)));
  const centerValue = phasePercent != null ? Math.max(0, Math.min(100, Math.round(phasePercent))) : ringValue;
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (ringValue / 100) * circumference;
  return (
    <div
      className={`card-progress-ring${indeterminate && phasePercent == null ? " indeterminate" : ""}`}
      role="progressbar"
      aria-valuenow={ringValue}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <svg viewBox="0 0 64 64">
        <circle className="ring-track" cx="32" cy="32" r={radius} />
        <circle
          className="ring-fill"
          cx="32"
          cy="32"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      {indeterminate && phasePercent == null ? (
        <span className="card-progress-indeterminate" aria-hidden />
      ) : (
        <span className="card-progress-value">{centerValue}%</span>
      )}
    </div>
  );
}

function GameDetailsDrawer({
  game,
  primaryLabel,
  primaryDisabled,
  isInstalled,
  onClose,
  onPrimary,
  onViewLibrary
}: {
  game: PublicGame;
  primaryLabel: string;
  primaryDisabled: boolean;
  isInstalled: boolean;
  onClose: () => void;
  onPrimary: () => void;
  onViewLibrary: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const closingRef = useRef(false);
  const closedRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setVisible(true));
    return () => {
      window.cancelAnimationFrame(frame);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  function finishClose() {
    if (closedRef.current) return;
    closedRef.current = true;
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    onClose();
  }

  function requestClose() {
    if (closingRef.current) return;
    closingRef.current = true;
    setVisible(false);
    closeTimerRef.current = window.setTimeout(finishClose, 320);
  }

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        requestClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  function handleDrawerTransitionEnd(event: React.TransitionEvent<HTMLElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.propertyName !== "transform" && event.propertyName !== "opacity") return;
    if (!visible) finishClose();
  }

  return (
    <>
      <div
        className={`drawer-backdrop${visible ? " open" : ""}`}
        onClick={requestClose}
        aria-hidden="true"
      />
      <aside
        className={`details-drawer${visible ? " open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="details-title"
        onTransitionEnd={handleDrawerTransitionEnd}
      >
        <button className="drawer-close" onClick={requestClose} aria-label="Close details">
          <CloseIcon />
        </button>
        <img src={game.thumbnailUrl} alt="" />
        <h2 id="details-title">{game.title}</h2>
        <GameEditionBadges game={game} />
        <div className="game-meta">
          {game.hideVersion ? null : <span>{game.version || "No version"}</span>}
          <span>{game.sizeLabel || "Size unknown"}</span>
          {isInstalled ? <span>Installed</span> : null}
        </div>
        <p>{game.description}</p>
        <div className="featured-actions">
          {isInstalled ? (
            <button className="primary-button" onClick={onViewLibrary}>View in Library</button>
          ) : (
            <button className="primary-button" onClick={onPrimary} disabled={primaryDisabled}>
              {primaryLabel}
            </button>
          )}
        </div>
      </aside>
    </>
  );
}

function StatusToast({ message, isError }: { message: string; isError: boolean }) {
  const [payload, setPayload] = useState<{ text: string; isError: boolean } | null>(null);
  const [phase, setPhase] = useState<"hidden" | "visible" | "leaving">("hidden");

  useEffect(() => {
    if (message) {
      setPayload({ text: message, isError });
      setPhase("visible");
      return;
    }
    setPhase((current) => (current === "visible" ? "leaving" : current));
  }, [message, isError]);

  useEffect(() => {
    if (phase !== "leaving") return;
    const timer = window.setTimeout(() => {
      setPayload(null);
      setPhase("hidden");
    }, 300);
    return () => window.clearTimeout(timer);
  }, [phase]);

  if (!payload || phase === "hidden") return null;

  return (
    <div
      className={`status-toast${payload.isError ? " error" : ""}${phase === "visible" ? " visible" : ""}${
        phase === "leaving" ? " leaving" : ""
      }`}
      role="status"
      aria-live="polite"
    >
      {payload.text}
    </div>
  );
}

function GamesSearchField({
  value,
  onChange,
  placeholder = "Search games..."
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="search-box">
      <span>Search</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
    </label>
  );
}

function FeaturedHero({
  games,
  installedById,
  storePrimaryLabel,
  storePrimaryDisabled,
  onViewDetails,
  onOpenLibrary,
  onStorePrimary
}: {
  games: PublicGame[];
  installedById: Map<string, InstalledGame>;
  storePrimaryLabel: (game: PublicGame) => string;
  storePrimaryDisabled: (game: PublicGame) => boolean;
  onViewDetails: (gameId: string) => void;
  onOpenLibrary: (gameId: string) => void;
  onStorePrimary: (game: PublicGame) => void;
}) {
  const pool = useMemo(
    () =>
      [...games]
        .filter((game) => Boolean(game.thumbnailUrl?.trim()))
        .sort((left, right) => (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0))
        .slice(0, FEATURED_POOL_SIZE),
    [games]
  );
  const slides = pool.length
    ? pool
    : [...games].sort((left, right) => (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0)).slice(0, 1);
  const [index, setIndex] = useState(0);
  const pausedRef = useRef(false);
  const safeIndex = slides.length ? index % slides.length : 0;
  const active = slides[safeIndex];

  useEffect(() => {
    if (index >= slides.length) setIndex(0);
  }, [index, slides.length]);

  useEffect(() => {
    if (slides.length < 2) return;
    const timer = window.setInterval(() => {
      if (pausedRef.current) return;
      setIndex((current) => (current + 1) % slides.length);
    }, FEATURED_ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [slides.length]);

  if (!active) return null;

  return (
    <article
      className="featured-game"
      onMouseEnter={() => {
        pausedRef.current = true;
      }}
      onMouseLeave={() => {
        pausedRef.current = false;
      }}
    >
      <div className="featured-media" aria-hidden="true">
        {slides.map((game, slideIndex) => (
          <div
            key={game.id}
            className={`featured-slide${slideIndex === safeIndex ? " active" : ""}`}
            style={{ backgroundImage: cssBackgroundUrl(game.thumbnailUrl) }}
          />
        ))}
      </div>
      <div className="featured-scrim" aria-hidden="true" />
      <span className="featured-badge pill">Featured</span>
      {slides.map((game, slideIndex) => {
        const isActive = slideIndex === safeIndex;
        const installed = installedById.get(game.id);
        const description = game.description?.trim() || "";
        return (
          <div
            key={`content-${game.id}`}
            className={`featured-content-layer${isActive ? " active" : ""}`}
            aria-hidden={!isActive}
          >
            <div className="featured-copy">
              <div className="featured-title-slot">
                <h2 className="featured-title" title={game.title}>
                  {game.title}
                </h2>
              </div>
              {description ? <p className="featured-description">{description}</p> : null}
            </div>
            <div className="featured-metadata game-meta">
              {game.hideVersion ? null : <span>{game.version || "No version"}</span>}
              <span>{game.sizeLabel || "Size unknown"}</span>
              {installed?.status === "installed" ? <span>Installed</span> : null}
              {editionLabelsForGame(game).map((label) => (
                <span className="edition-badge" key={label}>
                  {label}
                </span>
              ))}
            </div>
            <div className="featured-actions">
              <button
                className="secondary-button"
                tabIndex={isActive ? 0 : -1}
                onClick={() => onViewDetails(game.id)}
              >
                View details
              </button>
              {installed?.status === "installed" ? (
                <button
                  className="primary-button"
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => onOpenLibrary(game.id)}
                >
                  View in Library
                </button>
              ) : (
                <button
                  className="primary-button"
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => onStorePrimary(game)}
                  disabled={storePrimaryDisabled(game)}
                >
                  {storePrimaryLabel(game)}
                </button>
              )}
            </div>
          </div>
        );
      })}
      {slides.length > 1 ? (
        <div className="featured-dots" role="tablist" aria-label="Featured games">
          {slides.map((game, slideIndex) => (
            <button
              key={game.id}
              type="button"
              className={`featured-dot${slideIndex === safeIndex ? " active" : ""}`}
              aria-label={`Show ${game.title}`}
              aria-selected={slideIndex === safeIndex}
              onClick={() => setIndex(slideIndex)}
            />
          ))}
        </div>
      ) : null}
    </article>
  );
}

function editionLabelsForGame(game: PublicGame): string[] {
  const badges: string[] = [];
  if (game.isDeluxeEdition) badges.push("Deluxe Edition");
  if (game.includesAllDLC) badges.push("Includes All DLC");
  if (game.isGotyEdition) badges.push("GOTY Edition");
  if (game.isYorhaEdition) badges.push("Game of the YoRHa Edition");
  return badges;
}

function GameEditionBadges({ game }: { game: PublicGame }) {
  const badges = editionLabelsForGame(game);
  if (!badges.length) return null;

  return (
    <div className="edition-badges">
      {badges.map((label) => (
        <span className="edition-badge" key={label}>
          {label}
        </span>
      ))}
    </div>
  );
}

function MoreIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <circle cx="5" cy="12" r="1.75" fill="currentColor" />
      <circle cx="12" cy="12" r="1.75" fill="currentColor" />
      <circle cx="19" cy="12" r="1.75" fill="currentColor" />
    </svg>
  );
}

function TitlebarMarkIcon() {
  return (
    <svg className="titlebar-mark" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6.75 5.5 12.75 12 6.75 18.5" />
      <path d="M12.75 5.5 18.75 12 12.75 18.5" />
    </svg>
  );
}

function MinimizeIcon() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2 6.5h8" />
    </svg>
  );
}

function MaximizeIcon() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <rect x="2.25" y="2.25" width="7.5" height="7.5" rx="0.5" />
    </svg>
  );
}

function RestoreIcon() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <path d="M4 3h5v5" />
      <rect x="2.5" y="4.5" width="5" height="5" rx="0.4" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
    </svg>
  );
}

function LibraryIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3.5 5.5h13v10h-13z" />
      <path d="M5.5 3.5h9" />
    </svg>
  );
}

function StoreIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M3.5 7.5 5 4h10l1.5 3.5v8.5H3.5z" />
      <path d="M7 11.5h6" />
    </svg>
  );
}

function DownloadsIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 3v9" />
      <path d="M6.5 8.5 10 12l3.5-3.5" />
      <path d="M4 16h12" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="3" />
      <path d="M10 2.8v2M10 15.2v2M3.8 10h2M14.2 10h2M5.6 5.6 7 7M13 13l1.4 1.4M14.4 5.6 13 7M7 13l-1.4 1.4" />
    </svg>
  );
}
