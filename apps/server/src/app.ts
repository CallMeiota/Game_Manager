import crypto from "node:crypto";
import path from "node:path";
import cors from "cors";
import express, { type NextFunction, type Request, type RequestHandler, type Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { nanoid } from "nanoid";
import { z } from "zod";
import type { AppConfig } from "./config.js";
import { requireAdmin, requireDevice, secureCompare, signAdminToken, signDeviceToken, type AuthenticatedRequest } from "./auth.js";
import type { AppDatabase } from "./db.js";
import type { DropboxService } from "./dropbox.js";
import { adminPage } from "./adminPage.js";
import {
  mapActivationCode,
  mapDevice,
  mapGame,
  mapPublicGame,
  resolveGameStatus,
  stripArchiveNameFromExecutablePath,
  type ActivationCodeRow,
  type DeviceRow,
  type GameRow
} from "./models.js";
import { isNewerSemver, parseSemver } from "./version.js";
import type { AppUpdateManifest } from "@game-manager/shared";
import {
  deleteRelease,
  getReleasesOverview,
  loadUpdateManifest,
  publishRelease,
  releaseInputSchema,
  releasePublishSchema,
  rollbackRelease,
  validateRelease,
  ReleaseError,
  type ReleaseDependencies
} from "./releases.js";

type AppDependencies = {
  config: AppConfig;
  database: AppDatabase;
  dropbox: DropboxService;
};

type DownloadEventRow = {
  id: string;
  game_id: string;
  game_title: string | null;
  device_id: string | null;
  device_label: string | null;
  created_at: string;
};

const activationSchema = z.object({
  code: z.string().trim().min(4).max(64),
  deviceLabel: z.string().trim().min(1).max(120).default("Windows PC"),
  platform: z.string().trim().max(40).default("")
});

const adminLoginSchema = z.object({
  password: z.string().min(1)
});

const gameInputSchema = z
  .object({
    title: z.string().trim().max(140).default(""),
    description: z.string().trim().max(2_000).default(""),
    thumbnailUrl: z.string().trim().default(""),
    dropboxPath: z.string().trim().max(500).default(""),
    version: z.string().trim().max(80).default(""),
    hideVersion: z.boolean().default(false),
    sizeLabel: z.string().trim().max(80).default(""),
    executableRelativePath: z.string().trim().max(260).default(""),
    enabled: z.boolean().optional(),
    status: z.enum(["draft", "published", "disabled"]).optional(),
    isDeluxeEdition: z.boolean().default(false),
    includesAllDLC: z.boolean().default(false),
    isGotyEdition: z.boolean().default(false),
    isYorhaEdition: z.boolean().default(false)
  })
  .superRefine((data, ctx) => {
    const status = resolveGameStatus({ status: data.status, enabled: data.enabled });
    if (status === "draft") {
      return;
    }

    if (!data.title) {
      ctx.addIssue({ code: "custom", message: "Title is required to publish.", path: ["title"] });
    }
    if (!data.description) {
      ctx.addIssue({ code: "custom", message: "Description is required to publish.", path: ["description"] });
    }
    if (!data.thumbnailUrl) {
      ctx.addIssue({ code: "custom", message: "Thumbnail URL is required to publish.", path: ["thumbnailUrl"] });
    } else if (!z.string().url().safeParse(data.thumbnailUrl).success) {
      ctx.addIssue({ code: "custom", message: "Thumbnail must be a valid URL.", path: ["thumbnailUrl"] });
    }
    if (!data.dropboxPath) {
      ctx.addIssue({ code: "custom", message: "Dropbox path is required to publish.", path: ["dropboxPath"] });
    }
    if (!data.executableRelativePath) {
      ctx.addIssue({
        code: "custom",
        message: "Executable path is required to publish (relative path inside the zip, e.g. Game.exe).",
        path: ["executableRelativePath"]
      });
    } else if (data.executableRelativePath.includes("..") || path.isAbsolute(data.executableRelativePath)) {
      ctx.addIssue({
        code: "custom",
        message: "Executable path must be a relative path inside the archive (no .. or absolute paths).",
        path: ["executableRelativePath"]
      });
    }
  })
  .transform((data) => {
    const status = resolveGameStatus({ status: data.status, enabled: data.enabled });
    return {
      ...data,
      title: data.title || (status === "draft" ? "Untitled draft" : data.title),
      executableRelativePath: stripArchiveNameFromExecutablePath(data.executableRelativePath),
      status
    };
  });

const codeCreateSchema = z.object({
  count: z.number().int().min(1).max(50).default(1),
  maxUses: z.number().int().min(1).max(500).default(1),
  assignedName: z.string().trim().max(80).default(""),
  expiresAt: z.string().datetime().nullable().optional()
});

const codeUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    assignedName: z.string().trim().max(80).optional(),
    /** When true, sets uses back to 0 so the code can activate devices again. */
    resetUses: z.literal(true).optional()
  })
  .refine(
    (data) => data.enabled !== undefined || data.assignedName !== undefined || data.resetUses === true,
    {
      message: "Provide enabled, assignedName, and/or resetUses."
    }
  );

const dropboxValidateSchema = z.object({
  dropboxPath: z.string().trim().min(1).max(500)
});

const updateCheckSchema = z.object({
  currentVersion: z.string().trim().min(1).max(40)
});

function asyncRoute(handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res, next).catch(next);
  };
}

function now(): string {
  return new Date().toISOString();
}

function randomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(12);
  const raw = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  return `GM-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size <= 0) {
    return "Size unknown";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = size;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function parseValidation<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? "Invalid request.";
    throw Object.assign(new Error(message), { statusCode: 400 });
  }
  return result.data;
}

function manifestInstallerChanged(
  manifest: AppUpdateManifest,
  meta: { size: number; rev?: string | null; contentHash?: string | null; serverModified?: string | null }
): boolean {
  return Boolean(
    (manifest.installerSize > 0 && meta.size > 0 && manifest.installerSize !== meta.size) ||
      (manifest.dropboxRevision && meta.rev !== manifest.dropboxRevision)
  );
}

export function createApp({ config, database, dropbox }: AppDependencies) {
  const app = express();
  const releaseDeps: ReleaseDependencies = { config, database, dropbox };

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: config.CORS_ORIGIN === "*" ? true : config.CORS_ORIGIN,
      credentials: false
    })
  );
  app.use(express.json({ limit: "1mb" }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 80,
    standardHeaders: true,
    legacyHeaders: false
  }) as unknown as RequestHandler;
  const downloadLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false
  }) as unknown as RequestHandler;
  const releaseLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false
  }) as unknown as RequestHandler;

  app.get("/health", (_req, res) => {
    res.json({ ok: true, name: "Game Manager", time: now() });
  });

  app.get("/admin", (_req, res) => {
    res.type("html").send(adminPage());
  });

  app.post("/api/admin/login", authLimiter, (req, res) => {
    const input = parseValidation(adminLoginSchema, req.body);
    const password = input.password.trim();
    if (!secureCompare(password, config.ADMIN_PASSWORD)) {
      return res.status(401).json({ error: "Invalid admin password." });
    }
    return res.json({ token: signAdminToken(config) });
  });

  app.get("/api/admin/games", requireAdmin(config), (_req, res) => {
    const rows = database.query<GameRow>("SELECT * FROM games ORDER BY created_at DESC");
    res.json(rows.map(mapGame));
  });

  app.get("/api/admin/stats", requireAdmin(config), (_req, res) => {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);

    const totalGames = database.get<{ count: number }>("SELECT COUNT(*) AS count FROM games")?.count ?? 0;
    const publishedGames =
      database.get<{ count: number }>("SELECT COUNT(*) AS count FROM games WHERE status = 'published'")?.count ?? 0;
    const draftGames =
      database.get<{ count: number }>("SELECT COUNT(*) AS count FROM games WHERE status = 'draft'")?.count ?? 0;
    const disabledGames =
      database.get<{ count: number }>("SELECT COUNT(*) AS count FROM games WHERE status = 'disabled'")?.count ?? 0;
    const activeDevices = database.get<{ count: number }>("SELECT COUNT(*) AS count FROM devices")?.count ?? 0;
    const availableCodes =
      database.get<{ count: number }>(
        `SELECT COUNT(*) AS count FROM activation_codes
         WHERE disabled = 0 AND uses < max_uses AND (expires_at IS NULL OR expires_at > ?)`,
        [now()]
      )?.count ?? 0;
    const downloadsThisMonth =
      database.get<{ count: number }>("SELECT COUNT(*) AS count FROM download_events WHERE created_at >= ?", [monthStart.toISOString()])
        ?.count ?? 0;

    res.json({
      totalGames,
      publishedGames,
      draftGames,
      disabledGames,
      activeDevices,
      availableCodes,
      downloadsThisMonth
    });
  });

  app.get("/api/admin/devices", requireAdmin(config), (_req, res) => {
    const rows = database.query<DeviceRow>("SELECT * FROM devices ORDER BY last_seen_at DESC");
    res.json(rows.map(mapDevice));
  });

  app.delete("/api/admin/devices/:id", requireAdmin(config), (req, res) => {
    const existing = database.get<DeviceRow>("SELECT * FROM devices WHERE id = ?", [req.params.id]);
    if (!existing) {
      return res.status(404).json({
        error: "DEVICE_NOT_FOUND",
        message: "Device not found."
      });
    }

    database.transaction(() => {
      database.run("UPDATE download_events SET device_id = NULL WHERE device_id = ?", [req.params.id]);
      database.run("DELETE FROM devices WHERE id = ?", [req.params.id]);
    });

    return res.status(204).send();
  });

  app.get("/api/admin/downloads", requireAdmin(config), (_req, res) => {
    const rows = database.query<DownloadEventRow>(
      `SELECT download_events.id,
              download_events.game_id,
              games.title AS game_title,
              download_events.device_id,
              devices.label AS device_label,
              download_events.created_at
       FROM download_events
       LEFT JOIN games ON games.id = download_events.game_id
       LEFT JOIN devices ON devices.id = download_events.device_id
       ORDER BY download_events.created_at DESC
       LIMIT 100`
    );
    res.json(
      rows.map((row) => ({
        id: row.id,
        gameId: row.game_id,
        gameTitle: row.game_title ?? "Unknown game",
        deviceId: row.device_id,
        deviceLabel: row.device_label ?? "Unknown device",
        createdAt: row.created_at
      }))
    );
  });

  app.get(
    "/api/admin/releases",
    requireAdmin(config),
    asyncRoute(async (_req, res) => {
      const overview = await getReleasesOverview(releaseDeps);
      res.json(overview);
    })
  );

  app.post(
    "/api/admin/releases/validate",
    releaseLimiter,
    requireAdmin(config),
    asyncRoute(async (req, res) => {
      const input = parseValidation(releaseInputSchema, req.body);
      const preview = await validateRelease(releaseDeps, input);
      res.json(preview);
    })
  );

  app.post(
    "/api/admin/releases/publish",
    releaseLimiter,
    requireAdmin(config),
    asyncRoute(async (req, res) => {
      const input = parseValidation(releasePublishSchema, req.body);
      const result = await publishRelease(releaseDeps, input);
      res.status(201).json(result);
    })
  );

  app.post(
    "/api/admin/releases/:id/rollback",
    releaseLimiter,
    requireAdmin(config),
    asyncRoute(async (req, res) => {
      const result = await rollbackRelease(releaseDeps, req.params.id);
      res.json(result);
    })
  );

  app.delete(
    "/api/admin/releases/:id",
    releaseLimiter,
    requireAdmin(config),
    asyncRoute(async (req, res) => {
      const result = await deleteRelease(releaseDeps, req.params.id);
      res.json(result);
    })
  );

  app.post(
    "/api/admin/dropbox/validate",
    requireAdmin(config),
    asyncRoute(async (req, res) => {
      const input = parseValidation(dropboxValidateSchema, req.body);
      const metadata = await dropbox.getFileMetadata(input.dropboxPath);
      res.json({
        ...metadata,
        sizeLabel: formatBytes(metadata.size)
      });
    })
  );

  app.post("/api/admin/games", requireAdmin(config), (req, res) => {
    const input = parseValidation(gameInputSchema, req.body);
    const id = nanoid();
    const timestamp = now();
    const title = input.title ?? "";
    const description = input.description ?? "";
    const thumbnailUrl = input.thumbnailUrl ?? "";
    const dropboxPath = input.dropboxPath ?? "";
    const version = input.version ?? "";
    const hideVersion = input.hideVersion ?? false;
    const sizeLabel = input.sizeLabel ?? "";
    const executableRelativePath = input.executableRelativePath ?? "";
    const status = resolveGameStatus({ status: input.status, enabled: input.enabled });
    const enabled = status === "published" ? 1 : 0;
    const isDeluxeEdition = input.isDeluxeEdition ?? false;
    const includesAllDLC = input.includesAllDLC ?? false;
    const isGotyEdition = input.isGotyEdition ?? false;
    const isYorhaEdition = input.isYorhaEdition ?? false;
    database.run(
      `INSERT INTO games (
         id, title, description, thumbnail_url, dropbox_path, version, hide_version, size_label, executable_relative_path,
         enabled, status, is_deluxe_edition, includes_all_dlc, is_goty_edition, is_yorha_edition, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        title,
        description,
        thumbnailUrl,
        dropboxPath,
        version,
        hideVersion ? 1 : 0,
        sizeLabel,
        executableRelativePath,
        enabled,
        status,
        isDeluxeEdition ? 1 : 0,
        includesAllDLC ? 1 : 0,
        isGotyEdition ? 1 : 0,
        isYorhaEdition ? 1 : 0,
        timestamp,
        timestamp
      ]
    );
    const row = database.get<GameRow>("SELECT * FROM games WHERE id = ?", [id]);
    return res.status(201).json(row ? mapGame(row) : null);
  });

  app.put("/api/admin/games/:id", requireAdmin(config), (req, res) => {
    const input = parseValidation(gameInputSchema, req.body);
    const gameId = req.params.id;
    const existing = database.get<GameRow>("SELECT * FROM games WHERE id = ?", [gameId]);
    if (!existing) {
      return res.status(404).json({ error: "Game not found." });
    }
    const title = input.title ?? "";
    const description = input.description ?? "";
    const thumbnailUrl = input.thumbnailUrl ?? "";
    const dropboxPath = input.dropboxPath ?? "";
    const version = input.version ?? "";
    const hideVersion = input.hideVersion ?? false;
    const sizeLabel = input.sizeLabel ?? "";
    const executableRelativePath = input.executableRelativePath ?? "";
    const status = resolveGameStatus({ status: input.status, enabled: input.enabled });
    const enabled = status === "published" ? 1 : 0;
    const isDeluxeEdition = input.isDeluxeEdition ?? false;
    const includesAllDLC = input.includesAllDLC ?? false;
    const isGotyEdition = input.isGotyEdition ?? false;
    const isYorhaEdition = input.isYorhaEdition ?? false;
    database.run(
      `UPDATE games
       SET title = ?, description = ?, thumbnail_url = ?, dropbox_path = ?, version = ?, hide_version = ?, size_label = ?,
           executable_relative_path = ?, enabled = ?, status = ?, is_deluxe_edition = ?, includes_all_dlc = ?, is_goty_edition = ?, is_yorha_edition = ?, updated_at = ?
       WHERE id = ?`,
      [
        title,
        description,
        thumbnailUrl,
        dropboxPath,
        version,
        hideVersion ? 1 : 0,
        sizeLabel,
        executableRelativePath,
        enabled,
        status,
        isDeluxeEdition ? 1 : 0,
        includesAllDLC ? 1 : 0,
        isGotyEdition ? 1 : 0,
        isYorhaEdition ? 1 : 0,
        now(),
        gameId
      ]
    );
    const row = database.get<GameRow>("SELECT * FROM games WHERE id = ?", [gameId]);
    return res.json(row ? mapGame(row) : null);
  });

  app.delete("/api/admin/games/:id", requireAdmin(config), (req, res) => {
    database.transaction(() => {
      database.run("DELETE FROM download_events WHERE game_id = ?", [req.params.id]);
      database.run("DELETE FROM games WHERE id = ?", [req.params.id]);
    });
    res.status(204).send();
  });

  app.get("/api/admin/activation-codes", requireAdmin(config), (_req, res) => {
    const rows = database.query<ActivationCodeRow>("SELECT * FROM activation_codes ORDER BY created_at DESC");
    const devices = database.query<DeviceRow>("SELECT * FROM devices ORDER BY created_at ASC");
    const devicesByCode = new Map<string, DeviceRow[]>();
    for (const device of devices) {
      const list = devicesByCode.get(device.activation_code_id) ?? [];
      list.push(device);
      devicesByCode.set(device.activation_code_id, list);
    }
    res.json(rows.map((row) => mapActivationCode(row, devicesByCode.get(row.id) ?? [])));
  });

  app.post("/api/admin/activation-codes", requireAdmin(config), (req, res) => {
    const input = parseValidation(codeCreateSchema, req.body);
    const count = input.count ?? 1;
    const maxUses = input.maxUses ?? 1;
    const assignedName = input.assignedName ?? "";
    const created: ActivationCodeRow[] = [];
    database.transaction(() => {
      for (let index = 0; index < count; index += 1) {
        let code = randomCode();
        while (database.get<ActivationCodeRow>("SELECT * FROM activation_codes WHERE code = ?", [code])) {
          code = randomCode();
        }

        const id = nanoid();
        const timestamp = now();
        database.run(
          `INSERT INTO activation_codes (id, code, assigned_name, max_uses, uses, disabled, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?)`,
          [id, code, assignedName, maxUses, input.expiresAt ?? null, timestamp, timestamp]
        );
        const row = database.get<ActivationCodeRow>("SELECT * FROM activation_codes WHERE id = ?", [id]);
        if (row) created.push(row);
      }
    });
    res.status(201).json(created.map((row) => mapActivationCode(row, [])));
  });

  app.patch("/api/admin/activation-codes/:id", requireAdmin(config), (req, res) => {
    const input = parseValidation(codeUpdateSchema, req.body);
    const existing = database.get<ActivationCodeRow>("SELECT * FROM activation_codes WHERE id = ?", [req.params.id]);
    if (!existing) {
      return res.status(404).json({ error: "ACTIVATION_CODE_NOT_FOUND", message: "Activation code not found." });
    }

    const disabled = input.enabled === undefined ? existing.disabled : input.enabled ? 0 : 1;
    const assignedName = input.assignedName === undefined ? existing.assigned_name || "" : input.assignedName;
    const uses = input.resetUses === true ? 0 : existing.uses;
    database.run(
      "UPDATE activation_codes SET disabled = ?, assigned_name = ?, uses = ?, updated_at = ? WHERE id = ?",
      [disabled, assignedName, uses, now(), req.params.id]
    );
    const row = database.get<ActivationCodeRow>("SELECT * FROM activation_codes WHERE id = ?", [req.params.id]);
    const devices = database.query<DeviceRow>("SELECT * FROM devices WHERE activation_code_id = ? ORDER BY created_at ASC", [
      req.params.id
    ]);
    return res.json(row ? mapActivationCode(row, devices) : null);
  });

  app.delete("/api/admin/activation-codes/:id", requireAdmin(config), (req, res) => {
    const existing = database.get<ActivationCodeRow>("SELECT * FROM activation_codes WHERE id = ?", [req.params.id]);
    if (!existing) {
      return res.status(404).json({
        error: "ACTIVATION_CODE_NOT_FOUND",
        message: "Activation code not found."
      });
    }
    if (!existing.disabled) {
      return res.status(400).json({
        error: "ACTIVATION_CODE_STILL_ENABLED",
        message: "Disable this activation code before deleting it."
      });
    }

    const linkedDevices = database.query<DeviceRow>("SELECT * FROM devices WHERE activation_code_id = ?", [req.params.id]);
    database.transaction(() => {
      for (const device of linkedDevices) {
        database.run("UPDATE download_events SET device_id = NULL WHERE device_id = ?", [device.id]);
        database.run("DELETE FROM devices WHERE id = ?", [device.id]);
      }
      database.run("DELETE FROM activation_codes WHERE id = ?", [req.params.id]);
    });

    return res.status(204).send();
  });

  app.post("/api/activate", authLimiter, (req, res) => {
    const input = parseValidation(activationSchema, req.body);
    const row = database.get<ActivationCodeRow>("SELECT * FROM activation_codes WHERE code = ?", [input.code.toUpperCase()]);
    if (!row) {
      return res.status(400).json({
        error: "ACTIVATION_CODE_INVALID",
        message: "Activation code is invalid."
      });
    }
    if (row.disabled) {
      return res.status(403).json({
        error: "ACTIVATION_CODE_DISABLED",
        message: "This activation code has been disabled."
      });
    }
    if (row.expires_at && Date.parse(row.expires_at) < Date.now()) {
      return res.status(400).json({
        error: "ACTIVATION_CODE_EXPIRED",
        message: "Activation code has expired."
      });
    }
    if (row.uses >= row.max_uses) {
      return res.status(400).json({
        error: "ACTIVATION_CODE_EXHAUSTED",
        message: "Activation code has already been used."
      });
    }

    const deviceId = nanoid();
    const timestamp = now();
    const deviceLabel = input.deviceLabel ?? "Windows PC";
    const platform = input.platform ?? "";

    try {
      database.transaction(() => {
        // Atomic claim: re-check uses inside the transaction to avoid over-activation races.
        database.run(
          `UPDATE activation_codes
           SET uses = uses + 1, updated_at = ?
           WHERE id = ?
             AND disabled = 0
             AND uses < max_uses
             AND (expires_at IS NULL OR expires_at > ?)`,
          [timestamp, row.id, timestamp]
        );
        if (database.getRowsModified() !== 1) {
          throw new Error("ACTIVATION_CODE_EXHAUSTED");
        }
        database.run(
          "INSERT INTO devices (id, activation_code_id, label, platform, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)",
          [deviceId, row.id, deviceLabel, platform, timestamp, timestamp]
        );
      });
    } catch (error) {
      if (error instanceof Error && error.message === "ACTIVATION_CODE_EXHAUSTED") {
        return res.status(400).json({
          error: "ACTIVATION_CODE_EXHAUSTED",
          message: "Activation code has already been used."
        });
      }
      throw error;
    }

    const device = database.get<DeviceRow>("SELECT * FROM devices WHERE id = ?", [deviceId]);
    return res.status(201).json({
      token: signDeviceToken(config, deviceId),
      device: device ? mapDevice(device) : null,
      assignedName: row.assigned_name || ""
    });
  });

  app.get("/api/games", requireDevice(config, database), (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const rows = q
      ? database.query<GameRow>(
          `SELECT * FROM games
           WHERE status = 'published' AND enabled = 1 AND (LOWER(title) LIKE ? OR LOWER(description) LIKE ?)
           ORDER BY created_at DESC`,
          [`%${q}%`, `%${q}%`]
        )
      : database.query<GameRow>(
          "SELECT * FROM games WHERE status = 'published' AND enabled = 1 ORDER BY created_at DESC"
        );
    res.json(rows.map(mapPublicGame));
  });

  app.get(
    "/api/updates/check",
    requireDevice(config, database),
    asyncRoute(async (req, res) => {
      const currentVersion =
        typeof req.query.currentVersion === "string" ? req.query.currentVersion.trim() : "";
      parseValidation(updateCheckSchema, { currentVersion });
      if (!parseSemver(currentVersion)) {
        return res.status(400).json({ error: "currentVersion must look like 1.2.3." });
      }

      if (!config.DROPBOX_UPDATE_MANIFEST_PATH) {
        return res.json({
          updateAvailable: false,
          currentVersion,
          latestVersion: null,
          notes: null,
          sha256: null,
          installerFileName: null,
          installerName: null,
          sizeBytes: null,
          dropboxRevision: null,
          publishedAt: null,
          errorCode: "UPDATES_DISABLED"
        });
      }

      const manifest = await loadUpdateManifest(dropbox, config.DROPBOX_UPDATE_MANIFEST_PATH);
      const updateAvailable = isNewerSemver(manifest.version, currentVersion);
      if (!updateAvailable) {
        return res.json({
          updateAvailable: false,
          currentVersion,
          latestVersion: manifest.version,
          notes: manifest.notes ?? null,
          sha256: null,
          installerFileName: null,
          installerName: null,
          sizeBytes: null,
          dropboxRevision: manifest.dropboxRevision ?? null,
          publishedAt: manifest.publishedAt ?? null
        });
      }

      try {
        const meta = await dropbox.getFileMetadata(manifest.installerPath);
        if (manifestInstallerChanged(manifest, meta)) {
          console.warn("[updates] refusing update check because manifest metadata changed", {
            installerPath: manifest.installerPath,
            manifestSize: manifest.installerSize,
            liveSize: meta.size,
            manifestRev: manifest.dropboxRevision ?? null,
            liveRev: meta.rev ?? null
          });
          return res.json({
            updateAvailable: false,
            currentVersion,
            latestVersion: manifest.version,
            notes: null,
            sha256: null,
            installerFileName: null,
            installerName: null,
            sizeBytes: null,
            dropboxRevision: null,
            publishedAt: manifest.publishedAt ?? null,
            errorCode: "UPDATE_INSTALLER_CHANGED"
          });
        }
      } catch {
        // Metadata lookup failed — still advertise pinned manifest values; download will re-check.
      }

      return res.json({
        updateAvailable: true,
        currentVersion,
        latestVersion: manifest.version,
        notes: manifest.notes ?? null,
        sha256: manifest.sha256,
        installerFileName: manifest.installerName,
        installerName: manifest.installerName,
        sizeBytes: manifest.installerSize,
        dropboxRevision: manifest.dropboxRevision ?? null,
        publishedAt: manifest.publishedAt ?? null
      });
    })
  );

  app.post(
    "/api/updates/download",
    downloadLimiter,
    requireDevice(config, database),
    asyncRoute(async (req, res) => {
      const currentVersion =
        typeof req.body?.currentVersion === "string" ? req.body.currentVersion.trim() : "";
      parseValidation(updateCheckSchema, { currentVersion });
      if (!parseSemver(currentVersion)) {
        return res.status(400).json({ error: "currentVersion must look like 1.2.3." });
      }
      if (!config.DROPBOX_UPDATE_MANIFEST_PATH) {
        return res.status(503).json({ error: "App updates are not configured on the server.", errorCode: "UPDATES_DISABLED" });
      }

      const manifest = await loadUpdateManifest(dropbox, config.DROPBOX_UPDATE_MANIFEST_PATH);
      if (!isNewerSemver(manifest.version, currentVersion)) {
        return res.status(409).json({ error: "No newer update is available.", errorCode: "NOT_NEWER" });
      }

      const meta = await dropbox.getFileMetadata(manifest.installerPath);
      if (manifestInstallerChanged(manifest, meta)) {
        console.warn("[updates] refusing update download because manifest metadata changed", {
          installerPath: manifest.installerPath,
          expectedSize: manifest.installerSize,
          actualSize: meta.size,
          expectedRev: manifest.dropboxRevision ?? null,
          actualRev: meta.rev ?? null
        });
        return res.status(409).json({
          error: "UPDATE_INSTALLER_CHANGED",
          errorCode: "UPDATE_INSTALLER_CHANGED",
          message: "The published installer changed in Dropbox. Revalidate and republish the release."
        });
      }
      const link = await dropbox.getTemporaryDownloadLink(manifest.installerPath);
      return res.json({
        url: link.url,
        expiresAt: link.expiresAt,
        version: manifest.version,
        sha256: manifest.sha256,
        installerFileName: manifest.installerName,
        installerName: manifest.installerName,
        sizeBytes: manifest.installerSize,
        notes: manifest.notes ?? null,
        dropboxRevision: manifest.dropboxRevision ?? meta.rev ?? null,
        publishedAt: manifest.publishedAt ?? null
      });
    })
  );

  app.post(
    "/api/games/:id/download",
    downloadLimiter,
    requireDevice(config, database),
    asyncRoute(async (req, res) => {
      const game = database.get<GameRow>(
        "SELECT * FROM games WHERE id = ? AND status = 'published' AND enabled = 1",
        [req.params.id]
      );
      if (!game) {
        return res.status(404).json({ error: "Game not found." });
      }

      try {
        const link = await dropbox.getTemporaryDownloadLink(game.dropbox_path);
        const deviceId = (req as AuthenticatedRequest).device?.id ?? null;
        database.run("INSERT INTO download_events (id, game_id, device_id, created_at) VALUES (?, ?, ?, ?)", [
          nanoid(),
          game.id,
          deviceId,
          now()
        ]);
        return res.json(link);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Dropbox download failed.";
        return res.status(503).json({ error: message });
      }
    })
  );

  app.use((_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const statusCode =
      typeof error === "object" && error !== null && "statusCode" in error && typeof error.statusCode === "number"
        ? error.statusCode
        : 500;
    const message = error instanceof Error ? error.message : "Server error.";
    res.status(statusCode).json({ error: message });
  });

  return app;
}
