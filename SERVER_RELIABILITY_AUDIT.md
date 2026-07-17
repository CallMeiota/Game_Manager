# Server Reliability Audit

Inspected: `apps/server/src/db.ts`, `app.ts`, `auth.ts`, `index.ts`, `config.ts`, `dropbox.ts`, `models.ts`, activation/device routes, and existing migrations.

## Database (sql.js)

**How it works today:** SQLite runs **in memory** via `sql.js`. Every successful write eventually calls `save()`, which exports the full database and overwrites the on-disk file.

| Topic | Finding |
|--------|---------|
| WAL | **Not applicable.** sql.js is not native SQLite file I/O; `PRAGMA journal_mode=WAL` does not give real on-disk WAL protection. |
| Atomic writes | **Improved.** Saves now write `*.tmp` then `renameSync` onto the live DB path, so a crash mid-write should not leave a truncated main file. |
| Transactions | Used for activation claim, game delete + download_events cleanup, and related multi-step writes. Activation uses atomic `UPDATE … WHERE uses < max_uses`. |
| Foreign keys | Enabled with `PRAGMA foreign_keys = ON` on open. |
| Busy timeout | Not meaningful for single-process in-memory sql.js. |
| Unexpected kill / power loss | Risk remains: last unsaved in-memory changes since the previous `save()` can be lost. Force-kill during `rename` is rare; temp+rename reduces corruption risk. |

## Backups (implemented)

On each server start, if the DB exists:

- Copy to `data/backups/game-manager-YYYY-MM-DD.db` (once per day)
- Refresh `data/backups/game-manager-latest.db`
- Prune dated backups older than 14 days

## Shutdown (implemented)

`SIGINT` / `SIGTERM` close the HTTP server, call `database.close()` (final save), then exit. Hard power loss / Task Manager kill still cannot flush.

## Other areas

| Area | Behavior | Risk |
|------|----------|------|
| Invalid `.env` | Zod defaults / production rejects weak secrets | Low (misconfig, not corruption) |
| Bad Dropbox tokens | Download/validate fail with API errors; DB unchanged | Low |
| Duplicate games | Allowed (no unique title constraint) — intentional for now | Low |
| Activation races | Hardened with transactional use claim | Low |
| Device revoke | Clears download_events.device_id then deletes device | Low |
| Two server instances on same DB | **High risk** — last writer wins; do not run two processes against one file | High if misused |

## Scores (after hardening)

| Area | Score |
|------|-------|
| Database reliability | **7/10** |
| Activation reliability | **8.5/10** |
| Admin reliability | **8/10** |
| Download reliability | **7.5/10** (depends on Dropbox + client) |
| **Overall** | **7.5/10** |

## Trust answer

**Yes, for personal / small-group use** — with these habits:

1. Keep a single server instance.
2. Prefer Ctrl+C / stop script over Task Manager kill when possible.
3. Leave `data/backups/` alone; copy a backup before risky experiments.
4. Prefer Dropbox refresh tokens for long uptime.
5. Move to PebbleHost later if you need always-on hosting.

Would **not** trust it yet as a commercial multi-tenant product without native SQLite (better WAL), signed installer, and monitored backups.

## Remaining risks (accepted)

- Force kill / power loss can lose the last few in-memory writes.
- Full-file rewrite on every `save()` is slower as the DB grows (fine for personal scale).
- No automatic backup before every destructive admin action (daily + latest cover most cases).
