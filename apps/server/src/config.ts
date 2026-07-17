import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Always load from the server package root so PebbleHost / panel cwd does not matter.
dotenv.config({ path: path.join(rootDir, ".env") });

const schema = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().default(4177),
  HOST: z.string().default("0.0.0.0"),
  PUBLIC_SERVER_URL: z.string().url().default("http://localhost:4177"),
  DATABASE_PATH: z.string().default(path.join(rootDir, "data", "game-manager.db")),
  JWT_SECRET: z.string().min(24).default("change-this-local-development-secret"),
  ADMIN_PASSWORD: z.string().min(8).default("change-me-now"),
  DROPBOX_APP_KEY: z.string().optional(),
  DROPBOX_APP_SECRET: z.string().optional(),
  DROPBOX_ACCESS_TOKEN: z.string().optional(),
  DROPBOX_REFRESH_TOKEN: z.string().optional(),
  /** Dropbox path to desktop updater manifest JSON (e.g. `/Releases/latest.json`). Empty disables updates. */
  DROPBOX_UPDATE_MANIFEST_PATH: z.string().trim().default(""),
  /** Largest installer (in bytes) the admin Releases publisher will validate/hash. Default 500 MB. */
  MAX_UPDATE_INSTALLER_SIZE_BYTES: z.coerce.number().int().positive().default(500 * 1024 * 1024),
  CORS_ORIGIN: z.string().default("*")
});

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const env = { ...process.env };
  if (typeof env.ADMIN_PASSWORD === "string") {
    env.ADMIN_PASSWORD = stripEnvValue(env.ADMIN_PASSWORD);
  }
  if (typeof env.JWT_SECRET === "string") {
    env.JWT_SECRET = stripEnvValue(env.JWT_SECRET);
  }

  const config = schema.parse({
    ...env,
    ...overrides
  });

  if (config.NODE_ENV === "production") {
    if (config.JWT_SECRET === "change-this-local-development-secret") {
      throw new Error("JWT_SECRET must be changed before running in production.");
    }
    if (config.ADMIN_PASSWORD === "change-me-now") {
      throw new Error("ADMIN_PASSWORD must be changed before running in production.");
    }
  }

  return config;
}

/** Trim whitespace/CRLF and optional surrounding quotes from .env values. */
function stripEnvValue(value: string): string {
  let next = value.trim();
  if (
    (next.startsWith('"') && next.endsWith('"')) ||
    (next.startsWith("'") && next.endsWith("'"))
  ) {
    next = next.slice(1, -1).trim();
  }
  return next;
}
