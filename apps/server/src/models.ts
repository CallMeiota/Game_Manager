import {
  stripArchiveNameFromExecutablePath,
  type ActivationCode,
  type ActivatedDevice,
  type Game,
  type GameStatus,
  type PublicGame
} from "@game-manager/shared";

export { stripArchiveNameFromExecutablePath };

export type GameRow = {
  id: string;
  title: string;
  description: string;
  thumbnail_url: string;
  dropbox_path: string;
  version: string;
  hide_version: number;
  size_label: string;
  executable_relative_path: string;
  enabled: number;
  status: string;
  is_deluxe_edition: number;
  includes_all_dlc: number;
  is_goty_edition: number;
  is_yorha_edition: number;
  created_at: string;
  updated_at: string;
};

export type ActivationCodeRow = {
  id: string;
  code: string;
  assigned_name: string;
  max_uses: number;
  uses: number;
  disabled: number;
  expires_at: string | null;
  created_at: string;
  updated_at: string | null;
};

export type DeviceRow = {
  id: string;
  activation_code_id: string;
  label: string;
  platform: string;
  created_at: string;
  last_seen_at: string;
};

export type AppReleaseRow = {
  id: string;
  version: string;
  installer_path: string;
  installer_file_name: string;
  sha256: string;
  size_bytes: number;
  dropbox_rev: string | null;
  dropbox_content_hash: string | null;
  dropbox_server_modified: string | null;
  notes: string;
  active: number;
  rolled_back_from: string | null;
  rolled_back_at: string | null;
  published_at: string;
  created_at: string;
};

export type AppRelease = {
  id: string;
  version: string;
  installerPath: string;
  installerFileName: string;
  sha256: string;
  sizeBytes: number;
  dropboxRev: string | null;
  dropboxContentHash: string | null;
  dropboxServerModified: string | null;
  notes: string;
  active: boolean;
  rolledBackFrom: string | null;
  rolledBackAt: string | null;
  publishedAt: string;
  createdAt: string;
};

export function mapAppRelease(row: AppReleaseRow): AppRelease {
  return {
    id: row.id,
    version: row.version,
    installerPath: row.installer_path,
    installerFileName: row.installer_file_name,
    sha256: row.sha256,
    sizeBytes: Number(row.size_bytes ?? 0),
    dropboxRev: row.dropbox_rev ?? null,
    dropboxContentHash: row.dropbox_content_hash ?? null,
    dropboxServerModified: row.dropbox_server_modified ?? null,
    notes: row.notes || "",
    active: Boolean(row.active),
    rolledBackFrom: row.rolled_back_from ?? null,
    rolledBackAt: row.rolled_back_at ?? null,
    publishedAt: row.published_at,
    createdAt: row.created_at
  };
}

export function resolveGameStatus(
  input: { status?: unknown; enabled?: boolean },
  enabledFallback = true
): GameStatus {
  if (input.status === "draft" || input.status === "published" || input.status === "disabled") {
    return input.status;
  }
  if (input.enabled === false) return "disabled";
  return enabledFallback ? "published" : "disabled";
}

export function mapGame(row: GameRow): Game {
  const status = resolveGameStatus({ status: row.status, enabled: Boolean(row.enabled) });
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    thumbnailUrl: row.thumbnail_url,
    dropboxPath: row.dropbox_path,
    version: row.version,
    hideVersion: Boolean(row.hide_version),
    sizeLabel: row.size_label,
    executableRelativePath: stripArchiveNameFromExecutablePath(row.executable_relative_path || ""),
    enabled: status === "published",
    status,
    isDeluxeEdition: Boolean(row.is_deluxe_edition),
    includesAllDLC: Boolean(row.includes_all_dlc),
    isGotyEdition: Boolean(row.is_goty_edition),
    isYorhaEdition: Boolean(row.is_yorha_edition),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function mapPublicGame(row: GameRow): PublicGame {
  const { dropboxPath: _dropboxPath, ...game } = mapGame(row);
  return game;
}

export function mapActivationCode(row: ActivationCodeRow, devices: DeviceRow[] = []): ActivationCode {
  const disabled = Boolean(row.disabled);
  return {
    id: row.id,
    code: row.code,
    assignedName: row.assigned_name || "",
    maxUses: row.max_uses,
    uses: row.uses,
    enabled: !disabled,
    disabled,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? null,
    devices: devices.map(mapDevice)
  };
}

export function mapDevice(row: DeviceRow): ActivatedDevice {
  return {
    id: row.id,
    label: row.label,
    platform: row.platform || "",
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at
  };
}
