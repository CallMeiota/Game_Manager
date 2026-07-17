import type {
  ActivatedDevice,
  ActivationResponse,
  AppUpdateCheckResponse,
  AppUpdateDownloadResponse,
  DownloadLinkResponse,
  PublicGame
} from "@game-manager/shared";

export type ClientState = {
  serverUrl: string;
  token: string;
  device: ActivatedDevice | null;
  /** Owner-assigned friendly label from the activation code (optional). */
  assignedName: string;
};

const defaultServerUrl = import.meta.env.VITE_DEFAULT_SERVER_URL || "http://localhost:4177";

function parseDevice(value: unknown): ActivatedDevice | null {
  if (!value || typeof value !== "object") return null;
  const device = value as Partial<ActivatedDevice>;
  if (!device.id || !device.label) return null;
  return {
    id: String(device.id),
    label: String(device.label),
    platform: String(device.platform || ""),
    createdAt: String(device.createdAt || ""),
    lastSeenAt: String(device.lastSeenAt || "")
  };
}

function readLegacyAssignedName(): string {
  try {
    return localStorage.getItem("assignedName") || "";
  } catch {
    return "";
  }
}

function readLegacyClientState(): ClientState {
  return {
    serverUrl: localStorage.getItem("serverUrl") || defaultServerUrl,
    token: localStorage.getItem("deviceToken") || "",
    device: parseDevice(JSON.parse(localStorage.getItem("device") || "null")),
    assignedName: readLegacyAssignedName()
  };
}

/** Synchronous bootstrap for first paint — hydrated from userData shortly after. */
export function loadClientState(): ClientState {
  return readLegacyClientState();
}

export function saveClientState(state: ClientState): void {
  // Keep a localStorage mirror for browser/dev fallback and one release cycle of migration safety.
  localStorage.setItem("serverUrl", state.serverUrl);
  if (state.token) {
    localStorage.setItem("deviceToken", state.token);
  } else {
    localStorage.removeItem("deviceToken");
  }
  if (state.device) {
    localStorage.setItem("device", JSON.stringify(state.device));
  } else {
    localStorage.removeItem("device");
  }
  if (state.assignedName) {
    localStorage.setItem("assignedName", state.assignedName);
  } else {
    localStorage.removeItem("assignedName");
  }

  if (typeof window.gameManager?.setClientState === "function") {
    void window.gameManager.setClientState({
      serverUrl: state.serverUrl,
      token: state.token,
      device: state.device,
      assignedName: state.assignedName || ""
    });
  }
}

/** Prefer Electron userData; migrate from localStorage when the disk file is empty. */
export async function hydrateClientState(): Promise<ClientState> {
  const legacy = readLegacyClientState();
  if (typeof window.gameManager?.getClientState !== "function") {
    return legacy;
  }

  try {
    const fromDisk = await window.gameManager.getClientState();
    if (fromDisk && typeof fromDisk === "object") {
      const serverUrl =
        typeof fromDisk.serverUrl === "string" && fromDisk.serverUrl.trim()
          ? fromDisk.serverUrl.trim()
          : defaultServerUrl;
      const token = typeof fromDisk.token === "string" ? fromDisk.token : "";
      const device = parseDevice(fromDisk.device);
      const assignedName = typeof fromDisk.assignedName === "string" ? fromDisk.assignedName : "";
      if (token || device) {
        return { serverUrl, token, device, assignedName };
      }
    }

    if (legacy.token || legacy.device) {
      await window.gameManager.setClientState({
        serverUrl: legacy.serverUrl,
        token: legacy.token,
        device: legacy.device,
        assignedName: legacy.assignedName || ""
      });
    }
    return legacy;
  } catch {
    return legacy;
  }
}

export async function activate(serverUrl: string, code: string): Promise<ActivationResponse> {
  const deviceInfo =
    typeof window.gameManager?.getDeviceInfo === "function"
      ? await window.gameManager.getDeviceInfo()
      : {
          hostname: "Unknown PC",
          platform: window.gameManager?.platform === "win32" ? "Windows" : window.gameManager?.platform || "Windows"
        };

  return request(serverUrl, "/api/activate", {
    method: "POST",
    body: JSON.stringify({
      code,
      deviceLabel: deviceInfo.hostname,
      platform: deviceInfo.platform
    })
  });
}

export async function fetchGames(serverUrl: string, token: string): Promise<PublicGame[]> {
  return request(serverUrl, "/api/games", {}, token);
}

export async function getDownloadLink(serverUrl: string, token: string, gameId: string): Promise<DownloadLinkResponse> {
  return request(serverUrl, `/api/games/${gameId}/download`, { method: "POST" }, token);
}

export async function checkAppUpdate(
  serverUrl: string,
  token: string,
  currentVersion: string
): Promise<AppUpdateCheckResponse> {
  const query = new URLSearchParams({ currentVersion });
  return request(serverUrl, `/api/updates/check?${query.toString()}`, {}, token);
}

export async function requestAppUpdateDownload(
  serverUrl: string,
  token: string,
  currentVersion: string
): Promise<AppUpdateDownloadResponse> {
  return request(
    serverUrl,
    "/api/updates/download",
    {
      method: "POST",
      body: JSON.stringify({ currentVersion })
    },
    token
  );
}

async function request<T>(serverUrl: string, path: string, options: RequestInit = {}, token = ""): Promise<T> {
  const response = await fetch(`${serverUrl.replace(/\/$/, "")}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errorCode = typeof data.error === "string" ? data.error : "";
    const message =
      typeof data.message === "string" && data.message
        ? data.message
        : errorCode || "Request failed.";
    const error = new Error(message) as Error & { code?: string };
    error.code = errorCode || undefined;
    throw error;
  }
  return data as T;
}
