import { nanoid } from "nanoid";
import { z } from "zod";
import crypto from "node:crypto";
import type { AppConfig } from "./config.js";
import type { AppDatabase } from "./db.js";
import { DropboxFileTooLargeError, type DropboxService } from "./dropbox.js";
import { mapAppRelease, type AppRelease, type AppReleaseRow } from "./models.js";
import { isNewerSemver, parseSemver } from "./version.js";
import {
  appUpdateManifestSchema,
  installerFileNameFromPath,
  serializeAppUpdateManifest,
  versionedInstallerFileName,
  type AppUpdateManifest
} from "@game-manager/shared";

/** Error carrying an HTTP status code and an admin-friendly message. */
export class ReleaseError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "ReleaseError";
    this.statusCode = statusCode;
  }
}

export type ReleaseDependencies = {
  config: AppConfig;
  database: AppDatabase;
  dropbox: DropboxService;
};

export const releaseInputSchema = z.object({
  version: z.string().trim().min(1).max(40),
  installerSource: z.string().trim().min(1).max(2_000),
  notes: z.string().trim().max(2_000).default("")
});

export const releasePublishSchema = releaseInputSchema.extend({
  validationToken: z.string().trim().min(1).max(8_000)
});

// `notes` has a schema default, so the parsed value may arrive without it.
export type ReleaseInput = {
  version: string;
  installerSource: string;
  notes?: string;
};

export type ReleasePreview = {
  version: string;
  currentVersion: string | null;
  isNewer: boolean;
  isExe: boolean;
  installerPath: string;
  installerFileName: string;
  installerName: string;
  sizeBytes: number;
  sha256: string;
  notes: string;
  dropboxRev: string | null;
  dropboxRevision: string | null;
  dropboxContentHash: string | null;
  dropboxServerModified: string | null;
  validationToken: string;
};

export type CurrentReleaseInfo = {
  version: string;
  installerPath: string;
  installerFileName: string;
  installerName: string;
  sha256: string;
  notes: string;
  sizeBytes: number | null;
  existsInDropbox: boolean;
  publishedAt: string | null;
  dropboxRev: string | null;
  dropboxRevision: string | null;
  dropboxContentHash: string | null;
  dropboxServerModified: string | null;
};

export type ReleasesOverview = {
  configured: boolean;
  current: CurrentReleaseInfo | null;
  currentError: string | null;
  history: AppRelease[];
};

const updateManifestSchema = appUpdateManifestSchema;

/** Read + validate the desktop updater manifest from Dropbox. Throws ReleaseError on any problem. */
export async function loadUpdateManifest(
  dropbox: DropboxService,
  manifestPath: string
): Promise<AppUpdateManifest> {
  if (!manifestPath) {
    throw new ReleaseError("App updates are not configured on the server.", 503);
  }
  let raw: string;
  try {
    raw = await dropbox.downloadFileText(manifestPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read the update manifest.";
    throw new ReleaseError(message, 503);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ReleaseError("Update manifest is not valid JSON.", 503);
  }
  const result = updateManifestSchema.safeParse(parsed);
  if (!result.success) {
    throw new ReleaseError(result.error.issues[0]?.message ?? "Update manifest is invalid.", 400);
  }
  const manifest = result.data;
  if (!parseSemver(manifest.version)) {
    throw new ReleaseError("Update manifest version must look like 1.2.3.", 503);
  }
  if (manifest.installerSize <= 0) {
    throw new ReleaseError("Update manifest installerSize must be a positive byte count.", 503);
  }
  return manifest;
}

// Single-process guard so two admin publishes cannot race on the same manifest.
let publishInProgress = false;

function acquirePublishLock(): void {
  if (publishInProgress) {
    throw new ReleaseError("Another release is currently being published.", 409);
  }
  publishInProgress = true;
}

function releasePublishLock(): void {
  publishInProgress = false;
}

function assertUpdatesConfigured(config: AppConfig): string {
  const manifestPath = config.DROPBOX_UPDATE_MANIFEST_PATH;
  if (!manifestPath) {
    throw new ReleaseError(
      "App updates are not configured. Set DROPBOX_UPDATE_MANIFEST_PATH on the server first.",
      503
    );
  }
  return manifestPath;
}

type ValidationTokenPayload = {
  version: string;
  installerSource: string;
  notes: string;
  installerPath: string;
  installerFileName: string;
  sizeBytes: number;
  sha256: string;
  dropboxRev: string | null;
  dropboxContentHash: string | null;
  dropboxServerModified: string | null;
  expiresAt: number;
};

function base64UrlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function signValidationPayload(config: AppConfig, payload: ValidationTokenPayload): string {
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = crypto.createHmac("sha256", config.JWT_SECRET).update(body).digest("base64url");
  return `${body}.${signature}`;
}

function readValidationPayload(config: AppConfig, token: string): ValidationTokenPayload {
  const [body, signature] = token.split(".");
  if (!body || !signature) {
    throw new ReleaseError("Validate the release again before publishing.");
  }
  const expected = crypto.createHmac("sha256", config.JWT_SECRET).update(body).digest("base64url");
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
    throw new ReleaseError("Validate the release again before publishing.");
  }
  let parsed: ValidationTokenPayload;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ValidationTokenPayload;
  } catch {
    throw new ReleaseError("Validate the release again before publishing.");
  }
  if (!parsed.expiresAt || parsed.expiresAt < Date.now()) {
    throw new ReleaseError("Validation expired. Validate the release again before publishing.");
  }
  return parsed;
}

/** Resolve a canonical Dropbox file path from either a direct path or an HTTPS Dropbox shared link. */
async function resolveInstallerMetadata(
  dropbox: DropboxService,
  installerSource: string
): Promise<{
  installerPath: string;
  apiPath: string;
  name: string;
  size: number;
  rev: string | null;
  contentHash: string | null;
  serverModified: string | null;
}> {
  const source = installerSource.trim();
  if (!source) {
    throw new ReleaseError("Enter a valid Dropbox path or Dropbox shared link.");
  }

  let canonicalPath = source;
  if (/^https?:\/\//i.test(source)) {
    canonicalPath = await resolveSharedLink(dropbox, source);
  } else {
    if (!source.startsWith("/")) {
      throw new ReleaseError(
        "Enter a valid Dropbox path (starting with /) or a Dropbox shared link."
      );
    }
    if (source.includes("..")) {
      throw new ReleaseError("Enter a valid Dropbox path or Dropbox shared link.");
    }
  }

  let metadata;
  try {
    metadata = await dropbox.getFileMetadata(canonicalPath);
  } catch {
    throw new ReleaseError("The Dropbox installer could not be found.", 404);
  }
  if (!metadata.pathDisplay.startsWith("/")) {
    throw new ReleaseError("The Dropbox installer path could not be resolved.");
  }
  return {
    installerPath: metadata.pathDisplay,
    apiPath: metadata.pathLower || metadata.pathDisplay,
    name: metadata.name,
    size: metadata.size,
    rev: metadata.rev ?? null,
    contentHash: metadata.contentHash ?? null,
    serverModified: metadata.serverModified ?? null
  };
}

async function resolveSharedLink(dropbox: DropboxService, url: string): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ReleaseError("Enter a valid Dropbox path or Dropbox shared link.");
  }
  if (parsed.protocol !== "https:") {
    throw new ReleaseError("Dropbox shared links must use https.");
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "dropbox.com" && !host.endsWith(".dropbox.com")) {
    throw new ReleaseError("Only Dropbox shared links are allowed.");
  }
  try {
    return await dropbox.resolveSharedLinkPath(url);
  } catch {
    throw new ReleaseError("The Dropbox installer could not be found.", 404);
  }
}

async function readCurrentManifestSafe(
  dropbox: DropboxService,
  config: AppConfig
): Promise<AppUpdateManifest | null> {
  if (!config.DROPBOX_UPDATE_MANIFEST_PATH) return null;
  try {
    return await loadUpdateManifest(dropbox, config.DROPBOX_UPDATE_MANIFEST_PATH);
  } catch {
    return null;
  }
}

function activeReleaseRow(database: AppDatabase): AppReleaseRow | null {
  return database.get<AppReleaseRow>("SELECT * FROM app_releases WHERE active = 1 ORDER BY published_at DESC LIMIT 1");
}

async function currentPublishedVersion(
  deps: ReleaseDependencies
): Promise<string | null> {
  const manifest = await readCurrentManifestSafe(deps.dropbox, deps.config);
  if (manifest?.version) return manifest.version;
  const active = activeReleaseRow(deps.database);
  return active?.version ?? null;
}

export async function validateRelease(
  deps: ReleaseDependencies,
  input: ReleaseInput
): Promise<ReleasePreview> {
  assertUpdatesConfigured(deps.config);

  const version = input.version.trim();
  if (!parseSemver(version)) {
    throw new ReleaseError("Enter a valid semantic version, e.g. 1.2.3.");
  }

  const metadata = await resolveInstallerMetadata(
    deps.dropbox,
    input.installerSource
  );
  const { installerPath, apiPath, name, size } = metadata;

  const isExe = /\.exe$/i.test(name) || /\.exe$/i.test(installerPath);
  if (!isExe) {
    throw new ReleaseError("The selected file must be a Windows installer EXE.");
  }
  const expectedName = versionedInstallerFileName(version);
  const resolvedName = installerFileNameFromPath(installerPath);
  if (resolvedName.toLowerCase() !== expectedName.toLowerCase() && name.toLowerCase() !== expectedName.toLowerCase()) {
    throw new ReleaseError(
      `Installer filename must be ${expectedName} (unique immutable path per version). Got ${resolvedName}.`
    );
  }
  if (!Number.isFinite(size) || size <= 0) {
    throw new ReleaseError("The Dropbox installer could not be found.", 404);
  }
  if (size > deps.config.MAX_UPDATE_INSTALLER_SIZE_BYTES) {
    throw new ReleaseError("The installer exceeds the configured maximum size.");
  }

  // Always hash from the real Dropbox bytes; never trust a browser-provided hash.
  let hashResult;
  try {
    hashResult = await deps.dropbox.hashFile(apiPath, deps.config.MAX_UPDATE_INSTALLER_SIZE_BYTES, size);
  } catch (error) {
    if (error instanceof DropboxFileTooLargeError) {
      throw new ReleaseError("The installer exceeds the configured maximum size.");
    }
    const detail = error instanceof Error ? error.message.trim() : "";
    console.error("[releases] installer hash failed", {
      installerPath,
      expectedSize: size,
      detail: detail || "unknown"
    });
    if (
      detail.startsWith("Dropbox ") ||
      detail.startsWith("This Dropbox ") ||
      detail.includes("access token") ||
      detail.includes("HTML page") ||
      detail.includes("streamed") ||
      detail.includes("HTTP ")
    ) {
      throw new ReleaseError(detail, 502);
    }
    throw new ReleaseError(
      detail
        ? `The Dropbox installer could not be read for verification. ${detail}`
        : "The Dropbox installer could not be read for verification.",
      502
    );
  }

  const currentVersion = await currentPublishedVersion(deps);
  const isNewer = currentVersion ? isNewerSemver(version, currentVersion) : true;
  const notes = (input.notes ?? "").trim();
  const dropboxRevision = metadata.rev ?? hashResult.rev ?? null;
  const previewWithoutToken = {
    version,
    currentVersion,
    isNewer,
    isExe,
    installerPath,
    installerFileName: expectedName,
    installerName: expectedName,
    sizeBytes: hashResult.size,
    sha256: hashResult.sha256.toLowerCase(),
    notes,
    dropboxRev: dropboxRevision,
    dropboxRevision,
    dropboxContentHash: metadata.contentHash ?? hashResult.contentHash ?? null,
    dropboxServerModified: metadata.serverModified ?? hashResult.serverModified ?? null
  };
  const validationToken = signValidationPayload(deps.config, {
    version: previewWithoutToken.version,
    installerSource: input.installerSource.trim(),
    notes: previewWithoutToken.notes,
    installerPath: previewWithoutToken.installerPath,
    installerFileName: previewWithoutToken.installerFileName,
    sizeBytes: previewWithoutToken.sizeBytes,
    sha256: previewWithoutToken.sha256,
    dropboxRev: previewWithoutToken.dropboxRev,
    dropboxContentHash: previewWithoutToken.dropboxContentHash,
    dropboxServerModified: previewWithoutToken.dropboxServerModified,
    expiresAt: Date.now() + 15 * 60 * 1000
  });

  return {
    ...previewWithoutToken,
    validationToken
  };
}

function buildManifest(preview: {
  version: string;
  installerPath: string;
  sha256: string;
  notes: string;
  sizeBytes: number;
  installerFileName?: string;
  dropboxRev?: string | null;
  dropboxRevision?: string | null;
  publishedAt?: string;
}): AppUpdateManifest {
  const installerName = preview.installerFileName || versionedInstallerFileName(preview.version);
  return {
    version: preview.version,
    installerPath: preview.installerPath,
    installerName,
    installerSize: preview.sizeBytes,
    sha256: preview.sha256.toLowerCase(),
    publishedAt: preview.publishedAt || new Date().toISOString(),
    dropboxRevision: preview.dropboxRevision ?? preview.dropboxRev ?? undefined,
    notes: preview.notes.trim() || undefined
  };
}

function serializeManifest(manifest: AppUpdateManifest): string {
  return serializeAppUpdateManifest(manifest);
}

/** Best-effort copy of the current manifest to a .bak sibling so the previous release is retained. */
async function backupCurrentManifest(dropbox: DropboxService, manifestPath: string): Promise<void> {
  try {
    const raw = await dropbox.downloadFileText(manifestPath);
    await dropbox.uploadFileText(`${manifestPath}.bak`, raw);
  } catch {
    // The manifest may not exist yet (first publish) — backups are best-effort only.
  }
}

export async function publishRelease(
  deps: ReleaseDependencies,
  input: ReleaseInput & { validationToken: string }
): Promise<{ release: AppRelease; manifest: AppUpdateManifest }> {
  const manifestPath = assertUpdatesConfigured(deps.config);
  acquirePublishLock();
  try {
    const validated = readValidationPayload(deps.config, input.validationToken);
    const requested = {
      version: input.version.trim(),
      installerSource: input.installerSource.trim(),
      notes: (input.notes ?? "").trim()
    };
    if (
      validated.version !== requested.version ||
      validated.installerSource !== requested.installerSource ||
      validated.notes !== requested.notes
    ) {
      throw new ReleaseError("The release form changed after validation. Validate the release again.");
    }

    const metadata = await resolveInstallerMetadata(deps.dropbox, requested.installerSource);
    if (
      metadata.installerPath !== validated.installerPath ||
      metadata.name !== validated.installerFileName ||
      metadata.size !== validated.sizeBytes ||
      (validated.dropboxRev && metadata.rev !== validated.dropboxRev) ||
      (validated.dropboxContentHash && metadata.contentHash !== validated.dropboxContentHash) ||
      (validated.dropboxServerModified && metadata.serverModified !== validated.dropboxServerModified)
    ) {
      throw new ReleaseError("The installer changed after validation. Revalidate the release before publishing.", 409);
    }

    // Re-hash after the metadata check so Publish is tied to the exact validated bytes.
    const hashResult = await deps.dropbox.hashFile(
      metadata.apiPath,
      deps.config.MAX_UPDATE_INSTALLER_SIZE_BYTES,
      validated.sizeBytes
    );
    if (
      hashResult.sha256.toLowerCase() !== validated.sha256 ||
      hashResult.size !== validated.sizeBytes
    ) {
      throw new ReleaseError("The installer changed after validation. Revalidate the release before publishing.", 409);
    }

    const currentVersion = await currentPublishedVersion(deps);
    if (currentVersion && !isNewerSemver(validated.version, currentVersion)) {
      throw new ReleaseError("Version must be newer than the currently published version.");
    }

    const manifest = buildManifest(validated);
    await backupCurrentManifest(deps.dropbox, manifestPath);

    try {
      await deps.dropbox.uploadFileText(manifestPath, serializeManifest(manifest));
    } catch {
      throw new ReleaseError("The release could not be published. The current release was not changed.", 502);
    }

    const id = nanoid();
    const timestamp = new Date().toISOString();
    deps.database.transaction(() => {
      deps.database.run("UPDATE app_releases SET active = 0 WHERE active = 1");
      deps.database.run(
        `INSERT INTO app_releases (
           id, version, installer_path, installer_file_name, sha256, size_bytes,
           dropbox_rev, dropbox_content_hash, dropbox_server_modified, notes,
           active, rolled_back_from, rolled_back_at, published_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, NULL, ?, ?)`,
        [
          id,
          validated.version,
          validated.installerPath,
          validated.installerFileName,
          validated.sha256.toLowerCase(),
          validated.sizeBytes,
          validated.dropboxRev,
          validated.dropboxContentHash,
          validated.dropboxServerModified,
          validated.notes,
          timestamp,
          timestamp
        ]
      );
    });

    const row = deps.database.get<AppReleaseRow>("SELECT * FROM app_releases WHERE id = ?", [id]);
    return { release: row ? mapAppRelease(row) : ({} as AppRelease), manifest };
  } finally {
    releasePublishLock();
  }
}

/** Remove a release from admin history. Active releases must be rolled back or superseded first. */
export async function deleteRelease(
  deps: ReleaseDependencies,
  releaseId: string
): Promise<{ deleted: true; version: string }> {
  const row = deps.database.get<AppReleaseRow>("SELECT * FROM app_releases WHERE id = ?", [releaseId]);
  if (!row) {
    throw new ReleaseError("Release not found.", 404);
  }
  if (row.active) {
    throw new ReleaseError(
      "The active release cannot be deleted. Roll back to another version or publish a newer release first.",
      409
    );
  }

  deps.database.run("DELETE FROM app_releases WHERE id = ?", [releaseId]);
  return { deleted: true, version: row.version };
}

export async function rollbackRelease(
  deps: ReleaseDependencies,
  releaseId: string
): Promise<{ release: AppRelease; manifest: AppUpdateManifest }> {
  const manifestPath = assertUpdatesConfigured(deps.config);
  const row = deps.database.get<AppReleaseRow>("SELECT * FROM app_releases WHERE id = ?", [releaseId]);
  if (!row) {
    throw new ReleaseError("Release not found.", 404);
  }

  // Confirm the installer still exists before touching the live manifest.
  try {
    const metadata = await deps.dropbox.getFileMetadata(row.installer_path);
    if (
      row.dropbox_rev && metadata.rev !== row.dropbox_rev ||
      row.dropbox_content_hash && metadata.contentHash !== row.dropbox_content_hash ||
      row.dropbox_server_modified && metadata.serverModified !== row.dropbox_server_modified
    ) {
      throw new ReleaseError(
        "The installer for this release changed in Dropbox. Rollback was blocked.",
        409
      );
    }
  } catch {
    throw new ReleaseError(
      "The installer for this release no longer exists or changed in Dropbox. Rollback was blocked.",
      409
    );
  }

  acquirePublishLock();
  try {
    const manifest = buildManifest({
      version: row.version,
      installerPath: row.installer_path,
      sha256: row.sha256,
      notes: row.notes || "",
      sizeBytes: Number(row.size_bytes) || 0,
      installerFileName: row.installer_file_name,
      dropboxRev: row.dropbox_rev,
      dropboxRevision: row.dropbox_rev,
      publishedAt: row.published_at
    });

    await backupCurrentManifest(deps.dropbox, manifestPath);
    try {
      await deps.dropbox.uploadFileText(manifestPath, serializeManifest(manifest));
    } catch {
      throw new ReleaseError("The release could not be published. The current release was not changed.", 502);
    }

    const previousActive = activeReleaseRow(deps.database);
    const timestamp = new Date().toISOString();
    deps.database.transaction(() => {
      deps.database.run("UPDATE app_releases SET active = 0 WHERE active = 1");
      deps.database.run(
        "UPDATE app_releases SET active = 1, rolled_back_from = ?, rolled_back_at = ? WHERE id = ?",
        [previousActive && previousActive.id !== row.id ? previousActive.version : null, timestamp, row.id]
      );
    });

    const updated = deps.database.get<AppReleaseRow>("SELECT * FROM app_releases WHERE id = ?", [row.id]);
    return { release: updated ? mapAppRelease(updated) : mapAppRelease(row), manifest };
  } finally {
    releasePublishLock();
  }
}

export async function getReleasesOverview(deps: ReleaseDependencies): Promise<ReleasesOverview> {
  const configured = Boolean(deps.config.DROPBOX_UPDATE_MANIFEST_PATH);
  const historyRows = deps.database.query<AppReleaseRow>(
    "SELECT * FROM app_releases ORDER BY published_at DESC"
  );
  const history = historyRows.map(mapAppRelease);

  if (!configured) {
    return { configured: false, current: null, currentError: null, history };
  }

  let manifest: AppUpdateManifest;
  try {
    manifest = await loadUpdateManifest(deps.dropbox, deps.config.DROPBOX_UPDATE_MANIFEST_PATH);
  } catch {
    return {
      configured: true,
      current: null,
      currentError: "Could not read the current update manifest from Dropbox.",
      history
    };
  }

  let existsInDropbox = false;
  let sizeBytes: number | null = null;
  let liveRev: string | null = null;
  let liveContentHash: string | null = null;
  let liveServerModified: string | null = null;
  try {
    const meta = await deps.dropbox.getFileMetadata(manifest.installerPath);
    existsInDropbox = true;
    sizeBytes = meta.size > 0 ? meta.size : null;
    liveRev = meta.rev ?? null;
    liveContentHash = meta.contentHash ?? null;
    liveServerModified = meta.serverModified ?? null;
  } catch {
    existsInDropbox = false;
  }

  const matching = history.find((item) => item.version === manifest.version && item.active) ??
    history.find((item) => item.version === manifest.version) ??
    null;

  return {
    configured: true,
    current: {
      version: manifest.version,
      installerPath: manifest.installerPath,
      installerFileName: manifest.installerName,
      installerName: manifest.installerName,
      sha256: manifest.sha256,
      notes: manifest.notes ?? "",
      sizeBytes: manifest.installerSize || sizeBytes || matching?.sizeBytes || null,
      existsInDropbox,
      publishedAt: manifest.publishedAt || matching?.publishedAt || null,
      dropboxRev: manifest.dropboxRevision ?? matching?.dropboxRev ?? liveRev,
      dropboxRevision: manifest.dropboxRevision ?? matching?.dropboxRev ?? liveRev,
      dropboxContentHash: matching?.dropboxContentHash ?? liveContentHash,
      dropboxServerModified: matching?.dropboxServerModified ?? liveServerModified
    },
    currentError: null,
    history
  };
}
