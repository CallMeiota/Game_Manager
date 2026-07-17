import { z } from "zod";

/** Stable error codes for update check / download / install / helper handoff. */
export const AppUpdateErrorCode = {
  UPDATES_DISABLED: "UPDATES_DISABLED",
  MANIFEST_INVALID: "MANIFEST_INVALID",
  UPDATE_INSTALLER_CHANGED: "UPDATE_INSTALLER_CHANGED",
  CHECKSUM_MISMATCH: "CHECKSUM_MISMATCH",
  SIZE_MISMATCH: "SIZE_MISMATCH",
  PARTIAL_REUSE_FORBIDDEN: "PARTIAL_REUSE_FORBIDDEN",
  DOWNLOAD_FAILED: "DOWNLOAD_FAILED",
  UPDATER_MISSING: "UPDATER_MISSING",
  INSTALLER_NOT_VERIFIED: "INSTALLER_NOT_VERIFIED",
  LAUNCHER_BUSY: "LAUNCHER_BUSY",
  INVALID_ARGS: "INVALID_ARGS",
  NOT_NEWER: "NOT_NEWER"
} as const;

export type AppUpdateErrorCode = (typeof AppUpdateErrorCode)[keyof typeof AppUpdateErrorCode];

const sha256Schema = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{64}$/, "sha256 must be a 64-character hex digest.")
  .transform((value) => value.toLowerCase());

const dropboxPathSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((value) => value.startsWith("/") && !value.includes(".."), {
    message: "installerPath must be an absolute Dropbox path without '..'."
  });

/** Dropbox `latest.json` for desktop installer updates (v2 shape). */
export type AppUpdateManifest = {
  version: string;
  installerPath: string;
  installerName: string;
  installerSize: number;
  sha256: string;
  publishedAt: string;
  dropboxRevision?: string;
  notes?: string;
};

/**
 * Zod schema that accepts the v2 manifest and legacy fields (`dropboxRev`, missing
 * `installerName` / `installerSize` / `publishedAt`) then normalizes to AppUpdateManifest.
 */
export const appUpdateManifestSchema = z
  .object({
    version: z.string().trim().min(1).max(40),
    installerPath: dropboxPathSchema,
    installerName: z.string().trim().min(1).max(260).optional(),
    installerSize: z.number().int().positive().optional(),
    sha256: sha256Schema,
    publishedAt: z.string().trim().min(1).max(80).optional(),
    notes: z.string().trim().max(2_000).optional(),
    dropboxRevision: z.string().trim().min(1).max(120).optional(),
    /** Legacy pin field — readers map this to dropboxRevision. */
    dropboxRev: z.string().trim().min(1).max(120).optional(),
    dropboxContentHash: z.string().trim().min(1).max(200).optional(),
    dropboxServerModified: z.string().trim().min(1).max(80).optional()
  })
  .transform((raw): AppUpdateManifest => {
    const installerName =
      raw.installerName?.trim() ||
      installerFileNameFromPath(raw.installerPath);
    return {
      version: raw.version,
      installerPath: raw.installerPath,
      installerName,
      installerSize: raw.installerSize ?? 0,
      sha256: raw.sha256,
      publishedAt: raw.publishedAt?.trim() || new Date(0).toISOString(),
      dropboxRevision: raw.dropboxRevision ?? raw.dropboxRev,
      notes: raw.notes
    };
  });

export type AppUpdateCheckResponse = {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion: string | null;
  notes: string | null;
  sha256: string | null;
  installerFileName: string | null;
  installerName: string | null;
  sizeBytes: number | null;
  dropboxRevision: string | null;
  publishedAt: string | null;
  errorCode?: AppUpdateErrorCode | null;
};

export type AppUpdateDownloadResponse = {
  url: string;
  expiresAt: string | null;
  version: string;
  sha256: string;
  installerFileName: string;
  installerName: string;
  sizeBytes: number;
  notes: string | null;
  dropboxRevision: string | null;
  publishedAt: string | null;
};

export type ReleaseValidateRequest = {
  version: string;
  installerSource: string;
  notes?: string;
};

export type ReleaseValidateResponse = {
  version: string;
  currentVersion: string | null;
  isNewer: boolean;
  isExe: boolean;
  installerPath: string;
  installerName: string;
  installerFileName: string;
  sizeBytes: number;
  sha256: string;
  notes: string;
  dropboxRevision: string | null;
  dropboxContentHash: string | null;
  dropboxServerModified: string | null;
  validationToken: string;
};

export type ReleasePublishRequest = ReleaseValidateRequest & {
  validationToken: string;
};

export type ReleaseHistoryItem = {
  id: string;
  version: string;
  installerPath: string;
  installerName: string;
  sha256: string;
  sizeBytes: number;
  dropboxRevision: string | null;
  notes: string;
  active: boolean;
  rolledBackFrom: string | null;
  rolledBackAt: string | null;
  publishedAt: string;
  createdAt: string;
};

export type AppUpdateProgressEvent = {
  state: "preparing" | "downloading" | "verifying" | "ready" | "failed" | "cancelled" | "handing_off";
  percent: number;
  receivedBytes?: number;
  totalBytes?: number | null;
  version?: string;
  filePath?: string;
  errorCode?: AppUpdateErrorCode;
  message?: string;
  expectedSha256?: string;
  actualSha256?: string;
  expectedSize?: number;
  actualSize?: number;
};

/**
 * Fixed argv contract for GameManagerUpdater.exe.
 * Paths must already be absolute and confined by the launcher before spawn.
 */
export type UpdaterLaunchArgs = {
  /** Absolute path to the verified NSIS setup EXE under Updates. */
  installerPath: string;
  /** Lowercase hex SHA-256 the helper must re-verify before running. */
  sha256: string;
  /** Exact byte size expected. */
  installerSize: number;
  /** Absolute path to Game Manager.exe to relaunch after install. */
  relaunchPath: string;
  /** Launcher process id to wait for before installing. */
  waitForPid: number;
  /** Optional Updates directory to clean after success. */
  updatesDir?: string;
  /** Optional absolute path to Game Manager icon (PNG/ICO) for the updater window. */
  iconPath?: string;
};

export const updaterLaunchArgsSchema = z.object({
  installerPath: z.string().trim().min(1).max(520),
  sha256: sha256Schema,
  installerSize: z.number().int().positive(),
  relaunchPath: z.string().trim().min(1).max(520),
  waitForPid: z.number().int().positive(),
  updatesDir: z.string().trim().min(1).max(520).optional(),
  iconPath: z.string().trim().min(1).max(520).optional()
});

export const releaseValidateRequestSchema = z.object({
  version: z.string().trim().min(1).max(40),
  installerSource: z.string().trim().min(1).max(2_000),
  notes: z.string().trim().max(2_000).default("")
});

export const releasePublishRequestSchema = releaseValidateRequestSchema.extend({
  validationToken: z.string().trim().min(1).max(8_000)
});

export function installerFileNameFromPath(installerPath: string): string {
  const normalized = installerPath.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  return parts[parts.length - 1] || "Game-Manager-Setup.exe";
}

/** Expected Dropbox / local installer name for a semver build. */
export function versionedInstallerFileName(version: string): string {
  return `Game-Manager-Setup-${version}.exe`;
}

/** Serialize the v2 manifest for Dropbox upload (always writes the new shape). */
export function serializeAppUpdateManifest(manifest: AppUpdateManifest): string {
  const body: Record<string, string | number> = {
    version: manifest.version,
    installerPath: manifest.installerPath,
    installerName: manifest.installerName,
    installerSize: manifest.installerSize,
    sha256: manifest.sha256.toLowerCase(),
    publishedAt: manifest.publishedAt
  };
  if (manifest.dropboxRevision) {
    body.dropboxRevision = manifest.dropboxRevision;
  }
  if (manifest.notes?.trim()) {
    body.notes = manifest.notes.trim();
  }
  return `${JSON.stringify(body, null, 2)}\n`;
}

/** Parse argv flags used by GameManagerUpdater.exe (`--key=value`). */
export function parseUpdaterLaunchArgsFromArgv(argv: string[]): UpdaterLaunchArgs {
  const map = new Map<string, string>();
  for (const arg of argv) {
    const match = /^--([^=]+)=(.*)$/.exec(arg);
    if (match) {
      map.set(match[1], match[2]);
    }
  }
  const parsed = updaterLaunchArgsSchema.safeParse({
    installerPath: map.get("installerPath"),
    sha256: map.get("sha256"),
    installerSize: Number(map.get("installerSize")),
    relaunchPath: map.get("relaunchPath"),
    waitForPid: Number(map.get("waitForPid")),
    updatesDir: map.get("updatesDir") || undefined,
    iconPath: map.get("iconPath") || undefined
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid updater arguments.");
  }
  return parsed.data;
}

export function formatUpdaterLaunchArgv(args: UpdaterLaunchArgs): string[] {
  const flags = [
    `--installerPath=${args.installerPath}`,
    `--sha256=${args.sha256}`,
    `--installerSize=${args.installerSize}`,
    `--relaunchPath=${args.relaunchPath}`,
    `--waitForPid=${args.waitForPid}`
  ];
  if (args.updatesDir) {
    flags.push(`--updatesDir=${args.updatesDir}`);
  }
  if (args.iconPath) {
    flags.push(`--iconPath=${args.iconPath}`);
  }
  return flags;
}
