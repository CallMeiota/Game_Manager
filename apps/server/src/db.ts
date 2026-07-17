import fs from "node:fs";
import path from "node:path";
import initSqlJs, { type Database, type QueryExecResult, type SqlValue } from "sql.js";

export type QueryParams = SqlValue[] | Record<string, SqlValue>;

const schema = `
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  thumbnail_url TEXT NOT NULL,
  dropbox_path TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  hide_version INTEGER NOT NULL DEFAULT 0,
  size_label TEXT NOT NULL DEFAULT '',
  executable_relative_path TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'published',
  is_deluxe_edition INTEGER NOT NULL DEFAULT 0,
  includes_all_dlc INTEGER NOT NULL DEFAULT 0,
  is_goty_edition INTEGER NOT NULL DEFAULT 0,
  is_yorha_edition INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activation_codes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  assigned_name TEXT NOT NULL DEFAULT '',
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  activation_code_id TEXT NOT NULL,
  label TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  FOREIGN KEY (activation_code_id) REFERENCES activation_codes(id)
);

CREATE INDEX IF NOT EXISTS idx_games_enabled ON games(enabled);
CREATE INDEX IF NOT EXISTS idx_activation_codes_code ON activation_codes(code);
CREATE INDEX IF NOT EXISTS idx_devices_activation_code ON devices(activation_code_id);

CREATE TABLE IF NOT EXISTS download_events (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL,
  device_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (game_id) REFERENCES games(id),
  FOREIGN KEY (device_id) REFERENCES devices(id)
);

CREATE INDEX IF NOT EXISTS idx_download_events_created_at ON download_events(created_at);
CREATE INDEX IF NOT EXISTS idx_download_events_game ON download_events(game_id);

CREATE TABLE IF NOT EXISTS app_releases (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  installer_path TEXT NOT NULL,
  installer_file_name TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  dropbox_rev TEXT,
  dropbox_content_hash TEXT,
  dropbox_server_modified TEXT,
  notes TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 0,
  rolled_back_from TEXT,
  rolled_back_at TEXT,
  published_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_app_releases_published_at ON app_releases(published_at);
CREATE INDEX IF NOT EXISTS idx_app_releases_active ON app_releases(active);
`;

export class AppDatabase {
  private inTransaction = false;

  constructor(
    private readonly db: Database,
    private readonly dbPath: string
  ) {}

  query<T extends Record<string, unknown>>(sql: string, params: QueryParams = []): T[] {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  get<T extends Record<string, unknown>>(sql: string, params: QueryParams = []): T | null {
    return this.query<T>(sql, params)[0] ?? null;
  }

  run(sql: string, params: QueryParams = []): void {
    this.db.run(sql, params);
    if (!this.inTransaction) {
      this.save();
    }
  }

  getRowsModified(): number {
    return this.db.getRowsModified();
  }

  transaction(work: () => void): void {
    this.db.run("BEGIN TRANSACTION");
    this.inTransaction = true;
    try {
      work();
      this.db.run("COMMIT");
      this.inTransaction = false;
      this.save();
    } catch (error) {
      this.db.run("ROLLBACK");
      this.inTransaction = false;
      throw error;
    }
  }

  exec(sql: string): QueryExecResult[] {
    const result = this.db.exec(sql);
    this.save();
    return result;
  }

  /**
   * sql.js keeps SQLite in memory and rewrites the whole file on save.
   * Write to a temp file first, then rename, so a crash mid-write cannot truncate the live DB.
   */
  save(): void {
    const dir = path.dirname(this.dbPath);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = `${this.dbPath}.${process.pid}.tmp`;
    const payload = Buffer.from(this.db.export());
    fs.writeFileSync(tempPath, payload);
    fs.renameSync(tempPath, this.dbPath);
  }

  /** Best-effort flush used on graceful process shutdown. */
  close(): void {
    this.save();
  }
}

export async function openDatabase(dbPath: string): Promise<AppDatabase> {
  const SQL = await initSqlJs();
  backupDatabaseIfPresent(dbPath);
  const db = fs.existsSync(dbPath)
    ? new SQL.Database(fs.readFileSync(dbPath))
    : new SQL.Database();
  // Enforce foreign keys for new connections (sql.js defaults them off).
  db.run("PRAGMA foreign_keys = ON");
  const appDb = new AppDatabase(db, dbPath);
  appDb.exec(schema);
  migrateActivationCodes(appDb);
  migrateDevices(appDb);
  migrateGames(appDb);
  migrateAppReleases(appDb);
  return appDb;
}

function backupDatabaseIfPresent(dbPath: string): void {
  if (!fs.existsSync(dbPath)) return;

  const backupDir = path.join(path.dirname(dbPath), "backups");
  fs.mkdirSync(backupDir, { recursive: true });

  const dayStamp = new Date().toISOString().slice(0, 10);
  const dailyBackup = path.join(backupDir, `game-manager-${dayStamp}.db`);
  if (!fs.existsSync(dailyBackup)) {
    fs.copyFileSync(dbPath, dailyBackup);
  }

  // Keep a rolling "latest" copy for quick recovery after a bad write.
  fs.copyFileSync(dbPath, path.join(backupDir, "game-manager-latest.db"));

  pruneOldBackups(backupDir, 14);
}

function pruneOldBackups(backupDir: string, keepDays: number): void {
  const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000;
  for (const name of fs.readdirSync(backupDir)) {
    if (!/^game-manager-\d{4}-\d{2}-\d{2}\.db$/.test(name)) continue;
    const fullPath = path.join(backupDir, name);
    try {
      if (fs.statSync(fullPath).mtimeMs < cutoff) {
        fs.unlinkSync(fullPath);
      }
    } catch {
      // Ignore prune failures; backups are best-effort.
    }
  }
}

function migrateActivationCodes(database: AppDatabase): void {
  const columns = database.query<{ name: string }>("PRAGMA table_info(activation_codes)");
  const columnNames = new Set(columns.map((column) => column.name));

  if (!columnNames.has("disabled")) {
    database.run("ALTER TABLE activation_codes ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0");
  }

  if (!columnNames.has("updated_at")) {
    database.run("ALTER TABLE activation_codes ADD COLUMN updated_at TEXT");
  }

  if (!columnNames.has("assigned_name")) {
    database.run("ALTER TABLE activation_codes ADD COLUMN assigned_name TEXT NOT NULL DEFAULT ''");
  }
}

function migrateDevices(database: AppDatabase): void {
  const columns = database.query<{ name: string }>("PRAGMA table_info(devices)");
  const columnNames = new Set(columns.map((column) => column.name));

  if (!columnNames.has("platform")) {
    database.run("ALTER TABLE devices ADD COLUMN platform TEXT NOT NULL DEFAULT ''");
  }
}

function migrateGames(database: AppDatabase): void {
  const columns = database.query<{ name: string }>("PRAGMA table_info(games)");
  const columnNames = new Set(columns.map((column) => column.name));

  if (!columnNames.has("is_deluxe_edition")) {
    database.run("ALTER TABLE games ADD COLUMN is_deluxe_edition INTEGER NOT NULL DEFAULT 0");
  }

  if (!columnNames.has("includes_all_dlc")) {
    database.run("ALTER TABLE games ADD COLUMN includes_all_dlc INTEGER NOT NULL DEFAULT 0");
  }

  if (!columnNames.has("is_goty_edition")) {
    database.run("ALTER TABLE games ADD COLUMN is_goty_edition INTEGER NOT NULL DEFAULT 0");
  }

  if (!columnNames.has("is_yorha_edition")) {
    database.run("ALTER TABLE games ADD COLUMN is_yorha_edition INTEGER NOT NULL DEFAULT 0");
  }

  if (!columnNames.has("status")) {
    database.run("ALTER TABLE games ADD COLUMN status TEXT NOT NULL DEFAULT 'published'");
    // Preserve prior enabled=0 games as disabled (not drafts).
    database.run("UPDATE games SET status = 'disabled' WHERE enabled = 0");
  }

  if (!columnNames.has("executable_relative_path")) {
    database.run("ALTER TABLE games ADD COLUMN executable_relative_path TEXT NOT NULL DEFAULT ''");
  }

  if (!columnNames.has("hide_version")) {
    database.run("ALTER TABLE games ADD COLUMN hide_version INTEGER NOT NULL DEFAULT 0");
  }
}

function migrateAppReleases(database: AppDatabase): void {
  // The table itself is created by the base schema (CREATE TABLE IF NOT EXISTS).
  // Add later columns idempotently for databases created before they existed.
  const columns = database.query<{ name: string }>("PRAGMA table_info(app_releases)");
  const columnNames = new Set(columns.map((column) => column.name));

  if (!columnNames.has("rolled_back_from")) {
    database.run("ALTER TABLE app_releases ADD COLUMN rolled_back_from TEXT");
  }
  if (!columnNames.has("rolled_back_at")) {
    database.run("ALTER TABLE app_releases ADD COLUMN rolled_back_at TEXT");
  }
  if (!columnNames.has("dropbox_rev")) {
    database.run("ALTER TABLE app_releases ADD COLUMN dropbox_rev TEXT");
  }
  if (!columnNames.has("dropbox_content_hash")) {
    database.run("ALTER TABLE app_releases ADD COLUMN dropbox_content_hash TEXT");
  }
  if (!columnNames.has("dropbox_server_modified")) {
    database.run("ALTER TABLE app_releases ADD COLUMN dropbox_server_modified TEXT");
  }
}
