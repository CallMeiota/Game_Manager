# Game Manager Project Notes

This file is for future AI agents and maintainers. Keep it updated whenever work is started, finished, or deferred.

## Current Product

Game Manager is a private game distribution platform with:

- Owner admin website at `/admin`.
- Windows Electron desktop launcher with **Private Game Store** (catalog) and **Library** (installed games only).
- Install flow: download zip → extract → mark installed → Play launches owner-configured relative `.exe`.
- Node/Express server.
- SQLite database through `sql.js`.
- Dropbox temporary download links generated server-side.
- Activation codes for user/device access.

**Start here for ops:** [System map (nodes, launchers, where things live)](#system-map-nodes-launchers-where-things-live--2026-07-17) — Node/npm versions, the two launchers, disk paths, flows A–E, admin surfaces, Featured contract, master fix index. Detailed Symptom/Cause/Fix history is in **Recent Fixes Log**.

## Important Rules

- Do not expose secrets in chat, code, desktop app, or logs.
- Dropbox credentials must stay server-side in `apps/server/.env`.
- Do not expose Dropbox credentials.
- Do not launch arbitrary paths supplied directly by end users. Play only resolves owner-configured `executableRelativePath` under a managed root: the configured **Game Manager Library** folder, or the legacy `userData/installed-games` folder (reject `..` and absolute paths).
- Preserve existing API routes unless an additive route is truly needed.
- Launcher metadata (installed games, library location, activation, download history) must live in Electron `app.getPath("userData")` — preferred folder name **`Game Manager`** (`%APPDATA%\Game Manager` on Windows) — not in asar/release/build. Migrate legacy `localStorage` / old `@game-manager/desktop` AppData once when the new folder is empty.
- Preserve existing local storage keys unless migration is handled safely.
- Do not replace Electron, React, Express, SQLite, or Dropbox.
- Do not add a large UI framework.
- Do not show raw Axios/status/stack errors to users.
- Keep the app frameless and preserve custom window controls.
- Always rebuild the Windows installer after desktop changes.
- **Published desktop installer files are immutable.** Never replace `/Releases/Game-Manager-Setup-X.Y.Z.exe` after publishing a manifest for it. Ship a new unique filename/version (e.g. `0.6.1`) instead.
- **Always update this notes file for every single code change** — every fix, UI tweak, sort/order change, removal, package bump, CSS tweak, deferred decision, or clean sweep. No exceptions. Owner reminder (2026-07-17): *add, add, add, always* — do not ship a desktop change without a matching Recent Fixes Log entry the same turn.
- For every fix write **Symptom**, **Cause**, and **Fix** (not just what changed). Features without a prior bug still note **Why** + **What changed** + **Files**. Include gotchas for future AI agents.
- Also keep standing sections accurate when behavior changes: **System map**, **Featured contract**, **master fix index**, **Done**, **Current Installer**, version gotchas. Do not leave Recent Fixes only while those stay stale.


---

## System map (nodes, launchers, where things live) — 2026-07-17

Owner asked for a standing map of **what runs where**, **which launchers exist**, **how flows work**, and **where to find files / fixes**. Keep this section accurate when architecture changes.

### Runtime / toolchain (Node)

| Piece | Version / requirement | Notes |
|---|---|---|
| **Node.js** | **`>=20`** (`package.json` `engines`); owner machine currently **v24.18.0** | Required for server, scripts, Electron tooling |
| **npm** | Workspaces (owner machine **11.16.0**) | Root `npm install` links all packages |
| **TypeScript** | `^5.8.3` (root + packages) | `npm run typecheck` across workspaces |
| **Electron** | **33.4.11** | Desktop launcher shell |
| **electron-builder** | `^25.1.8` | Windows NSIS installer |
| **Express + sql.js** | Server stack | SQLite in-process (see `SERVER_RELIABILITY_AUDIT.md`) |
| **React + Vite** | Desktop renderer | Packaged into Electron `asar` |
| **Vitest** | Server tests | `npm run test` → `@game-manager/server` |

**Monorepo workspaces** (`package.json` → `apps/*`, `packages/*`):

| Package | npm name | Role |
|---|---|---|
| `apps/server` | `@game-manager/server` | Express API + `/admin` owner panel |
| `apps/desktop` | `@game-manager/desktop` | Electron + React launcher (product **Game Manager**) |
| `apps/updater` | `@game-manager/updater` | Post-download installer helper → `GameManagerUpdater.cjs` |
| `packages/shared` | `@game-manager/shared` | Shared types + path/update helpers |

**Root scripts (from repo root):**

| Command | What it does |
|---|---|
| `npm run dev:server` | Dev API on **port 4177** (default) |
| `npm run dev:desktop` | Vite + Electron for local UI work |
| `npm run build` | shared → server → updater → desktop |
| `npm run typecheck` | All workspaces |
| `npm run test` | Server Vitest suite |
| `npm run package:windows` | Build + NSIS → `Game-Manager-Setup-<desktop-version>.exe` |
| `npm run write-update-manifest` | CLI helper for `latest.json` (Admin Releases is preferred) |
| `start-server.bat` | Convenience double-click to start the server locally |

**Version gotcha:** Root / server / shared / updater may stay on **`0.5.0`** while **desktop** bumps independently (`0.6.47` current). The **shipped launcher version** is always `apps/desktop/package.json` → embedded in the setup EXE name.

### The two “launchers” (do not confuse)

1. **Game Manager** (end-user desktop app)
   - Product name: **Game Manager**
   - Built from `apps/desktop`
   - Installer artifact: `apps/desktop/release/Game-Manager-Setup-X.Y.Z.exe`
   - Installed app: typically under `%LOCALAPPDATA%\Programs\Game Manager\` (electron-builder NSIS)
   - Frameless Electron window; Store / Library / Downloads / Settings
   - **Single-instance** (`requestSingleInstanceLock`) — second launch focuses the first window
   - Talks to **your Node server** over HTTP (activation + catalog + temp download URLs + update check). Never holds Dropbox secrets.

2. **GameManagerUpdater** (install helper, not a daily UI)
   - Built from `apps/updater` → bundled **`GameManagerUpdater.cjs`** (optional `.exe` if present)
   - Copied into desktop build resources (`apps/desktop/build/updater/`)
   - Launched by Game Manager with `ELECTRON_RUN_AS_NODE=1` after a verified update download (`windowsHide: true`)
   - Shows a **Discord-style** dark borderless progress window (Preparing → Verifying → Applying → Cleaning up → Starting)
   - Waits for Game Manager to exit → re-hashes setup EXE → silent NSIS `/S` → relaunches Game Manager → deletes `%APPDATA%\Game Manager\Updates\` temps
   - Single-instance named pipe; TopMost only while updating; no console / NSIS wizard UI
   - Optional `.exe` helper if present; **do not ship `.cmd`**

There is **no separate game launcher binary** beyond Play: Game Manager resolves the owner-configured relative `.exe` under the Library folder and `spawn`s it.

### Where things live on disk

#### Source repo (this machine)

| Path | What |
|---|---|
| `PROJECT_NOTES.md` | **This file** — ops map + Symptom/Cause/Fix log |
| `DEPLOY_PEBBLEHOST.md` | Later Node hosting transfer checklist |
| `SERVER_RELIABILITY_AUDIT.md` | sql.js reliability notes |
| `start-server.bat` | Local server start |
| `apps/server/` | API + admin UI source; `.env` (gitignored secrets) |
| `apps/desktop/src/` | React UI (`App.tsx`, `styles.css`, `api.ts`, …) |
| `apps/desktop/electron/` | Main + preload (downloads, install, Play, updates) |
| `apps/desktop/release/Game-Manager-Setup-*.exe` | **Canonical local installer** after package |
| `apps/desktop/release-build/` | Alternate electron-builder output when `release/win-unpacked` is locked — delete junk after copy |
| `apps/updater/` | Updater helper source |
| `packages/shared/` | Shared types (`Game`, activation, update manifest helpers, zip-prefix strip) |
| `.updater-v2-rollback-*/` | Optional pre-rewrite snapshot — delete when no longer needed |

#### Secrets / config (server only)

| Path | What |
|---|---|
| `apps/server/.env` | `ADMIN_PASSWORD`, JWT secret, Dropbox tokens, `DROPBOX_UPDATE_MANIFEST_PATH=/Releases/latest.json`, `PORT` (default **4177**), `PUBLIC_SERVER_URL`, … |
| `apps/server/.env.example` | Placeholders only — never real secrets |

#### End-user PC (after installing Game Manager)

| Path | What |
|---|---|
| `%APPDATA%\Game Manager\` | Launcher metadata (preferred userData; migrated from `%APPDATA%\@game-manager\desktop`) |
| `%APPDATA%\Game Manager\installed-games.json` | Installed game records |
| `%APPDATA%\Game Manager\download-history.json` | Download/install history |
| `%APPDATA%\Game Manager\client-state.json` | Activation / client prefs |
| `%APPDATA%\Game Manager\library-config.json` | Chosen **Game Manager Library** root path |
| `%APPDATA%\Game Manager\Updates\` | Temporary desktop-update downloads (cleaned after install) |
| `%APPDATA%\Game Manager\installed-games\` | Legacy extract root (older installs) |
| **Game Manager Library** (Settings) | Owner/user-chosen folder: games extract here; zips stage in `<library>\Downloads\` |
| Dropbox `/Releases/` | Immutable `Game-Manager-Setup-X.Y.Z.exe` + `latest.json` (server reads/writes; desktop never uses Dropbox credentials) |

### How the main flows work

#### A. Local owner day-to-day

1. Run **`start-server.bat`** or `npm run dev:server` → API + Admin at `http://localhost:4177` / `http://localhost:4177/admin`.
2. Friends/LAN: server prints Local / LAN / Public URLs on listen; set desktop Settings → Server URL accordingly.
3. Admin: Games (draft/publish/disable, editions, Dropbox zip path, executable relative path), Codes, Devices, Downloads events, **Releases** (publish desktop updates).

#### B. Device activation → Store

1. Desktop opens → activation screen (code + server URL).
2. `POST` activate → JWT device token stored in userData.
3. Catalog: `GET /api/games` (published only). Featured hero = **newest** titles with thumbnails (`createdAt` DESC, rotate 12s). Store grid = title **A–Z** + **Load More** (`GAMES_PAGE_SIZE` = **20**). Library = installed only, title **A–Z** + search + page size 20.

#### C. Install a game (one at a time)

1. Store **Install** → server `POST /api/games/:id/download` → Dropbox **temporary HTTPS link** (credentials stay on server).
2. Electron `webContents.downloadURL` → zip to `<library>/Downloads/`.
3. Extract (7-Zip → yauzl → tar) under Library; resolve owner `executableRelativePath` (shared zip-prefix strip).
4. Mark installed in `installed-games.json`. **Play** spawns that relative exe under the managed root (reject `..` / absolute).
5. Global gate: only **one** game install/download/extract at a time (`exclusiveInstallGameIdRef`).

#### D. Desktop self-update

1. Settings → Check for updates → `GET /api/updates/check` → server reads Dropbox `latest.json`.
2. Download → Node `http(s)` to temp under `userData/Updates` + SHA-256 (must match publish hash of **temp-link** bytes).
3. Install & Restart → spawn **GameManagerUpdater** (hidden) with validated argv + icon path → **Game Manager quits**.
4. Updater window (dark, borderless): Preparing → Verifying files → Applying update (silent NSIS `/S`) → Cleaning up → Starting Game Manager → window closes.
5. **Never** overwrite a published Dropbox EXE path; bump version and upload a new filename.

#### E. Package a new desktop build (after UI/main changes)

1. Bump `apps/desktop/package.json` version.
2. `npm run package:windows` (or `release-build` output if `win-unpacked` locked, then copy EXE to `release/`).
3. Update this notes file (Symptom/Cause/Fix + Current Installer).
4. Owner publishes via Admin → Releases when ready.

### Admin surface (where in the product)

| Admin nav | Purpose |
|---|---|
| Overview | Stats |
| Games | CRUD, draft/publish/disable, editions (Deluxe / All DLC / GOTY / YoRHa), hideVersion, exe path, Dropbox zip |
| Codes | Create/search, Assigned Name, disable/re-enable |
| Devices | List + revoke (separate from code disable) |
| Downloads | Download-event log |
| Releases | Validate → Publish `latest.json`, history, rollback, delete inactive rows |

### Featured hero — current layout contract (`0.6.26`+)

See also **Post-0.6.26 clean sweep** in Recent Fixes Log. Short form:

- Height **360px** fixed (no `vh`).
- Art: stationary + opacity crossfade only.
- Title: panel-relative `cqi`, 2-line clamp with descender-safe line box.
- Description: 3-line clamp; omitted if empty.
- Copy `bottom: 84px`; meta/actions `bottom: 36px`; dots centered.
- Section eyebrows / brand accents use `--accent` (`0.6.27+`); green only for live status.
- Tags (`0.6.42`–`0.6.43`): edition badges solid `--accent` + white text (Featured must win over `.game-meta span`); meta / Featured label solid `--surface-hover`.
- Pool (`0.6.45`): **recently added** — games with thumbnails sorted by `createdAt` DESC, top **`FEATURED_POOL_SIZE` (8)**. Independent of Store A–Z list order (`0.6.44`).

### Catalog list ordering (desktop)

| Surface | Order | Since |
|---|---|---|
| Store All games / search results | Title A–Z (`compareTitles` / `localeCompare`) | `0.6.44` |
| Library Your games / search | Title A–Z (same helper; status rank removed) | `0.6.44` |
| Featured hero pool | `createdAt` DESC (newest first), thumbnail required | `0.6.45` |

### Master fix index (how to find “what broke / how fixed”)

Detailed **Symptom / Cause / Fix** entries live in **Recent Fixes Log** (append-only, newest first). Use this index to jump by theme:

| Theme | Look for in Recent Fixes Log / sections above |
|---|---|
| **Updater / checksum / NSIS / helper UI** | `Updater v2` fix ledger (table below) + entries `0.5.0`–`0.6.10`; Discord-style helper `0.6.29` |
| **Single-instance / one install at a time** | `0.6.13`, `0.6.14` |
| **Featured hero polish** | `0.6.15`–`0.6.26` + Post-0.6.26 clean sweep; pool = newest `0.6.45` |
| **Default window + Store alignment** | `0.6.32`–`0.6.39` (settled **1166×800**) + Post-0.6.43 clean sweep |
| **Store card proportions / hover** | `0.6.40`–`0.6.41` |
| **Edition / meta tags** | `0.6.42`–`0.6.43` (solid colors; Featured specificity) |
| **Store / Library sort + card stagger** | A–Z lists `0.6.44`; Featured newest `0.6.45`; stagger vs page size `0.6.46` |
| **Settings chrome** | Local data card removed `0.6.47` (Clear history stays on Downloads) |
| **Store / Library install-and-play** | Feature/Fix Store & Library sections; install progress phases |
| **userData / AppData / Library path** | “Game Manager” folder migration; install persistence / rescan |
| **Activation codes / devices** | Disable/re-enable; device revoke; Assigned Name |
| **Admin drafts / Releases tab** | Game status draft/publish; Admin Releases feature |
| **Sidebar / toast / UI chrome** | Collapsed purple dots; toast auto-dismiss; sidebar 220px |
| **Dropbox Content-Type 400** | Node `https` instead of Axios for content/text downloads |
| **Security posture** | Security check — post clean-sweep |

**Logging rule (unchanged):** every new fix must add Symptom + Cause + Fix here **and** refresh standing sections when behavior changes. Do not leave work only in chat.

---
## Updater v2 (current) — 2026-07-17

**Rollback snapshot (optional):** `.updater-v2-rollback-20260717-165242/` — pre-rewrite file copy (git was not on PATH). Safe to delete once you no longer need to restore the old updater surface.

### Architecture (live)

Admin → Server → Dropbox (immutable `Game-Manager-Setup-X.Y.Z.exe` + `latest.json`).  
Desktop → `/api/updates/*` → Dropbox temp HTTPS URL → Node `http(s)` download + SHA verify → hand off to `GameManagerUpdater` (`ELECTRON_RUN_AS_NODE=1`, `windowsHide`) → launcher exits.  
Helper → Discord-style dark panel → wait for launcher exit → re-hash → silent NSIS `/S` → relaunch → delete local Updates temps → panel closes (TopMost cleared).

**Rules:** unique versioned EXE path per publish; never rename an older build to fake a new version; never disable SHA-256; never install after mismatch; never reuse `.partial`; never expose Dropbox secrets/temp URLs; desktop never talks to Dropbox with credentials; games downloads still use temp links (unchanged).

**Helper artifact:** ship `GameManagerUpdater.cjs` (required). Optional `.exe` if present. Do not ship `.cmd` (unused).

### Fix ledger (what broke → what fixed it)

| Symptom | Cause | Fix |
|---|---|---|
| Validate: Dropbox Content-Type 400 / `_readableState` errors | Axios injected `Content-Type` on `files/download`; error streams were JSON.stringified | Node `https` for content/text downloads; async error-body decode |
| Update check logged Content-Type 400 | `downloadFileText` still used Axios for `latest.json` | Node `https` for text download too |
| Checksum fail, sizes match | Publish hashed content API; client used CDN temp link + Chromium `fetch`/`data`+`pipeline` corruption | Publish hashes **temp-link** bytes; desktop downloads via Node `http(s)` + single Transform hash |
| Fake version after rename EXE | Renaming `0.5.0` → `0.6.3` does not change embedded `app.getVersion()` | Bump `package.json` and rebuild real `Game-Manager-Setup-X.Y.Z.exe` |
| Installer closes mid-install | Helper treated NSIS stub exit as done, then relaunched/deleted setup EXE | Silent `/S` + wait until setup process gone before relaunch/cleanup |
| No UI during silent install | Launcher already quit; NSIS hidden | Discord-style dark updater panel (status JSON + WinForms); TopMost while updating only |
| Pale/generic install dialog | Old FixedDialog light WinForms panel | Borderless dark panel matching launcher theme + icon (`0.6.29`) |
| Want to remove bad history rows | No delete API | Admin **Delete** on inactive releases only (Dropbox EXE not deleted) |

**Gotchas:** After a downloader/helper fix, older installed builds may need a **manual** install once. Current package version: **`0.6.47`** in `apps/desktop/package.json` → `Game-Manager-Setup-0.6.47.exe`.

---

## Recent Fixes Log

Keep appending short entries here as work lands.

**Logging rule:** every bug/UI/behavior fix must record **Symptom**, **Cause**, and **Fix** (all three). Features without a prior bug still note **Why** + **What changed**. Do not leave fixes as one-liners without Cause.

#### Maintenance — Notes discipline reminder (2026-07-17)
- **Why:** Owner: document **every** code add/change, every time — no skipping standing sections.
- **What changed:** Strengthened **Important Rules** (always note every change; refresh System map / Featured / Done / Current Installer when behavior moves). Backfilled standing docs for `0.6.44`–`0.6.47` (sort, Featured newest, stagger, Settings Local data removal). Corrected stale line in `0.6.44` entry that still said Featured used raw catalog order.
- **Files:** `PROJECT_NOTES.md` only (no package bump).

#### Maintenance — Private GitHub prep (2026-07-17)
- **Why:** Owner wants the monorepo on GitHub as a **new private** project.
- **What changed:** Hardened `.gitignore` so local secrets/builds never upload: `.env`, `release/`, `release-build/`, `*.exe`, `*.blockmap`, generated desktop `build/icon*` + `build/updater/`, `.updater-v2-rollback-*`, `dist` / `dist-electron` / `node_modules` / server `data/`. Initialized local `git` repo and staged source only — verified **`apps/server/.env` not staged**. Remote: `https://github.com/CallMeiota/Game-Manager.git` (private).
- **Do not commit:** real `.env`, Dropbox tokens, packaged installers.
- **Files:** `.gitignore`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.47` (2026-07-17)
- **Why:** Remove redundant Settings “Local data” / Clear download history card.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.47.exe`.
- **Files:** `apps/desktop/src/App.tsx`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Drop Settings Local data section (2026-07-17)
- **Symptom:** Settings had a Local data card whose only action was Clear download history — felt pointless / duplicate.
- **Cause:** Same clear action already lives on the Downloads page; the Settings card added no other controls.
- **Fix:** Removed the entire Settings `<section className="settings-card">` for Local data (heading, blurb, Clear download history button). `clearDownloadHistory()` kept for Downloads → **Clear history**.
- **Code:** `apps/desktop/src/App.tsx` Settings view only.
- **Files:** `apps/desktop/src/App.tsx`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.46` (2026-07-17)
- **Why:** Card load-in stagger matches page size 20 (was stuck at 12).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.46.exe`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Card enter stagger inconsistent after page size 20 (2026-07-17)
- **Symptom:** Store/Library card fade-in looked even for the first dozen cards, then the rest of the batch popped in together; Load more felt off too.
- **Cause:** CSS `nth-child` delays were hardcoded for the original **12**-card page size; cards 13+ shared one delay after `GAMES_PAGE_SIZE` became **20**.
- **Fix:** Each card sets `--card-stagger-index` via inline style. Store: `index % GAMES_PAGE_SIZE` (Load more restarts the wave). Library: page-local `index`. CSS: `animation-delay: calc(0.02s + (var(--card-stagger-index) * 0.03s))`. Removed `.game-grid > *:nth-child(1..12)` / `n+13` rules. Props added on `StoreGameCard` / `LibraryInstalledCard`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.45` (2026-07-17)
- **Why:** Featured rotates newest-added games only (Store/Library stay A–Z).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.45.exe`.
- **Files:** `apps/desktop/src/App.tsx`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Featured = recently added (2026-07-17)
- **Symptom:** Owner wants Featured = newest games only; lists stay alphabetical.
- **Cause:** Featured pool was `filter(thumbnail).slice(0, 8)` with no explicit `createdAt` sort (order depended on raw `games` array).
- **Fix:** In `FeaturedHero`, pool = copy of `games` → filter thumbnails → sort `createdAt` DESC → `slice(0, FEATURED_POOL_SIZE)`. Fallback single slide also newest-first. Store `orderedGames` / Library `libraryGames` untouched.
- **Files:** `apps/desktop/src/App.tsx`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.44` (2026-07-17)
- **Why:** Store + Library game lists sorted A–Z by title.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.44.exe`.
- **Files:** `apps/desktop/src/App.tsx`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Alphabetical Store and Library lists (2026-07-17)
- **Symptom:** Store showed newest-first; Library grouped by install status, so titles were not A–Z.
- **Cause:** Client sorted Store by `createdAt` DESC; Library ranked by status (`installed` → repair → in-progress → failed).
- **Fix:** Added `compareTitles` (`localeCompare`, `sensitivity: "base"`, `numeric: true`). `orderedGames` and `libraryGames` both sort by title A–Z. (Featured ordering later made explicit newest-first in `0.6.45`.)
- **Files:** `apps/desktop/src/App.tsx`, `PROJECT_NOTES.md`.

#### Maintenance — Post-0.6.43 clean sweep (2026-07-17)
- **Why:** Owner asked to clean-sweep again after the window/Store/cards/tags arc (`0.6.32`–`0.6.43`).
- **Canonical current state (this arc):**
  1. **Default window (`0.6.32`–`0.6.39`):** Settled **1166×800**, `center: true`. Store uses `scrollbar-gutter: stable` + full-width Featured/header/grid so right edges stay aligned.
  2. **Store cards (`0.6.40`–`0.6.41`):** Media **16:9**; info band fixed **112px**; grid `align-items: start`. Hover overlay clipped to media; opaque info above overlay (no seam “pop”); lift/glow/zoom kept.
  3. **Tags (`0.6.42`–`0.6.43`):** Featured edition badges must beat `.game-meta span`. All tags solid — edition = `--accent` + white; meta / Featured label = `--surface-hover`.
- **Version ladder (local):**
  | Ver | Focus |
  |---|---|
  | `0.6.32` | Default 1280×800 + Store scrollbar-gutter alignment |
  | `0.6.33`–`0.6.39` | Width fine-tune → **1166×800** |
  | `0.6.40` | Stable card proportions (16:9 + fixed info) |
  | `0.6.41` | Card hover seam / info pop |
  | `0.6.42` | Featured edition badge specificity |
  | **`0.6.43`** | Solid tag colors — **current** |
- **Tree hygiene (this pass):**
  - Cleared `release-build/` (stale `0.6.32`–`0.6.43` EXEs, `*.blockmap`, `builder-debug.yml`, `win-unpacked/`).
  - Kept only **`apps/desktop/release/Game-Manager-Setup-0.6.43.exe`**.
  - Dead-code audit: solid tag CSS live; no translucent edition-badge leftovers; `--accent-soft` still used for focus rings / in-progress status (intentional).
  - Left `.updater-v2-rollback-*` alone (optional restore).
- **Doc hygiene:** Updated System map version gotcha, Featured contract, master fix index, **Done**, **Current Installer**, session shipping pointer.
- **Verified:** monorepo typecheck + server tests **31/31**. No new package bump (already on `0.6.43`).
- **Pause:** Packed and noted — wait for further owner instructions before more UI/feature work.
- **Files:** `apps/desktop/release/*`, `apps/desktop/release-build/*`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.43` (2026-07-17)
- **Why:** Solid-color tags (edition badges + meta pills + Featured label).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.43.exe`.
- **Files:** `apps/desktop/src/styles.css`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Solid tag colors (2026-07-17)
- **Symptom:** Deluxe/edition and meta tags used translucent fills (glass look).
- **Cause:** Badge CSS used rgba backgrounds (`accent-soft` / white 8%).
- **Fix:** Edition badges use solid `--accent` + white text; meta pills / Featured badge use solid `--surface-hover`.
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.42` (2026-07-17)
- **Why:** Featured Deluxe/edition tags match card + details purple badge colors.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.42.exe`.
- **Files:** `apps/desktop/src/styles.css`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Featured edition badges wrong color (2026-07-17)
- **Symptom:** Deluxe / GOTY / etc. tags on Featured looked gray like version/size pills; cards and View details stayed purple.
- **Cause:** Featured metadata used `className="featured-metadata game-meta"`, so `.game-meta span` overrode `.edition-badge` purple styles.
- **Fix:** More specific `.game-meta .edition-badge` / `.featured-metadata .edition-badge` restore accent border/background/text.
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.41` (2026-07-17)
- **Why:** Fix Store card info panel “pop” on hover without removing lift/glow/zoom.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.41.exe`.
- **Files:** `apps/desktop/src/styles.css`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Card info panel jumps on hover (2026-07-17)
- **Symptom:** Hovering a Store card made the lower text panel look like it popped up a pixel or two while the rest of the hover animation was fine.
- **Cause:** Hover overlay used `height: calc(100% + 22px)` and bled into the info band; scaled artwork could also paint into that seam. Info had no opaque layer above the overlay.
- **Fix:** Clip overlay to media (`inset: 0`); paint `.game-card-info` opaque (`surface-1` → `surface-2` on hover) at `z-index: 3`; contain image zoom with `overflow/isolation/contain` + `translateZ(0)` scale. Outer card still lifts; glow/zoom/buttons unchanged.
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.40` (2026-07-17)
- **Why:** Stable Store card proportions across grid column counts.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.40.exe`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Store card info height jumps when columns change (2026-07-17)
- **Symptom:** Resizing changed Store column count and the lower info section of cards changed height while artwork stayed similar.
- **Cause:** Grid default `align-items: stretch` stretched cards to the tallest neighbor; info used only `min-height`; artwork/`card-overlay` sizing was tied loosely to width calcs.
- **Fix:** `.game-grid { align-items: start }`; Store wraps art in `.game-card-media` with fixed `aspect-ratio: 16/9`; `.game-card-info` fixed **112px** height; title 2-line clamp; overlay/`card-status` sized to the media box (`100%` / `calc(100% + 22px)`). Card width remains `--game-card-width`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.39` (2026-07-17)
- **Why:** Shrink default window width −1px (1166×800).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.39.exe`.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Default window width −1px again (2026-07-17)
- **Symptom:** One more pixel of fine-tune.
- **Cause:** Prior default width **1167** from `0.6.38`.
- **Fix:** Default width **1166** (height still **800**, centered).
- **Files:** `apps/desktop/electron/main.ts`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.38` (2026-07-17)
- **Why:** Shrink default window width −1px (1167×800).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.38.exe`.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Default window width −1px (2026-07-17)
- **Symptom:** Final micro fine-tune of default width.
- **Cause:** Prior default width **1168** from `0.6.37`.
- **Fix:** Default width **1167** (height still **800**, centered).
- **Files:** `apps/desktop/electron/main.ts`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.37` (2026-07-17)
- **Why:** Shrink default window width −2px (1168×800).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.37.exe`.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Default window width −2px (2026-07-17)
- **Symptom:** Micro fine-tune of default width.
- **Cause:** Prior default width **1170** from `0.6.36`.
- **Fix:** Default width **1168** (height still **800**, centered).
- **Files:** `apps/desktop/electron/main.ts`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.36` (2026-07-17)
- **Why:** Shrink default window width −10px (1170×800).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.36.exe`.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Default window width −10px (2026-07-17)
- **Symptom:** Fine-tune after +20px pass.
- **Cause:** Prior default width **1180** from `0.6.35`.
- **Fix:** Default width **1170** (height still **800**, centered).
- **Files:** `apps/desktop/electron/main.ts`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.35` (2026-07-17)
- **Why:** Widen default window +20px (1180×800).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.35.exe`.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Default window width +20px (2026-07-17)
- **Symptom:** 1160px felt a bit tight after the −100px pass.
- **Cause:** Prior default width from `0.6.34`.
- **Fix:** Default width **1180** (height still **800**, centered).
- **Files:** `apps/desktop/electron/main.ts`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.34` (2026-07-17)
- **Why:** Shrink default window width another −100px (1160×800).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.34.exe`.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Default window width −100px (2026-07-17)
- **Symptom:** 1260px default still felt wide.
- **Cause:** Prior default width from `0.6.33`.
- **Fix:** Default width **1160** (height still **800**, centered).
- **Files:** `apps/desktop/electron/main.ts`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.33` (2026-07-17)
- **Why:** Nudge default window width −20px (1260×800).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.33.exe`.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Default window width −20px (2026-07-17)
- **Symptom:** 1280px default felt a touch too wide.
- **Cause:** Fresh-launch `BrowserWindow` width set to 1280 in `0.6.32`.
- **Fix:** Default width **1260** (height still **800**, centered).
- **Files:** `apps/desktop/electron/main.ts`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.32` (2026-07-17)
- **Why:** Wider default window (1280×800) + Store right-edge alignment after install/updater relaunch.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.32.exe`.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/src/styles.css`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Default window too narrow / Store right edges misaligned (2026-07-17)
- **Symptom:** Fresh install or post-update relaunch opened a cramped window; Featured, Refresh, All Games header, and card grid looked misaligned on the right.
- **Cause:** `BrowserWindow` defaulted to **1180×760**; scrollbar appearance could also nudge the content right edge.
- **Fix:** Default **1280×800** with `center: true` (min size unchanged). `.main-content` uses `scrollbar-gutter: stable`; Featured / library-header / section-row / game-grid are `width: 100%` so they share one content column.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Maintenance — Post-0.6.31 clean sweep (2026-07-17)
- **Why:** Owner asked to clean-sweep everything and pack up until further instructions after the post-Featured polish arc (`0.6.27`–`0.6.31`).
- **Canonical current state (this arc):**
  1. **Accent cohesion (`0.6.27`):** Decorative greens → `--accent`; green kept for Server online / Device active / completed download pills only.
  2. **Details drawer (`0.6.28`):** Install / View in Library under description, left-aligned (`.details-drawer .featured-actions { position: static }` — Featured absolute bottom-right unchanged).
  3. **Discord-style updater (`0.6.29`):** Launcher quits; dark borderless helper panel (Preparing → Verifying → Applying → Cleaning up → Starting); silent NSIS `/S`; single-instance pipe; `windowsHide`; optional `--iconPath`.
  4. **Download mini (`0.6.30`–`0.6.31`):** Icon = collapse/expand (right/anchor side); title alone opens Downloads; width + fade animation toward bottom-right; progress/background non-navigating.
- **Version ladder (local):**
  | Ver | Focus |
  |---|---|
  | `0.6.27` | Accent text / green-only-for-status |
  | `0.6.28` | Details drawer Install under description |
  | `0.6.29` | Discord-style standalone updater window |
  | `0.6.30` | Download mini collapse + title-only nav |
  | **`0.6.31`** | Download mini icon on right / reverse collapse — **current** |
- **Tree hygiene (this pass):**
  - Deleted `release-build/` intermediates (`0.6.27`–`0.6.31` EXEs, `*.blockmap`, `builder-debug.yml`, `win-unpacked/`).
  - Kept only **`apps/desktop/release/Game-Manager-Setup-0.6.31.exe`**.
  - Dead-code audit: no leftover `download-mini-text` / light updater panel leftovers in live `src`.
  - Left `.updater-v2-rollback-*` alone (optional restore).
- **Doc hygiene:** Updated System map version gotcha, **Done**, **Current Installer**, session shipping pointer.
- **Verified:** monorepo typecheck + server tests. No new package bump (already on `0.6.31`).
- **Pause:** Packed and noted — wait for further owner instructions before more UI/feature work.
- **Files:** `apps/desktop/release/*`, `apps/desktop/release-build/*`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.31` (2026-07-17)
- **Why:** Download mini icon on the right; collapse expands/shrinks from the left toward the corner.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.31.exe`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Download mini icon on anchor side (2026-07-17)
- **Symptom:** Collapse icon was on the left, so shrinking the chip made the icon slide instead of staying in the bottom-right.
- **Cause:** DOM order was toggle then text; padding favored a left icon.
- **Fix:** Put title/status first, toggle last (icon on the right). Padding `8px 8px 8px 12px`. With `right: 24px` anchoring, width animation now opens/closes to the left while the icon stays put.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.30` (2026-07-17)
- **Why:** Floating download widget — icon collapses/expands; title alone opens Downloads.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.30.exe`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Download mini collapse + title-only navigation (2026-07-17)
- **Symptom:** Whole floating download chip opened Downloads; no way to shrink it aside from leaving the page.
- **Cause:** Widget was a single `<button>` wrapping icon + text with one `onClick` → Downloads.
- **Fix:** Split into shell + icon toggle + title link. Icon collapses/expands (compact icon-only button when collapsed; width + text fade animation, still `right/bottom` anchored). Title button opens Downloads (accent underline on hover/focus). Progress text and background are non-navigating. Hover/focus styles on the icon toggle.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.29` (2026-07-17)
- **Why:** Discord-style standalone updater window (launcher quits; dark progress panel applies update).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.29.exe`.
- **Files:** `apps/updater/src/main.ts`, `apps/desktop/electron/main.ts`, `packages/shared/src/updates.ts`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Feature — Discord-style standalone updater window (2026-07-17)
- **Symptom:** Update install felt like a generic light WinForms dialog / helper, not a polished launcher-owned update experience; risk of console flash with `windowsHide: false`.
- **Cause:** `GameManagerUpdater` drove a pale FixedDialog PowerShell panel that also owned NSIS wait/relaunch; launcher spawn used `windowsHide: false`.
- **Fix:** Rebuild helper UI as a compact **borderless dark** panel (launcher colors: `#0b101a` / `#101622`, accent `#8a72ff`), Game Manager icon, rounded corners, centered, TopMost only while updating. Status driven by a temp JSON file: Preparing → Verifying (with %) → Applying → Cleaning up → Starting Game Manager → close (TopMost cleared). Single-instance via named pipe. Silent NSIS `/S` with `windowsHide: true` (no wizard/console). Launcher passes optional `--iconPath`, spawns helper with `windowsHide: true`, quits in ~250ms. Download still happens in the launcher before handoff; helper re-verifies SHA-256 then applies.
- **Files:** `apps/updater/src/main.ts`, `apps/desktop/electron/main.ts`, `packages/shared/src/updates.ts`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.28` (2026-07-17)
- **Why:** Details drawer Install button under description on the left (not Featured absolute right).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.28.exe`.
- **Files:** `apps/desktop/src/styles.css`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — View details Install button position (2026-07-17)
- **Symptom:** In View details, the Install / primary button sat bottom-right instead of under the description on the left.
- **Cause:** Drawer reused `.featured-actions`, which is `position: absolute; right: 30px; bottom: 36px` for the Featured hero.
- **Fix:** `.details-drawer .featured-actions { position: static; … justify-content: flex-start }` so the button flows under the description, left-aligned. Featured hero actions unchanged.
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.27` (2026-07-17)
- **Why:** Reduce decorative bright-green text; reserve green for true status indicators.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.27.exe`.
- **Files:** `apps/desktop/src/styles.css`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Accent text uses theme purple; green only for status (2026-07-17)
- **Symptom:** Page eyebrows, titlebar brand dot, install progress rings, and Library focus glow used bright success green as a general accent, so the UI felt less cohesive with the blue/purple theme.
- **Cause:** `--success` / hardcoded greens were reused for decorative labels and in-progress chrome, not only for healthy/completed states.
- **Fix:** Switched decorative accents to existing tokens: `.eyebrow` → `var(--accent)`; `.brand-dot` → accent fill/glow; install progress ring/spinner/indeterminate → `var(--accent)`; `.library-card.library-focus` pulse → accent. **Kept green** for Server online / Device active dots and Downloads terminal `status-pill` (completed) via `var(--success)`. In-progress pills already used accent soft purple. Layout/typography/buttons unchanged.
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Maintenance — Post-0.6.26 Featured-arc clean sweep (2026-07-17)
- **Why:** Owner asked to note everything and do a clean sweep after the Featured/Store polish arc (`0.6.15` → `0.6.26`).
- **Follow-up (same day):** Owner also asked to document **nodes, launchers, where things live, how flows work, and how fixes were fixed** → added standing section **System map (nodes, launchers, where things live)** near the top of this file + expanded **Key Files**.
- **Canonical current state (Featured hero):**
  - Fixed panel height **360px** (no `vh` — resize must not move internal layout).
  - Stationary artwork + **opacity crossfade** only (no Ken Burns, no mouse parallax, no copy slide-in). Auto-rotate **12s**, pause on hover, centered dots.
  - Per-slide `.featured-content-layer` fades with art (`--featured-fade-duration: 1.1s`; reduced-motion → near-instant).
  - “Featured” pill absolute **top-left** (`.featured-badge`).
  - Copy block `.featured-copy`: `bottom: 84px`, `right: max(200px, 24%)`, `max-height: 230px`, flex column `gap: 10px`.
  - Title in `.featured-title-slot`: `font-size: clamp(28px, 5.2cqi, 52px)` (panel-relative via `container-type: inline-size` on `.featured-game`), `line-height: 1.4`, 2-line clamp, slot `max-height: calc(2 * 1.4em + 0.15em)` so descenders are not cropped.
  - Description restored: 3-line clamp; omitted from DOM when empty.
  - Edition badges live in `.featured-metadata` with version/size; meta + actions at `bottom: 36px`; dots bottom-center.
- **Also in this arc (not Featured-only):** Store search fixed **280px** width (no focus expand); shared `GamesSearchField`; Library client-side title search + empty state; Library ⋯ menu is a `createPortal` fixed popover.
- **Version ladder (local immutable EXEs; Dropbox is publish source of truth):**
  | Ver | Focus |
  |---|---|
  | `0.6.15` | Motion pass (later simplified) |
  | `0.6.16` | Library overflow portal + early meta spacing |
  | `0.6.17` | Hero simplified (stationary; description temporarily removed) |
  | `0.6.18` | Stable height across slides |
  | `0.6.19` | Centered dots, description + synced fade, Store/Library search |
  | `0.6.20` | No reserved blank title/description heights |
  | `0.6.21` | Descenders + badges into metadata + lower bottom tags |
  | `0.6.22` | Fixed px height (no `vh` resize drift) |
  | `0.6.23` | Copy bottom-anchored; panel 353px |
  | `0.6.24` | Title slot + line-height for 2-line descenders; panel 360px |
  | `0.6.25` | Title scales with panel (`cqi`) so expanded sidebar matches collapsed fit |
  | **`0.6.26`** | Copy nudged down (`bottom: 84px`) |
  | **`0.6.27`** | Accent text/theme cohesion — green only for status — **current** |
- **Tree hygiene (this pass):**
  - Deleted regenerable `release/win-unpacked/` and `release-build/win-unpacked/`.
  - Deleted `release-build/*.blockmap`, `builder-debug.yml`, and intermediate local EXEs `0.6.15`–`0.6.25` under `release-build/` (duplicates of the polish ladder).
  - Kept only **`apps/desktop/release/Game-Manager-Setup-0.6.26.exe`**.
  - Removed unused `container-name: featured` (no `@container featured` rules; `container-type` + `cqi` kept). Ships in the next package bump unless rebuilt sooner.
  - Confirmed no dead Ken Burns / parallax / `featured-copy-in` CSS or handlers remain in `apps/desktop/src`.
  - Left `.updater-v2-rollback-*` alone (optional restore).
- **Doc hygiene (this pass):** Updated **Done**, **Current Installer**, and stale session/page-size notes that still said `0.6.14` / Load More **12**.
- **Verified:** monorepo typecheck + server tests.
- **Files:** `apps/desktop/release/*`, `apps/desktop/release-build/*`, `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.26` (2026-07-17)
- **Why:** Nudge Featured title + description slightly lower.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.26.exe`.
- **Files:** `apps/desktop/src/styles.css`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Featured copy lower (2026-07-17)
- **Symptom:** Title/description sat a bit high above the meta/actions row.
- **Cause:** `.featured-copy` `bottom: 96px`.
- **Fix:** `bottom: 84px` (12px lower).
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.25` (2026-07-17)
- **Why:** Featured title still clipped with expanded sidebar; scale type to panel width.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.25.exe`.
- **Files:** `apps/desktop/src/styles.css`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Featured title fits collapsed sidebar but not expanded (2026-07-17)
- **Symptom:** Long Featured titles (e.g. Librarian) look fine with collapsed sidebar, clip when sidebar is expanded.
- **Cause:** Title used `5vw` (window width). Expanded sidebar narrows the Featured panel without shrinking the font, so the title wraps harder and line-clamp crops glyphs.
- **Fix:** `container-type: inline-size` on `.featured-game`; title `font-size: clamp(28px, 5.2cqi, 52px)`; looser copy `right` / line-height / slot max-height.
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.24` (2026-07-17)
- **Why:** Fix Featured two-line title descender clipping (e.g. “Library!” / “Tidy”).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.24.exe`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Featured title descenders clipped on line 2 (2026-07-17)
- **Symptom:** Titles like “Librarian: Tidy Up the Arcane Library!” cut off `y` / similar glyphs on the second line.
- **Cause:** `-webkit-line-clamp: 2` with `line-height: 1.2` cropped the line box; parent `max-height` was also tight.
- **Fix:** Wrap title in `.featured-title-slot` with `font-size` + `max-height: calc(2 * 1.35em)`; title uses `line-height: 1.35` and 2-line clamp. Panel **360px**; copy `max-height: 220px`. *(Superseded metrics: see `0.6.25`/`0.6.26` for current `cqi` / `bottom: 84px`.)*
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.23` (2026-07-17)
- **Why:** Lower Featured title/description toward the bottom controls; panel height **353px** (+5 from 348).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.23.exe`.
- **Files:** `apps/desktop/src/styles.css`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Featured copy lower + panel +5px (2026-07-17)
- **Symptom:** Owner wanted title/description lower in the hero, not under the badge; panel a bit taller.
- **Cause:** Copy was top-anchored at `top: 60px` after the fixed-height fix.
- **Fix:** Anchor `.featured-copy` with `bottom: 92px` (above meta/actions). Panel height **353px** fixed (still no `vh`). Resize still does not redistribute layout because height is constant.
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.22` (2026-07-17)
- **Why:** Ship fixed Featured card height (no `vh`) so resize does not move hero content; +8px taller for two-line titles.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.22.exe`.
- **Files:** `apps/desktop/src/styles.css`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Featured hero fixed height (no resize drift) (2026-07-17)
- **Symptom:** Resizing the launcher moved Featured title/description/meta/buttons/dots vertically.
- **Cause:** Panel used `height: clamp(340px, 44vh, 420px)` so card height tracked window height; title/description were bottom-anchored while the badge was top-anchored, so the internal stack redistributed when `vh` changed.
- **Fix:** Lock `.featured-game` to **348px** (fixed; +8px over prior 340px min). Anchor copy with fixed `top: 60px` below the badge (not `bottom`). Meta/actions/dots keep fixed bottom insets. Removed `%`/`vh`-based max-heights on copy. Title `line-height: 1.2` for descenders. Panel behaves as a fixed card.
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.21` (2026-07-17)
- **Why:** Ship Featured title descender fix, tighter bottom metadata grouping, and small copy/meta vertical shifts.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.21.exe`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Featured two-line title clip + tighter bottom tags (2026-07-17)
- **Symptom:** Two-line titles clipped descenders; title/description sat a bit high; edition badges were separated from version/size; meta felt high above the panel edge.
- **Cause:** Title `line-height: 1.05` with line-clamp clipped glyphs; copy/meta `bottom` offsets left too much air under the badge and above the dots; edition badges lived in the copy stack.
- **Fix:** Title `line-height: 1.18` + slight padding for descenders; copy moved down (`bottom: 88px`, gap 10px); meta/actions lowered to `bottom: 36px`; edition badges rendered inline in `.featured-metadata` with 8px gap (wrap allowed, capped height). Panel height unchanged.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.20` (2026-07-17)
- **Why:** Ship Featured title/description spacing fix (no reserved blank lines) with bottom controls still anchored.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.20.exe`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Featured short title/description gaps (2026-07-17)
- **Symptom:** One-line titles and short descriptions left large empty gaps before the next element.
- **Cause:** Title and description each used fixed `height` (2-line / 3-line reserved blocks), so short text still occupied the full reserved space.
- **Fix:** Shared `.featured-copy` flex column with `gap: 14px`; title/description use `max` line-clamp only (no fixed height). Empty description omitted from DOM. Meta + actions absolutely anchored at bottom; dots stay bottom-center. Panel height remains fixed; copy sits in a max-height area above the bottom bar.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.19` (2026-07-17)
- **Why:** Ship Featured polish (centered dots, description, synced fade) + fixed Store search + Library search.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.19.exe`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Featured dots center, description + synced fade; Store/Library search (2026-07-17)
- **Symptom:** Dots sat bottom-left; description was removed; text changed abruptly vs art; Store search widened on focus; Library had no search.
- **Cause:** Absolute `left: 30px` on dots; description omitted for height stability; single content node swapped without opacity; `.search-box:focus-within` grew width 280→360; Library header had no search field.
- **Fix:** Center dots with `left: 50%` + `translateX(-50%)` and extra bottom padding. Restore description in a reserved 3-line clamped block. Stack per-slide content layers that opacity-fade with slides (1.1s ease; reduced-motion shortens). Fixed search width 280px (glow kept). Shared `GamesSearchField`; Library filters installed titles case-insensitively with distinct empty state; clearing restores full list; “View in Library” clears Library search so focus still works.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.18` (2026-07-17)
- **Why:** Ship stable Featured panel height so All Games no longer jumps on slide change.
- **What this build includes (vs `0.6.17`):** Fixed Featured height; 2-line title clamp; reserved edition/meta/action slots; description already gone; stationary art + crossfade only.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.18.exe`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Featured panel height stable across slides (2026-07-17)
- **Symptom:** Switching featured games moved the All Games heading/grid up and down.
- **Cause:** Panel used `min-height` only, so multi-line titles and optional edition badges could grow the hero above the minimum.
- **Fix:** Lock `.featured-game` to fixed `height`/`max-height` (same clamp). Title limited to 2 lines with ellipsis. Reserved fixed slots for edition badges and meta. Actions `min-height` locked. Artwork stays absolute `cover` fill. Badge remains absolute top-left (out of flow). No parallax/Ken Burns/copy motion; opacity crossfade only.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.17` (2026-07-17)
- **Why:** Ship Featured hero simplification for testing.
- **What this build includes (vs `0.6.16`):** Stationary featured banner (no parallax / Ken Burns / copy slide-in); description removed; “Featured” pill moved to top-left over artwork; carousel crossfade + dots + actions kept.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.17.exe`.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Featured hero simplified (stationary + leaner copy) (2026-07-17)
- **Symptom:** Featured banner felt busy — mouse parallax, Ken Burns zoom, copy slide-in on rotate, and a long description competed with the artwork.
- **Cause:** Motion pass added continuous/interactive movement plus description text in the hero copy stack; “Featured” pill sat in the bottom copy block.
- **Fix:** Removed parallax handlers/CSS, Ken Burns animation, and `featured-copy-in`. Kept only opacity crossfade between slides + pause-on-hover for auto-rotate. Removed description. Moved “Featured” to absolute top-left (`.featured-badge` with subtle backdrop). Title, edition badges, meta, actions, and dots unchanged in role; card size unchanged.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.16` (2026-07-17)
- **Why:** Ship Library overflow-menu popover fix + prior featured meta spacing for testing.
- **What this build includes (vs `0.6.15`):** Library ⋯ menu is a `createPortal` fixed popover (no embedded panel edges over title/details); featured meta↔dots spacing (`padding-bottom: 10px` on `.featured-copy`).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.16.exe` (use `release-build/` output if `release/win-unpacked` is file-locked).
- **Owner action:** Install locally to verify Library menu. Publish only when ready.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Library overflow menu floating popover (2026-07-17)
- **Symptom:** Opening the Library card ⋯ menu showed rounded dropdown edges layered over the title/details section, like a second panel inside the card.
- **Cause:** Menu was absolutely positioned inside the card; `.menu-open` set `overflow: visible` so the dropdown painted over `.game-card-info` while still visually belonging to the card chrome.
- **Fix:** Portal the menu to `document.body` with `position: fixed`, anchored under the ⋯ button (8px gap), flip/clamp to stay in the window, own shadow/border, z-index 60. Removed `.menu-open` overflow override. Outside click + Escape still close; first menuitem receives focus; card size/grid unchanged; overflow stays `hidden` on the card.
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### UI — Featured hero meta vs pagination spacing (2026-07-17)
- **Symptom:** Version/size metadata pills sat too close to the featured carousel dots.
- **Cause:** Copy aligned to the card bottom padding while dots were absolutely placed near the same baseline (`bottom: 22px`), so the two rows collided visually.
- **Fix:** Added `padding-bottom: 10px` on `.featured-copy` only — lifts the tags row ~10px above the dots without changing tag styles, dot position/size, or card `min-height`.
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.15` (2026-07-17)
- **Why:** Ship the motion UI pass (micro-animations, cinematic featured hero, richer card hover) as an immutable installer for owner review.
- **What this build includes (vs `0.6.14`):** Card enter stagger; button press; search expand; drawer fade/scale; status toast; featured Ken Burns + parallax + 12s auto-rotate crossfade; card glow/zoom/fade-in overlay buttons.
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.15.exe` (also under `release-build/` if `release/win-unpacked` was file-locked during package).
- **Gotcha:** If `package:windows` fails with `app.asar` in use, build with `-c.directories.output=release-build` then copy the setup EXE into `release/`. Close anything that might hold the old `win-unpacked` folder (Explorer preview, antivirus scan) and delete it when free.
- **Owner action:** Install locally to review. Publish via Admin only when ready (`/Releases/Game-Manager-Setup-0.6.15.exe`).
- **Files:** `apps/desktop/package.json`, `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.

#### UI — Motion pass: micro-animations, cinematic hero, richer card hover (2026-07-17)
- **Why:** Owner started a UI polish pass; first batch is motion/presence while keeping the existing dark Store/Library look.
- **What changed:**
  1. **Micro-animations:** Store/Library cards fade+scale in with staggered delay on grid load; buttons press (`scale(0.97)`); Store search expands 280→360px on focus; details drawer fades+scales in (not only slide); status messages use a bottom **toast** with slide in/out (activation screen keeps inline message).
  2. **Featured hero:** Top catalog games (up to 8) auto-rotate every **12s** with image crossfade + copy fade-in; Ken Burns slow zoom/pan on the active slide; darker left+bottom scrim; light mouse parallax; pause rotation while hovered; dot indicators to jump slides.
  3. **Card hover:** Soft accent glow + deeper shadow; image zoom **~3%**; overlay gradient fades in; overlay buttons fade/rise instead of popping; lift slightly more (`-5px`).
- **A11y:** `prefers-reduced-motion` disables Ken Burns, parallax, card enter, search expand, toast travel (instant show).
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md`.
- **Note:** Packaged as `0.6.15` (`Game-Manager-Setup-0.6.15.exe`).

#### Maintenance — Post-0.6.14 clean sweep (2026-07-17)
- **Why:** Owner confirmed single-instance works; asked to note everything and sweep leftovers after the 0.6.13/0.6.14 arc.
- **What changed:**
  - Confirmed Recent Fixes already cover: single-instance (`0.6.14`), one-install-at-a-time, Library hover/title, YoRHa pill, page size 20, Settings copy, package entries `0.6.13` / `0.6.14`.
  - Updated stale **Current Installer** footer (still said `0.5.0` / `GameManagerUpdater.exe`) to **`0.6.14`** and `.cjs` handoff.
  - Deleted regenerable release junk: `builder-debug.yml`, `*.blockmap`. Attempted delete of `release/win-unpacked/` — most files removed; **`resources/app.asar` remained locked** by another process (not Game Manager.exe under Local\\Programs). Safe to delete manually after reboot or when nothing holds the file; next `package:windows` recreates `win-unpacked` anyway.
  - Kept local installers: `Game-Manager-Setup-0.6.14.exe` (current) + `0.6.13.exe` (prior). Older local EXEs were already gone.
  - Kept `.updater-v2-rollback-20260717-165242/` (optional restore; delete when no longer needed).
  - Wired desktop update handoff to shared `formatUpdaterLaunchArgv` (was exported but unused; argv shape unchanged). Ships in the next package build unless rebuilt sooner.
- **Files:** `apps/desktop/release/*`, `apps/desktop/electron/main.ts`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.14` (2026-07-17)
- **Why:** Ship single-instance launcher behavior as an immutable installer.
- **What this build includes (vs `0.6.13`):** Single-instance lock via Electron `requestSingleInstanceLock` / `second-instance` — second launches quit and focus/restore the existing window (works during update download; post-update relaunch starts fresh after the old process exits).
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.14.exe`.
- **Owner action:** Upload `/Releases/Game-Manager-Setup-0.6.14.exe` → Validate → Publish. Do not overwrite older EXEs.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Behavior — Single-instance Game Manager (2026-07-17)
- **Symptom:** Launching Game Manager again (shortcut, Start Menu, EXE, or while already open) started a second process/window.
- **Cause:** Main process never called Electron’s single-instance APIs, so each launch was a new Chromium/Electron process.
- **Fix:** After `userData` path setup, call `app.requestSingleInstanceLock()`. If the lock fails, `app.quit()` immediately and skip `whenReady` window creation. Primary instance listens for `second-instance`, then restores (if minimized), shows, focuses, and briefly toggles always-on-top on Windows so focus steals reliably. Updater still owns installer argv via `GameManagerUpdater`; Game Manager relaunch after update starts when the previous PID is gone, so it becomes the new primary instance. No custom file locks.
- **Manual checks:** (1) normal launch, (2) launch again while open → one window focused, (3) launch while minimized → restored + focused, (4) after update relaunch → one instance, (5) launch again while an update is downloading → focus existing, download continues.
- **Files:** `apps/desktop/electron/main.ts`, `PROJECT_NOTES.md`.

#### Package — Desktop `0.6.13` (2026-07-17)
- **Why:** Ship all desktop UI/behavior changes that landed after `0.6.12` as a new immutable installer (`Game-Manager-Setup-0.6.13.exe`).
- **What this build includes (vs `0.6.12`):**
  1. **One install at a time** — global busy gate for Install / Retry / Try Again; Store Install disabled for other games while one is preparing/downloading/extracting; exclusive slot claimed before any `await`.
  2. **Library card hover** — Store-like lift + overlay Play on hover/`focus-within`.
  3. **Library title alignment** — removed Library-only content offset so the header matches Store/Downloads/Settings.
  4. **YoRHa Edition pill** — desktop shows Game of the YoRHa Edition when the catalog flag is set (server/admin already supported; restart server if not yet).
  5. **Store/Library page size** — `GAMES_PAGE_SIZE` **20** (was 12) for Store Load more batches and Library pages.
  6. **Settings copy** — “Games download and install here.” / “Your settings stay on this PC across updates.”
- **Artifact:** `apps/desktop/release/Game-Manager-Setup-0.6.13.exe` (version from `apps/desktop/package.json` → `0.6.13`).
- **Owner action:** Upload to Dropbox as `/Releases/Game-Manager-Setup-0.6.13.exe` → Admin Validate → Publish. Do not overwrite an older published EXE. Restart server if YoRHa admin/API was not loaded yet.
- **Files:** `apps/desktop/package.json`, `apps/desktop/src/{App.tsx,styles.css}`, `PROJECT_NOTES.md` (+ server/shared for YoRHa if not already running).

#### UI — Settings install-location copy shortened (2026-07-17)
- **Symptom:** Settings paragraphs for library folder and local data were longer than needed.
- **Cause:** Older help text was verbose.
- **Fix:** Library location blurb → “Games download and install here.” Local data blurb → “Your settings stay on this PC across updates.”
- **Files:** `apps/desktop/src/App.tsx`, `PROJECT_NOTES.md`.

#### UI — Store/Library page size 20 (2026-07-17)
- **Symptom:** Store Load more and Library paging used batches of 12, which felt small on a multi-column grid.
- **Cause:** `GAMES_PAGE_SIZE` was hardcoded to `12`.
- **Fix:** Raised to `20`. Store reset-on-leave still uses this constant (notes that still said `12` are outdated).
- **Files:** `apps/desktop/src/App.tsx`, `PROJECT_NOTES.md`.

#### Behavior — One game install at a time (2026-07-17)
- **Symptom:** Store allowed starting multiple game downloads/installs in parallel.
- **Cause:** Install only blocked re-clicking the *same* game; there was no global busy gate across catalog Install, Downloads Retry, or Library Try Again.
- **Fix:** While any download is preparing/downloading/extracting (or has in-progress install UI), other Install/Retry actions are refused with “Only one download at a time.” and Store Install buttons for other games stay disabled. An `exclusiveInstallGameIdRef` claims the slot synchronously before any `await` (and clears on cancel/fail/complete) so rapid double-starts cannot race. Installed / Check files still open Library.
- **Files:** `apps/desktop/src/App.tsx`, `PROJECT_NOTES.md`.

#### UI — Library card hover matches Store (2026-07-17)
- **Symptom:** Library installed cards always showed Play on the artwork; Store cards lift on hover and reveal actions via overlay.
- **Cause:** Library used a permanently visible `.card-play-button` plus a custom dim `::after`, instead of the shared `.card-overlay` reveal used by Store.
- **Fix:** Installed Library cards use `.card-overlay` with Play (opacity 0 → 1 on `:hover` / `:focus-within`, same 0.18s ease). Keep shared `.game-card` lift (`translateY(-3px)`, 0.18s). Preserve title/size/last played/edition badges and ⋯ menu. Reduced-motion disables lift/image scale. Grid does not reflow (transform only).
- **Files:** `apps/desktop/src/{App.tsx,styles.css}`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### UI — Library page title alignment (2026-07-17)
- **Symptom:** Switching to Library made the page title jump vs Store / Downloads / Settings.
- **Cause:** `.main-content.library-content` added `margin-left: 8px`, a tighter `padding-right`, and a different `max-width`, so the shared `library-header` sat in a different inset than other pages.
- **Fix:** Removed those Library-only content offsets. Library still uses `main-content` padding (28px) and the same `library-header` wrapper; kept only `.library-content .game-grid { --game-card-width: 264px }` for card sizing.
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Feature — Game of the YoRHa Edition badge (2026-07-17)
- **Why:** Owner wanted another optional edition tag alongside Deluxe / All DLC / GOTY (NieR:Automata naming).
- **What changed:** New optional `isYorhaEdition` (DB `is_yorha_edition`, default 0) with safe migration. Admin checkbox “Game of the YoRHa Edition”. Shared type + create/update API + catalog. Desktop shows the same-style edition pill when enabled.
- **Files:** `packages/shared/src/index.ts`, `apps/server/src/{db,models,app,adminPage}.ts`, `apps/server/test/app.test.ts`, `apps/desktop/src/App.tsx`, `PROJECT_NOTES.md`.

#### Maintenance — Updater notes + clean sweep (2026-07-17)
- **Why:** Consolidate the updater fix story and remove leftover diagnostic/packaging junk after the v2 work.
- **What changed:** Replaced the outdated Phase 1 / target-architecture block with current architecture + fix ledger. Removed `apps/server/scripts/diag-update-hashes.ts`, stopped generating/copying unused `GameManagerUpdater.cmd`, dropped unused `export { installerFileNameFromPath }` from `releases.ts`, deleted local build junk (`win-unpacked`, `builder-debug.yml`, stale `latest.json`) and leftover `.cmd` helper copies. Kept `.updater-v2-rollback-*` (optional restore) and `write-update-manifest.mjs` (CLI publish helper).
- **Files:** `PROJECT_NOTES.md`, `apps/server/src/releases.ts`, `apps/updater/scripts/package-windows.mjs`, `apps/desktop/scripts/copy-updater-resources.mjs`, local `release/` / helper dist artifacts.

#### Feature — Desktop install panel during silent update (2026-07-17)
- **Why:** Silent NSIS (`/S`) fixed early-exit installs but left no on-screen indication after the launcher quit, so updates felt stuck or invisible.
- **What changed:** `GameManagerUpdater` writes/runs a small always-on-top WinForms panel (“Installing update…” marquee → “Starting Game Manager…”), runs NSIS `/S` while the panel stays open, waits for setup to finish, relaunches the app, then closes the panel and cleans Updates temps. First shipped in `0.6.10`.
- **Owner action:** Publish a build that includes the panel helper, then update from a prior build to see it.
- **Files:** `apps/updater/src/main.ts`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — Dropbox `files/download` Content-Type 400 on update check (2026-07-17)
- **Symptom:** Publishing worked; server logged Dropbox 400 Bad Content-Type `application/x-www-form-urlencoded` when checking updates.
- **Cause:** `downloadFileText` (reads `latest.json`) still used Axios POST with no body; Axios injected form Content-Type. Dropbox content download rejects that.
- **Fix:** `downloadFileText` uses Node `https` with Authorization + Dropbox-API-Arg only (no Content-Type / no body).
- **Files:** `apps/server/src/dropbox.ts`, `PROJECT_NOTES.md`.

#### Feature — Admin delete inactive release (2026-07-17)
- **Why:** Owner needed to remove bad/superseded versions from release history after mistaken publishes.
- **What changed:** `DELETE /api/admin/releases/:id` removes inactive history rows only; active release must be rolled back or superseded first. Admin history shows Delete with confirm. Does not delete Dropbox installer files.
- **Files:** `apps/server/src/{releases,app,adminPage}.ts`, `apps/server/test/app.test.ts`, `PROJECT_NOTES.md`.

#### Fix — NSIS installer closes before install finishes (2026-07-17)
- **Symptom:** After Download update → Install, the setup window closed (or install aborted) before finishing; app sometimes relaunched mid-install.
- **Cause:** `GameManagerUpdater` used raw `spawn(installer)` and treated the first process exit as “done”. Electron-builder NSIS often exits its stub/parent quickly while install work continues. The helper then relaunched Game Manager and **deleted the local setup EXE**, interrupting the still-running install.
- **Fix:** Run NSIS silently with `/S` via PowerShell `Start-Process -Wait`, then wait until the setup image name is gone from `tasklist`, wait for the relaunch EXE to be readable, and only then relaunch + delete Updates temps. Packaged as `0.6.8`.
- **Owner action:** Upload `Game-Manager-Setup-0.6.8.exe`, Validate → Publish. Update from the previous build to verify Install waits until complete.
- **Files:** `apps/updater/src/main.ts`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.

#### Fix — App update checksum mismatch (same size, different SHA) (2026-07-17)
- **Symptom:** Settings → Download update failed with “failed checksum verification” while expected/downloaded sizes both matched (~79 MB). Expected SHA came from publish; downloaded SHA differed (e.g. `ec894e7f…` vs `98674e06…`).
- **Cause:** Two issues. (1) Publish hashed Dropbox **content API** (`files/download`) while the desktop downloaded Dropbox **temporary CDN links** — those paths can disagree after overwrites. (2) Desktop used Chromium `fetch` + `Readable.fromWeb`, then both a `data` listener **and** `pipeline` on the same stream, which can corrupt/desync the on-disk bytes while still reporting the correct byte count.
- **Fix:** Server `hashFile` now hashes the **temporary-link** bytes (same path clients download). Desktop update download uses Node `http(s)` with `Accept-Encoding: identity`, a single `Transform` that writes + SHA-256s, then re-hashes the file to detect on-disk modification. Built `Game-Manager-Setup-0.6.5.exe`.
- **Owner action:** Restart the server. **Manually install** `apps/desktop/release/Game-Manager-Setup-0.6.5.exe` once (0.5.0/0.6.4 cannot self-update through the broken downloader). Then upload `0.6.5` to Dropbox, Validate → Publish. Future in-app updates should verify cleanly.
- **Files:** `apps/server/src/dropbox.ts`, `apps/desktop/electron/main.ts`, `apps/desktop/package.json`, `apps/server/scripts/diag-update-hashes.ts`, `PROJECT_NOTES.md`.

#### Feature — Updater v2 rebuild started (2026-07-17)
- **Why:** Fragile Axios hashing, mutable installer paths, and launcher-spawned NSIS installs needed a clean Dropbox + dedicated updater EXE architecture.
- **What changed:** Rollback snapshot; Phase 1 documentation; shared `updates.ts` contracts; subsequent phases rewrite server/desktop/helper only (games downloads untouched).
- **Files:** `PROJECT_NOTES.md`, `packages/shared/src/updates.ts`, `apps/server/src/{dropbox,releases,app}.ts`, `apps/desktop/**`, `apps/updater/**`.

#### Fix — Dropbox stream error bodies not decoded (2026-07-17)
- **Symptom:** Admin Validate showed `Dropbox request failed: {"_events":{},"_readableState":{...}}` instead of a real Dropbox message.
- **Cause:** `hashFile` uses `responseType: "stream"`. On HTTP failure, Axios puts a Node Readable in `error.response.data`. The sync formatter `JSON.stringify`’d that stream object.
- **Fix:** `normalizeDropboxError` is async. On failure only, it reads the error stream (or string/buffer/JSON) up to 64 KB, parses Dropbox `error_summary` / `.tag` / path lookup fields, includes HTTP status in logs and admin messages, and never stringifies stream internals or secrets.
- **Unchanged:** Successful installer downloads still stream straight into SHA-256 (no full-file buffer).
- **Owner action:** Restart the server and Validate again.
- **Files:** `apps/server/src/dropbox.ts`, `PROJECT_NOTES.md`.

#### Fix — Admin Releases Dropbox 400 on Validate (2026-07-17)
- **Symptom:** Admin → Releases → Validate showed `Dropbox rejected the download request (Content-Type)` for `/Software Releases/Game-Manager-Setup.exe`.
- **Cause:** Dropbox `files/download` rejects any `Content-Type` header. Axios 1.x injects one on POST even with `undefined` body. Earlier attempts (`"Content-Type": ""` / plain `delete`) do not work reliably because request headers are an `AxiosHeaders` instance.
- **Fix:** `hashFile` (and `downloadFileText`) now POST with `undefined` body, `responseType: "stream"` for hashing, Authorization + Dropbox-API-Arg only, and `transformRequest` that calls `headers.delete("Content-Type")` when `headers instanceof AxiosHeaders`. Removed the buffered `arraybuffer` path so Validate always uses the streaming hasher.
- **Owner action:** Restart the server and Validate again (hashing ~80MB can take a minute).
- **Files:** `apps/server/src/dropbox.ts`, `PROJECT_NOTES.md`.

#### Fix — Admin Releases “could not be read for verification” (2026-07-17)
- **Symptom:** Admin → Releases → Validate showed `The Dropbox installer could not be read for verification.`
- **Cause:** Validate streams the full setup EXE from Dropbox to compute SHA-256. The streamed download path was failing/hanging for ~80MB installers, and the catch block hid the real Dropbox error behind a generic message.
- **Fix:** When size is known, hash via a single buffered Dropbox download (`arraybuffer`) with a 10-minute timeout instead of an open-ended stream. Surface the underlying safe Dropbox error in Admin. Show a “this can take a minute” status while validating.
- **Owner action:** Restart the server, then Validate again with `/Releases/Game-Manager-Setup.exe`. Wait for the hash to finish before assuming failure.
- **Files:** `apps/server/src/{dropbox,releases,adminPage}.ts`, `PROJECT_NOTES.md`.

#### UI — Leaving Store resets Load more (2026-07-17)
- **Symptom:** After expanding Store with Load more, switching to Library/Downloads/Settings and back kept the expanded list, so Load more stayed hidden until search changed.
- **Cause:** `storeVisibleCount` only reset on search text changes, not on view navigation.
- **Fix:** When `activeView` is anything other than `store`, reset `storeVisibleCount` to the initial page size (`GAMES_PAGE_SIZE`, currently `20`). Returning to Store shows the first batch again with Load more when more games exist.
- **Files:** `apps/desktop/src/App.tsx`, `PROJECT_NOTES.md`.

#### UI — Installer filename without version (2026-07-17)
- **Why:** Owner sets the release version in Admin → Releases / updater manifest, and wanted the built setup file to always be named the same for Dropbox upload.
- **What changed:** electron-builder `artifactName` is now `Game-Manager-Setup.exe` (no `${version}`). `write-update-manifest` defaults to that filename and `/Releases/Game-Manager-Setup.exe`. Desktop update download fallback filename matches. Admin Releases path placeholder updated.
- **Gotcha:** Replacing the same Dropbox path still requires **Validate → Publish** after every upload so `latest.json` SHA-256 matches the new bytes. Enter the updater version in Admin (not in the EXE filename).
- **Files:** `apps/desktop/package.json`, `apps/desktop/scripts/write-update-manifest.mjs`, `apps/desktop/electron/main.ts`, `apps/server/src/adminPage.ts`, `PROJECT_NOTES.md`.

#### Feature — GOTY Edition badge (2026-07-17)
- **Why:** Admin already had Deluxe Edition and Includes All DLC toggles; owner wanted GOTY Edition as a third optional badge.
- **What changed:** New optional `isGotyEdition` (DB `is_goty_edition`, default 0) with safe migration. Admin game drawer checkbox beside the existing edition switches. Shared type + create/update API + catalog. Desktop shows a “GOTY Edition” purple pill on hero/cards/drawer when enabled (same style as other edition badges).
- **Files:** `packages/shared/src/index.ts`, `apps/server/src/{db,models,app,adminPage}.ts`, `apps/server/test/app.test.ts`, `apps/desktop/src/App.tsx`, `PROJECT_NOTES.md`.
- **Tests:** edition badge persistence test now covers GOTY create/update; catalog defaults `isGotyEdition: false`.

#### Fix — Updater checksum mismatch after 0.6.0 release (2026-07-17)
- **Symptom:** A launcher on `0.5.0` detected update `0.6.0`, but **Download update** failed with `Installer checksum did not match`. The installer was not launched.
- **Cause:** The updater manifest pinned only `installerPath` + SHA-256. Admin publishing hashed the Dropbox file at publish time, but later `POST /api/updates/download` generated a temporary link for the **current file at that mutable path**. If the setup EXE was replaced at the same Dropbox path after publishing (or otherwise changed between publish and download), the temp link delivered different bytes while the manifest still held the old hash. This was a correct security failure: desktop SHA-256 verification caught the mismatch. The live comparison attempt was stopped before completion because it was streaming the full installer and hung, but the code path showed the mutable-path/revision gap clearly.
- **Fix:**
  - Manifest remains backward compatible but now may include `installerSize`, `dropboxRev`, `dropboxContentHash`, and `dropboxServerModified`.
  - Admin validation captures canonical Dropbox path, filename, size, streamed SHA-256, revision/content metadata, and returns a short-lived signed validation token. **Publish requires that token**, re-fetches metadata, confirms it is the same revision/size/path that was validated, then re-hashes before uploading `latest.json`.
  - `POST /api/updates/download` refuses to issue a temporary link when the live Dropbox metadata no longer matches pinned manifest metadata (`UPDATE_INSTALLER_CHANGED`) instead of sending a link that will later checksum-fail.
  - Server Dropbox hashing now rejects HTML responses, enforces byte count vs metadata, resolves only after stream end, and logs safe path/size/revision diagnostics without tokens or temp URLs.
  - Electron updater keeps SHA-256 verification, writes only to a fresh `.partial`, rejects non-2xx/HTML/unexpected redirects, enforces byte count, closes the stream before hashing, deletes unverified files on mismatch, and returns structured safe errors (expected/actual SHA and size) instead of the generic Electron remote-method wrapper.
  - Admin Releases shows Dropbox revision / modified time and states that Publish applies to the exact validated revision. Editing version/path/notes invalidates validation.
- **Rule:** Treat published installer files as **immutable**. Do not replace `/Releases/Game-Manager-Setup-X.Y.Z.exe` after publishing. If an installer was replaced or the manifest is stale, publish a new unique filename/version (preferred: `0.6.1`) or revalidate and republish only if the target devices have not consumed the bad manifest.
- **Recovery for current `0.6.0`:**
  1. Prefer building/publishing `0.6.1` as `Game-Manager-Setup-0.6.1.exe` under `/Releases/Game-Manager-Setup-0.6.1.exe` so the filename is immutable and unambiguous.
  2. In Admin → Releases, enter version `0.6.1`, the Dropbox path above, and notes → **Validate release** → **Publish release**. This replaces `/Releases/latest.json`.
  3. If you must keep `0.6.0`, revalidate `/Releases/Game-Manager-Setup-0.6.0.exe` and publish only if no users need the previous bytes; otherwise old manifests/clients may remain confusing.
  4. PowerShell local hash check: `Get-FileHash "apps\desktop\release\Game-Manager-Setup-0.6.1.exe" -Algorithm SHA256`.
  5. Manifest check: download/read `/Releases/latest.json` and confirm `sha256` equals the PowerShell hash (case-insensitive) and `installerSize` equals `(Get-Item "apps\desktop\release\Game-Manager-Setup-0.6.1.exe").Length`.
  6. Test from a `0.5.0` launcher: Settings → Check for updates → Download update. It should download the exact byte count, verify SHA-256, and show **Ready to install**. Do not click Install & Restart until no game downloads/extractions are active.
- **Verified:** monorepo typecheck; server tests **30/30**; Windows NSIS rebuild; `write-update-manifest` now writes `installerSize` too.
- **Files:** `packages/shared/src/index.ts`, `apps/server/src/{dropbox,releases,db,models,app}.ts`, `apps/server/src/adminPage.ts`, `apps/server/.env.example`, `apps/server/test/app.test.ts`, `apps/desktop/electron/{main.ts,preload.cts}`, `apps/desktop/src/{App.tsx,vite-env.d.ts}`, `apps/desktop/scripts/write-update-manifest.mjs`, `PROJECT_NOTES.md`.

#### Session — 2026-07-17 night (updater + Releases + Store UI)
- **Work landed this session (all logged in entries above/below):**
  1. Dropbox-backed desktop updater (`0.5.0`) — Settings check/download/verify/Install & Restart.
  2. Admin **Releases** tab — validate/hash/publish/rollback `latest.json` without hand-editing the manifest.
  3. Configured real `apps/server/.env` with `DROPBOX_UPDATE_MANIFEST_PATH=/Releases/latest.json` (was missing; only existed in `.env.example`). Restart server after env changes.
  4. Store UI: “Showing X of Y” moved **above** Load more; installer rebuilt.
  5. Checksum-mismatch hardening after `0.6.0` download failures — validation token + Dropbox revision pinning + download refusal when file changed + better desktop errors. Prefer next publish as **`0.6.1`** with a unique immutable EXE name.
- **Current shipping desktop build on disk (updated):** `apps/desktop/release/Game-Manager-Setup-0.6.47.exe`. See **Current Installer**.
- **Owner next:** publish when ready via Admin → Releases with a new Dropbox EXE path; do not overwrite a previously published setup EXE.

#### UI — Store Load more count above button (2026-07-17)
- **Symptom:** "Showing X of Y" sat beside the Load more button on one row.
- **Cause:** Store paging used a horizontal `.list-paging` flex row with the button first.
- **Fix:** Put the meta line above Load more via `.list-paging-stack` (`flex-direction: column`). Library Previous/Next paging unchanged.
- **Files:** `apps/desktop/src/App.tsx`, `apps/desktop/src/styles.css`.

#### Feature — Admin Releases tab (publish desktop updates from Dropbox) (2026-07-17)
- **Why:** The updater manifest (`latest.json`) previously had to be written by hand / via the CLI helper and uploaded manually. The owner wanted to publish a new desktop release from the admin panel: enter a version + Dropbox installer, and have the server validate it, compute the SHA-256, and publish the manifest — no hand-edited `latest.json`.
- **What changed (additive only — the desktop update flow is unchanged):**
  - **Admin UI:** New **Releases** nav item + view (`apps/server/src/adminPage.ts`) using the existing admin shell/styles. Shows **Current release** (version, installer filename, Dropbox path, SHA-256, size, published date, and whether the installer still exists in Dropbox), a **Publish a new release** form (version, Dropbox path *or* HTTPS shared link, optional notes), a **validation preview** (proposed vs current version, resolved canonical path, filename, size, calculated SHA-256, is-newer, is-EXE), and **Release history** with Copy-SHA and **Rollback**. Publish stays disabled until validation passes; editing any field after validating re-locks Publish. All values are escaped via `escapeHtml`.
  - **Server API (all `requireAdmin`):** `GET /api/admin/releases` (current + history + existsInDropbox), `POST /api/admin/releases/validate`, `POST /api/admin/releases/publish`, `POST /api/admin/releases/:id/rollback`. Rate-limited (30/min).
  - **Validation (server-side, never trusts the browser):** trims input, requires valid semver newer than the current published version (via existing `version.ts`), accepts a canonical Dropbox path or resolves an HTTPS Dropbox shared link to a canonical path, rejects non-Dropbox URLs, requires a `.exe`, confirms the file exists, reads real filename/size/revision from Dropbox metadata, and **streams the file to compute SHA-256** (never a browser-provided hash) with a configurable size cap. Returns a short-lived **signed validation token**.
  - **Publish safety:** Publish requires the validation token; re-fetches Dropbox metadata and re-hashes; rejects if the installer changed after validate (409). Single-process publish lock; best-effort backup to `<manifest>.bak`; DB active release updates only after successful upload.
  - **Manifest format (backward compatible):** required `{ version, installerPath, sha256 }` + optional `notes`, `installerSize`, `dropboxRev`, `dropboxContentHash`, `dropboxServerModified`. Older launchers ignore optional fields.
  - **Rollback:** recreates the manifest from **trusted stored release data**, but only after confirming the installer still exists (and revision metadata still matches when stored). Never downloads/executes/extracts the installer.
  - **Dropbox helpers (`apps/server/src/dropbox.ts`):** `resolveSharedLinkPath`, `hashFile` (streaming SHA-256 + HTML/size checks), `uploadFileText`. Credentials stay server-side.
  - **DB:** `app_releases` (+ later columns `dropbox_rev`, `dropbox_content_hash`, `dropbox_server_modified`). Only one row is `active`.
  - **Config / env:** `DROPBOX_UPDATE_MANIFEST_PATH` (required for Releases/updater) and `MAX_UPDATE_INSTALLER_SIZE_BYTES` (default **500 MB**). Must exist in real `apps/server/.env`, not only `.env.example`.
- **Required Dropbox permissions:** `files.metadata.read`, `files.content.read`, **`files.content.write`**, and **`sharing.read`** if using shared links.
- **Publish workflow:** build setup EXE → upload to Dropbox with a **unique immutable filename** → Admin → Releases Validate → Publish. Server writes `latest.json`. CLI `npm run write-update-manifest` remains an alternative.
- **Files:** `apps/server/src/{config,dropbox,db,models,app,adminPage,releases}.ts`, `apps/server/.env.example`, `apps/server/test/app.test.ts`, `PROJECT_NOTES.md`.
- **Security:** admin auth; HTTPS Dropbox links only; non-EXE rejected; size cap; server-side hashing; publish lock; rate limits; no raw secrets/errors to UI; desktop SHA-256 still required before Install & Restart.
- **Tests:** release + updater cases; later suite **30/30** after checksum-hardening tests.
- **Gotchas:** Must set `DROPBOX_UPDATE_MANIFEST_PATH` in real `.env` and restart the server. Shared links need `path_lower` in the owner's Dropbox. **Do not overwrite a published setup EXE** — see Important Rules + checksum-mismatch fix entry.

#### Feature — Dropbox-backed desktop updater (2026-07-17)
- **Why:** Owner wanted a way to ship new installers (via Dropbox) and let activated devices update from Settings without a fully silent auto-replace.
- **What changed:**
  - Server reads Dropbox `latest.json` (`DROPBOX_UPDATE_MANIFEST_PATH`) with `version`, `installerPath`, `sha256`, optional `notes`.
  - Authenticated APIs: `GET /api/updates/check`, `POST /api/updates/download` (temp Dropbox link only when newer).
  - Desktop Settings **App update** card: check / download / verify SHA-256 / **Install & Restart** (opt-in; blocked while game downloads/extracts are active).
  - Installer downloads go to `%APPDATA%\Game Manager\Updates\` (separate from game Downloads).
  - Helper: `npm run write-update-manifest` writes `apps/desktop/release/latest.json` after packaging.
- **Publish steps:** Build installer → run write-update-manifest → upload EXE + `latest.json` to Dropbox → set `DROPBOX_UPDATE_MANIFEST_PATH=/Releases/latest.json` → restart server.
- **Files:** shared update types; `apps/server/src/{config,dropbox,app,version}.ts`; `apps/desktop/electron/{main.ts,preload.cts}`; `apps/desktop/src/{App.tsx,api.ts,styles.css,vite-env.d.ts}`; `apps/desktop/scripts/write-update-manifest.mjs`; `.env.example`; tests.
- **Version:** `0.5.0`. Installer: `Game-Manager-Setup-0.5.0.exe`.
- **Tests:** server update/auth/malformed/disabled cases + semver unit tests; desktop typecheck; package + manifest hash verify.

#### Feature — Store Load More + Library page navigation (2026-07-16)
- **Did pagination already exist?** No. Store and Library rendered the full list client-side (`displayedGames` / `libraryGames` with no page/limit). Server `GET /api/games` also returns the full published catalog (no offset/limit).
- **Store approach:** **Load More** for the All games / Search results grid only. Featured hero stays outside paging and is never paginated. Batch size is **`GAMES_PAGE_SIZE` (currently 20)** — was 12 at first ship; raised in `0.6.13`. Changing search resets to the first batch. Scroll position is preserved when appending.
- **Library approach:** **Page-based** Previous / Next + “Page X of Y”. Same **`GAMES_PAGE_SIZE` (20)** installed games per page. Controls hide when only one page. Page count updates when games are added/removed; if the current page becomes empty (e.g. last uninstall on that page), the UI clamps back to the previous available page. “View in Library” jumps to the page that contains the focused game. Library search exists (`GamesSearchField`, `0.6.19+`); paging resets appropriately when filters change.
- **Files:** `apps/desktop/src/App.tsx`, `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.
- **Tests:** desktop typecheck + Windows installer rebuild.

#### Feature — Install progress phases on Library cards (2026-07-16)
- **Symptom:** After download hit 100%, Library cards still showed **Downloading** / **Starting...** while extract ran; progress ring stopped at 100%.
- **Cause:** `isDownloading` treated any active download row (including `extracting`) as still downloading; post-download work had no progress model or IPC.
- **Fix:**
  - Shared install progress model (`installProgress.ts`): phases Preparing → Downloading → Validating → Extracting → Installing → Installed with weighted overall 0–100%.
  - Electron emits `install:extract-progress` during validate/extract/install (yauzl reports real entry %; 7-Zip/tar use indeterminate spinner).
  - Library cards, Downloads rows, download mini, and Store metadata use phase labels and ring fill through all phases.
  - Library panel shifted slightly left with narrower cards (`library-content`, 264px card width).
- **Files:** `apps/desktop/src/App.tsx`, `apps/desktop/src/installProgress.ts`, `apps/desktop/electron/main.ts`, `apps/desktop/electron/preload.cts`, `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.
- **Installer:** rebuild required (`Game-Manager-Setup-0.4.0.exe`).

#### UI — Auto-dismiss launcher banner messages (2026-07-16)
- **Symptom:** Error (and other) banner messages under Store/Library/Settings and on the activation screen stayed on screen until the next action cleared them.
- **Cause:** `message` state had no timeout; it only cleared when another flow called `setMessage("")`.
- **Fix:** When `message` is set, clear it after ~5.5s and reset `status` from `error` → `idle`. New messages reset the timer.
- **Files:** `apps/desktop/src/App.tsx`, `PROJECT_NOTES.md`.
- **Tests:** desktop typecheck + Windows installer rebuild.

#### UI — Remove visible PC/device name from launcher (2026-07-16)
- **Symptom:** Sidebar and Settings showed the Windows computer/device label (for example `DESKTOP-...`), which you no longer want visible in the normal launcher UI.
- **Cause:** Desktop launcher UI rendered `client.device?.label` (and optionally `client.assignedName`) in the sidebar and “Activated device” settings copy.
- **Fix (presentation-only):**
  - Sidebar keeps the green **“Device active”** indicator but removes the displayed device name line (no Windows/computer name shown).
  - Settings keeps the **“Activated device”** header but replaces the description with a generic message: “This device is activated for this private library.”
  - Admin panel remains unchanged and continues to show full device information (device name, device id, activation history, etc.).
  - Backend/server continues storing the device name exactly as before; this is UI-only.
- **Files changed:** `apps/desktop/src/App.tsx`, `apps/desktop/src/styles.css`.
- **Tests performed:** `npm run typecheck -w @game-manager/desktop`, `npm run package:windows -w @game-manager/desktop`.

#### Feature — Refresh activation code uses back to 0 (2026-07-16)
- **Why:** Once a code hit max uses (e.g. 1/1 Exhausted), the same code could not activate another device. Owner needed a way to “refresh” the counter without creating a new code or revoking existing devices.
- **What changed:**
  - `PATCH /api/admin/activation-codes/:id` accepts `{ resetUses: true }` and sets `uses = 0` (keeps `maxUses`, enabled/disabled, assigned name, and linked devices).
  - Admin Codes UI shows **Refresh uses** when `uses > 0`, with confirm: resets to `0/maxUses`; already-activated devices stay active; code can be used again for new activations.
- **Files:** `apps/server/src/app.ts`, `apps/server/src/adminPage.ts`, `apps/server/test/app.test.ts`, `PROJECT_NOTES.md`.
- **Gotcha:** Refresh does **not** revoke devices. To kick someone off, use **Revoke device**. Disable still blocks new activations without changing uses.

#### Release — version `0.4.0` (2026-07-16)
- **Why:** Ship the full install/extract/re-validate/clean-sweep arc after `0.3.0` (large ZIP extract, library Downloads folder, exact exe resolve + zip-prefix strip, retry replace, Re-validate, code hygiene).
- **What changed:** Bumped workspace versions `0.3.0` → `0.4.0` in root, `@game-manager/desktop`, `@game-manager/server`, `@game-manager/shared`. Rebuilt Windows NSIS installer.
- **Installer:** `apps/desktop/release/Game-Manager-Setup-0.4.0.exe`.
- **Session digest (all issues fixed in this arc — detail entries below):**

| # | Issue | Symptom | Cause | Fix |
|---|--------|---------|-------|-----|
| 1 | Zip name in launch path | `Executable not found` looking under `Game.zip\...` | Admin pasted Explorer-inside-zip path; `.zip` is not a real folder after extract | Strip leading `.zip`/`.7z`/`.rar` segments; shared helper `stripArchiveNameFromExecutablePath` |
| 2 | Silksong empty extract | Correct Admin path but empty tree / no exes | PowerShell `Expand-Archive` “succeeded” on ~4.5GB zip with empty folder | Never use Expand-Archive; use 7-Zip → yauzl (ZIP64) → Windows tar; reject empty destination |
| 3 | Huge / ZIP64 games | Need multi-GB to ~200GB unpack | Expand-Archive / one-shot extract unsuitable | Same pipeline + disk-space pre-check from zip uncompressed size |
| 4 | Hollow Knight zip prefix | Extract OK but validate looked for `HollowKnight.zip\...` | Exact resolve did not strip archive prefix; Admin still had zip in path | Strip prefix then exact `extractionRoot + cleanedRelative` only (no fuzzy on fresh install) |
| 5 | Archives in OS Downloads | User expected zip in library folder | Save path was `app.getPath("downloads")` | Save to `<libraryRoot>/Downloads/`; Settings = library for download + install |
| 6 | Retry duplicates | Multiple Complete rows / leftover zips | New download id each Try Again; Complete before extract finished | Stable `id === gameId` + new `attemptId`; row stays Extracting until exe OK; clean archive+staging on fail/retry |
| 7 | Raw errors on cards | Library showed IPC/stack text | Error strings passed through to UI | Show **Installation issue** only; write `%APPDATA%\Game Manager\install-last-extract-debug.json` on failure |
| 8 | Re-validate vs reinstall | Verify flipped to `failed` → forced redownload | No repair status; Verify = soft check was missing | **Re-validate** (`install:verify`); fail → `needs_repair` with Re-validate + Reinstall; fresh fail stays Try Again + Remove |
| 9 | Better Than Dead typo | Exe not found after extract | Admin path `BDT.exe` vs real `BTD.exe` | Owner Admin fix: `Better.Than.Dead.v0.202/Better.Than.Dead.v0.202/BTD.exe` |
| 10 | Code hygiene | Dead helpers / triple-copied path strip / debug on success | Leftovers from extract debugging | Shared stripper; remove dead code; debug JSON only on failure; build tools → devDependencies |

- **Gotchas for future agents:**
  - Fresh install: **exact path only** after zip-prefix strip. Fuzzy `findExecutableRelative` is for verify/rescan only.
  - Admin exe path: relative **inside** the archive — never start with the zip filename.
  - Downloads status `Complete` only after extract + exe validation succeed.
  - `stripArchiveNameFromExecutablePath` lives in `@game-manager/shared` (server + Electron + Admin inline JS).
  - Prefer 7-Zip installed on the PC for huge archives (`SEVEN_ZIP_PATH` override supported).

#### Fix — Launch path must not include the `.zip` name (2026-07-16)
- **Symptom:** Install failed with `Executable not found after extraction: HollowKnightSilksong.zip\...\Hollow Knight Silksong.exe` even though the exe exists inside the archive.
- **Cause:** Explorer shows paths *inside* a zip as `ArchiveName.zip\Folder\Game.exe`. That `.zip` segment is not a real folder after `Expand-Archive`. Admin had pasted the Explorer-style path, so the exact match looked for a non-existent `HollowKnightSilksong.zip` folder under the library install dir.
- **Fix:** Desktop `findExecutableRelative` now strips leading archive-name segments (`.zip`/`.7z`/`.rar`), tries path suffixes, then basename search (deeper). Server + Admin normalize/save strips the zip prefix and warn if it is included. Preferred Admin value: `Hollow Knight Silksong.exe` or `Hollow.Knight.Silksong.v1.0.30000/Hollow.Knight.Silksong.v1.0.30000/Hollow Knight Silksong.exe` — never starting with the zip filename.
- **Also:** Server startup banner now only prints Local URL + Friends should use (no LAN URL).
- **Files:** `apps/desktop/electron/main.ts`, `apps/server/src/app.ts`, `apps/server/src/adminPage.ts`, `apps/server/src/index.ts`, `PROJECT_NOTES.md`.

#### Feature — Server startup shows public/LAN join URLs (2026-07-16)
- **Why:** Startup only printed `PUBLIC_SERVER_URL` (usually `http://localhost:4177`), which is useless for friends joining over the network.
- **What changed:** On listen, the server prints Local URL, LAN URL (from `os.networkInterfaces()`), Public URL (detected via ipify/icanhazip with a short timeout), Admin panel, and a clear `Friends should use:` line. If `.env` sets a non-localhost `PUBLIC_SERVER_URL`, that remains preferred for the join/admin line. Restart the server to see the new banner.
- **Files:** `apps/server/src/index.ts`, `PROJECT_NOTES.md`.

#### Release — version `0.3.0` (2026-07-16)
- **Why:** Pack a new installer after the Store/Library install system, userData persistence, Assigned Name, hideVersion, AppData rename, sidebar width, clean sweep, and security check.
- **What changed:** Bumped workspace versions from `0.2.0` → `0.3.0` in root, `@game-manager/desktop`, `@game-manager/server`, `@game-manager/shared`. Rebuilt Windows NSIS installer.
- **Installer:** `apps/desktop/release/Game-Manager-Setup-0.3.0.exe`.

#### Security check — post clean-sweep (2026-07-16)
- **Why:** Owner asked for a go/no-go that the cleaned tree has no malware and is not trivially breachable.
- **Findings:** No evidence of intentional malware/viruses in `apps/` / `packages/` source. No Critical remote unauthenticated RCE/auth bypass for the private-owner threat model. Secrets (Dropbox, JWT, admin password) stay server-side in `.env` (gitignored). Electron uses `contextIsolation` + no `nodeIntegration`; Play/verify path guards reject `..` / absolute exe paths; SQL is parameterized; activation disable/revoke + rate limits exist.
- **Residual (accepted for private deploy, not blockers):** Desktop IPC still trusts its own renderer (download URL not Dropbox-host-locked; uninstall can target a managed root; extract trusts archive path). Admin CSP off. Device JWT long-lived until revoke. Owner-uploaded zips are trusted content. Do not commit or share `apps/server/.env`.
- **Verdict:** Good to ship for private Game Manager use. Optional later hardening: allowlist Dropbox download hosts; refuse uninstall of library root itself; require extract archives under Downloads.

#### Clean sweep — install code hygiene (2026-07-16, post re-validate)
- **Symptom:** After install/re-validate work, dead helpers, duplicated path-strip logic, and success-path debug I/O made the tree feel unprofessional.
- **Cause:** Extract debugging left `powershellLiteral`, unused `handleDownload`, triple-copied zip-prefix strippers, unused `queued`/`paused` statuses, and unconditional tree walks + success debug JSON writes.
- **Fix:**
  - Moved `stripArchiveNameFromExecutablePath` into `@game-manager/shared` (single source for server, Electron main, and Admin inline JS); added `apps/server/test/paths.test.ts`.
  - Removed dead `powershellLiteral`, unused `handleDownload`, stale `dist-electron/preload.js`, and never-used download statuses `queued`/`paused` (legacy values normalize to `downloading`).
  - Install extract debug JSON writes only on failure/missing-exe; directory tree walks run only when needed.
  - Merged duplicate `resolveGameStatus` / `normalizeGameStatus` on server; moved desktop build tooling to `devDependencies`.
  - Launch error copy aligned to **Re-validate** wording.
- **Verified:** typecheck, server tests, Windows installer rebuild → shipped in **`0.4.0`**.

#### Clean sweep — session digest + hygiene (2026-07-16 evening)
- **Why:** Owner asked to ensure every change from this session is recorded, then professionally tidy the tree so future agents are not misled by stale docs or build junk.
- **Session work already logged above (do not re-invent):** AppData folder → `Game Manager`; sidebar → `220px`; download-speed investigation (no artificial cap); Assigned Name on activation codes; userData install persistence + rescan/recovery; hideVersion admin toggle; owner/Admin removed from launcher install errors; Store/Library install system and polish (see earlier entries).
- **Doc hygiene (this pass):**
  - Important Rules: Play path wording updated to managed Library (+ legacy installs); userData preferred name `Game Manager` noted.
  - Key Files: `installedGames.ts` / main process descriptions match userData JSON + Library extract, not “localStorage-only”.
  - Done: sidebar width noted as `220px`; Store / Library nav called out.
- **Tree hygiene (this pass):**
  - Deleted `apps/desktop/release/_asar-check/` (manual asar dump + nested `node_modules`).
  - Deleted `apps/desktop/release/builder-debug.yml`.
  - Removed unused CSS token `--accent-hover` from `styles.css`.
- **Left intentional (not deleted):** dual-write localStorage mirror for activation/history during migration window; `win-unpacked/` regenerates on package; historical Recent Fixes entries left as-is.
- **Verified:** typecheck + Windows installer rebuild after sweep.
- **Installer:** `apps/desktop/release/Game-Manager-Setup-0.2.0.exe`.

#### UI — AppData folder named "Game Manager" (2026-07-16)
- **Symptom:** Electron userData lived under a scoped package path (`%APPDATA%/@game-manager/desktop`) instead of a friendly product folder.
- **Cause:** `app.getPath("userData")` defaults from package.json `name` (`@game-manager/desktop`), not `productName`.
- **Fix:** Early in `main.ts`, `app.setName("Game Manager")` + `app.setPath("userData", …/Game Manager)`. One-time best-effort copy of `installed-games.json`, `download-history.json`, `client-state.json`, `library-config.json`, and legacy `installed-games/` from the old `@game-manager/desktop` folder when the new folder has no metadata yet. Game Library install folders are unchanged.
- **Files:** `apps/desktop/electron/main.ts`, `PROJECT_NOTES.md`.
- **Installer rebuilt:** `apps/desktop/release/Game-Manager-Setup-0.2.0.exe`.

#### UI — Sidebar width for full nav labels (2026-07-16)
- **Symptom:** Sidebar nav label **Downloads** truncated to `Downloa...`, especially when the active-download badge was visible.
- **Cause:** `--sidebar-width` was `192px`. Icon + gap + badge + 16px semibold label did not leave enough horizontal room inside padded nav buttons, so `.nav-item-label` ellipsis clipped the longest label.
- **Fix:** Increased `--sidebar-width` from `192px` to `220px` only. No font, height, color, or layout redesign. Store / Library / Downloads / Settings and the badge now fit comfortably.
- **Files:** `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.
- **Installer rebuilt:** `apps/desktop/release/Game-Manager-Setup-0.2.0.exe`.

#### Investigation — Download speed ~30 MB/s (2026-07-16)
- **Symptom:** Launcher downloads consistently report around ~30 MB/s. Owner asked whether Game Manager artificially caps speed.
- **Cause / findings:** **No artificial download speed limit in this codebase.** Throughput is whatever Chromium + the network path + Dropbox CDN deliver.
- **Download path (end-to-end):**
  1. Desktop calls `POST /api/games/:id/download` (auth only). Server uses Dropbox `files/get_temporary_link` via Axios and returns a short-lived HTTPS URL. **The game bytes never pass through our Node server.**
  2. Electron main calls `webContents.downloadURL(url)`. Chromium’s native `DownloadItem` (`session` `will-download`) writes directly to `app.getPath("downloads")` via `item.setSavePath(...)`.
  3. Progress IPC reads `getReceivedBytes()` / `getTotalBytes()` and computes `bytesPerSecond = receivedBytes / elapsedSeconds` (average since start). That is **reporting only** — it does not throttle the transfer.
- **Checked and ruled out as app-side caps:**
  - No throttle / bandwidth / maxSpeed / chunk-size / buffer-size settings in desktop download code.
  - No custom Node `http`/`fetch`/`pipeline` stream for the archive (so no small app buffer on the hot path).
  - Axios is used only for Dropbox **API** JSON (temp link / metadata), not for the file body.
  - Express `downloadLimiter` (20 req/min) only limits **how often a temp link can be requested**, not bytes/sec of an active Dropbox CDN download.
  - `app.disableHardwareAcceleration()` affects GPU rendering, not network downloads.
  - Cancel/partial-file cleanup and progress UI do not insert sleeps into the download stream.
- **What actually limits ~30 MB/s (most likely, in order):**
  1. **Dropbox CDN / temporary-link delivery** for the account and region (common sustained ceilings well below gigabit; also separate daily shared-link bandwidth quotas that can disable links with “too much traffic”, which is a different failure mode than a soft ~30 MB/s cap).
  2. **User network path** (Wi‑Fi, ISP, VPN, DNS, peering to Dropbox edges).
  3. Less often: local disk write speed (usually not the bottleneck at 30 MB/s on modern SSDs).
- **Changes made:** None to the download engine (no safe uncapping available — there was nothing capped). Investigation documented only.
- **Safe optimizations (recommended, not implemented unless requested):**
  1. **A/B test:** Copy the same Dropbox temporary link into Chrome/Edge and download there. If Chrome also tops out near ~30 MB/s, the limit is Dropbox/network, not Game Manager.
  2. Prefer wired Ethernet / disable VPN for the comparison.
  3. Optional UX-only: report a short sliding-window speed instead of average-from-start (clearer live MB/s; does **not** raise throughput).
  4. **Avoid** multi-connection / HTTP range “download accelerators” against Dropbox temp links unless carefully designed — higher integrity risk, harder cancel/resume, and Dropbox may rate-limit or break ranges.
  5. **Avoid** proxying the file through our Express server — that would almost certainly be slower and more fragile than direct CDN → Chromium.
- **Performance improvements:** None expected from code changes; launcher already downloads uncapped via Chromium.
- **Testing performed:** Static review of `apps/desktop/electron/main.ts` (`setupDownloadTracking`, `download:start`), `apps/server/src/dropbox.ts`, `apps/server/src/app.ts` download route, preload/IPC bridge, and desktop download UI. No artificial rate limiter found on the byte path.
- **Files reviewed:** `apps/desktop/electron/main.ts`, `apps/desktop/electron/preload.cts`, `apps/desktop/src/App.tsx`, `apps/desktop/src/api.ts`, `apps/server/src/dropbox.ts`, `apps/server/src/app.ts`, `PROJECT_NOTES.md`.

#### Feature — Activation code Assigned Name (2026-07-16)
- **Why:** With many activation codes, PC hostnames alone make it hard to tell who a code belongs to. Owners need an optional friendly label (Kai, Family PC, Discord name) that is not a login username.
- **What changed:**
  - **Shared:** `ActivationCode.assignedName`, `ActivationResponse.assignedName`.
  - **DB:** `activation_codes.assigned_name TEXT NOT NULL DEFAULT ''` + migration.
  - **API:** Create accepts optional `assignedName`; PATCH can update `assignedName` without clearing it on disable/re-enable; `/api/activate` returns `assignedName` from the code.
  - **Admin:** Optional **Assigned Name** on generate; each code card shows Assigned Name (editable + Save), code, status, uses, registered device; search filters by assigned name, code, or PC name.
  - **Desktop:** Sidebar under green **Device active** shows assigned name (if set) then PC hostname; Settings activated-device card mirrors that. Persisted in userData `client-state.json` (+ localStorage mirror).
- **Files:** `packages/shared/src/index.ts`, `apps/server/src/db.ts`, `apps/server/src/models.ts`, `apps/server/src/app.ts`, `apps/server/src/adminPage.ts`, `apps/server/test/app.test.ts`, `apps/desktop/src/api.ts`, `apps/desktop/src/App.tsx`, `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.
- **Verified:** Shared build + server/desktop typecheck; server vitest 8/8; Windows installer rebuilt: `apps/desktop/release/Game-Manager-Setup-0.2.0.exe`.
- **Limitation:** Devices activated before a label was set only pick up `assignedName` on a fresh activation (label is returned at activate time).

#### Feature/Fix — Persistent install metadata in userData + automatic recovery (2026-07-16)
- **Symptom:** After updating the launcher, game files were still under Game Manager Library, but Library showed empty — users appeared to need a full reinstall.
- **Cause:** Installed-game records (and related launcher state) lived primarily in Chromium `localStorage` in the renderer. That partition can be lost or reset across reinstalls/updates even though `app.getPath("userData")` and the on-disk game folders survive. There was no recovery path that rebuilt metadata from existing Library folders + catalog executables.
- **Fix / What changed:**
  1. **userData persistence (update-safe):** Electron main now stores launcher metadata as JSON under `app.getPath("userData")`:
     - `installed-games.json` — installed-game records
     - `download-history.json` — terminal download history
     - `client-state.json` — server URL + activation token/device
     - `library-config.json` — already existed for library root
  2. **IPC:** `persist:get/set-installed-games`, `persist:get/set-download-history`, `persist:get/set-client-state`, plus `install:rescan`.
  3. **Migration:** On first launch, if userData files are empty, migrate from legacy `localStorage` keys (`installedGames`, `downloadHistory`, `serverUrl`/`deviceToken`/`device`) then clear the legacy installed-games key.
  4. **Startup validation + auto recovery:** After the Store catalog loads, `install:rescan` validates existing installed records (drops metadata only when folder/exe missing — never deletes game folders) and recovers missing records by checking expected folders under the configured Library (+ legacy `userData/installed-games/<gameId>`) and the owner-configured executable only (no whole-PC scan, no random .exe guessing, no duplicates).
  5. **Settings → Game Library → Rescan Installed Games:** Manual rescan with toast `Recovered N installed games.` or `No missing installations were found.`
  6. **Installer safety:** NSIS `deleteAppDataOnUninstall: false` so uninstall/update does not wipe userData by default.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/electron/preload.cts`, `apps/desktop/src/vite-env.d.ts`, `apps/desktop/src/installedGames.ts`, `apps/desktop/src/api.ts`, `apps/desktop/src/App.tsx`, `apps/desktop/package.json`, `PROJECT_NOTES.md`.
- **Verified:** Desktop typecheck passes; Windows installer rebuilt: `apps/desktop/release/Game-Manager-Setup-0.2.0.exe`.
- **Remaining limitations:** Recovery matches expected folder names (`sanitize(title)` under Library, or legacy `gameId` under userData). Renamed/moved folders outside those paths are not auto-discovered. Catalog must load (activation + server) before recovery can match executable paths.

#### Feature — "This game has no version" admin toggle (2026-07-16)
- **Why:** Some games have no meaningful version number, so showing "No version" everywhere looked broken. The owner wanted a way to mark a game as version-less and have all version text disappear.
- **What changed:**
  - **Shared type** (`packages/shared/src/index.ts`): added `hideVersion: boolean` to `Game`.
  - **DB** (`apps/server/src/db.ts`): new `hide_version INTEGER NOT NULL DEFAULT 0` column in `games` schema + idempotent migration (`ALTER TABLE games ADD COLUMN hide_version ...`).
  - **Models** (`apps/server/src/models.ts`): `GameRow.hide_version` mapped to `hideVersion: Boolean(row.hide_version)`.
  - **Server** (`apps/server/src/app.ts`): `gameInputSchema` gains `hideVersion: z.boolean().default(false)`; POST/PUT INSERT/UPDATE persist `hide_version`.
  - **Admin** (`apps/server/src/adminPage.ts`): new checkbox **"This game has no version"** (`#hideVersion`). When ticked, the Version input is disabled, cleared, and dimmed (`syncVersionField()` + `.field-disabled` style); wired into `gamePayload`, `snapshotForm`, `openDrawer`, and the save body (version forced to `""` when ticked). Admin game list/table show "No version required" / "—" instead of a version.
  - **Desktop** (`apps/desktop/src/App.tsx`): featured hero, store card meta line, details drawer, and Library card meta all omit version text when `hideVersion` is set. `InstalledGame` (`apps/desktop/src/installedGames.ts`) stores `hideVersion` so the Library keeps hiding version after restart; every install-record upsert now carries `hideVersion` from the catalog game.
- **Verified:** `tsc` build (shared) + typecheck (server, desktop) pass; server vitest suite 8/8 pass.
- **Files:** `packages/shared/src/index.ts`, `apps/server/src/db.ts`, `apps/server/src/models.ts`, `apps/server/src/app.ts`, `apps/server/src/adminPage.ts`, `apps/desktop/src/App.tsx`, `apps/desktop/src/installedGames.ts`, `PROJECT_NOTES.md`.

#### Launcher errors no longer mention owner or Admin (2026-07-16)
- **Symptom:** Install errors told users to “Ask the owner” or change something in “Admin.”
- **Cause:** Internal configuration guidance was exposed in desktop-facing error strings.
- **Fix:** Reworded missing/incorrect launch-executable errors as neutral user-facing explanations. Launcher errors no longer mention an owner or Admin. Files: `apps/desktop/src/App.tsx`, `apps/desktop/electron/main.ts`.

#### Empty Library — remove Browse Store button (2026-07-16)
- **Symptom:** Empty Library showed a redundant Browse Store button under the explanatory text.
- **Cause:** Empty state included a CTA that duplicated the existing Store sidebar item.
- **Fix:** Removed the Browse Store button from the Library empty state. Tightened `.library-empty` spacing (`gap: 8px`, reduced padding) so the layout stays compact with no leftover gap. Sidebar Store navigation unchanged; install/navigation logic unchanged.

#### Revert — Store & Library card polish undone (2026-07-16)
- **Symptom:** User asked to revert the latest card polish (menu top-right, dropdown layering, seam/jitter CSS, LibraryGameCard extraction).
- **Cause:** Those changes were not wanted.
- **Fix:** Restored pre-polish card CSS/structure: three-dot menu top-left inside artwork, previous overlay bleed, previous hover styles; removed `.menu-open` / LibraryGameCard / polish notes entry. Rebuilt installer.

#### Library ⋯ menu — top-right + dropdown above title + hover after close (2026-07-16)
- **Symptom:** (1) ⋯ was top-left; (2) open dropdown sat under the title/info panel; (3) after closing the menu, card hover lift stopped until leaving and re-entering Library. Panel look must stay the same.
- **Cause:** Menu lived inside clipped artwork under `.game-card-info` stacking; trigger kept `:focus-within` stuck after close so hover felt broken.
- **Fix:** Menu moved to top-right (12px). Menu is a sibling above the info block (`z-index: 5`); `.menu-open` sets `overflow: visible` so the dropdown is not clipped. On close, blur the trigger so hover works again. No panel redesign.
- **Installer rebuilt:** `apps/desktop/release/Game-Manager-Setup-0.2.0.exe`.

#### Store installed card — View details + View in Library (2026-07-16)
- **Symptom:** Installed Store hover showed View Details + **Installed** + View in Library — the Installed button was redundant clutter.
- **Cause:** Installed overlay still rendered the disabled/primary “Installed” state button alongside View in Library.
- **Fix:** Installed Store cards (and featured) keep **View details** + **View in Library** only. Removed the Installed overlay button. Metadata may still say “Installed” under the artwork. `openInLibrary(gameId)` switches to Library, scrolls to `#library-game-<id>`, briefly highlights (`.library-focus`). Play / Open Folder / Verify / Uninstall stay Library-only.
- **Installer rebuilt:** `apps/desktop/release/Game-Manager-Setup-0.2.0.exe` (reinstall to pick up Store hover + Library focus). Files: `App.tsx`, `styles.css`, `PROJECT_NOTES.md`.

### Correction — Store stays a storefront; management UI belongs in Library only (2026-07-16)

- **Symptom:** Previous polish put Library-style controls on Store cards (three-dot menu, Play overlay, Open Folder / Verify / Uninstall, circular download progress on artwork), blurring Store vs Library responsibilities.
- **Cause:** Scope of the installed-card redesign was applied to Store instead of Library only.
- **Fix:**
  1. **Store restored to storefront.** `StoreGameCard` again uses the clean hover overlay only: View details, install-state primary (Install / Downloading / Installing / Installed / Try Again), plus View in Library when installed. No three-dot menu, no centered Play, no Open Folder / Verify / Uninstall, no circular progress on Store artwork.
  2. **Circular progress stays on Library (+ Downloads page).** Temporary install states (downloading / extracting / failed) remain Library cards with the ring/spinner.
  3. **Library owns management.** Installed Library cards now use centered **Play** + top-left `CardActionMenu` (Open Folder, Verify Files, Uninstall). Styles moved from `.store-card*` to `.library-card*`.
  4. **Separation:** Store = browse/install; Library = manage/launch; Downloads = progress/history. Cancelled-install cleanup (Store returns to Install) is unchanged.
- **Files:** `apps/desktop/src/App.tsx`, `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

### Feature/Fix — Store & Library polish: installed card UI + cancel behaviour (2026-07-16 late)

Usability polish only — no launcher redesign. Files: `apps/desktop/src/App.tsx`, `apps/desktop/src/styles.css`.

1. **Empty Library cleanup** — Confirmed text-only empty state (no Browse Store). Spacing remains compact.

2. **Installed Store card redesign** *(superseded by correction above — management UI moved to Library only)*
   - Originally applied three-dot + Play to Store; corrected so those controls live on Library cards only.

3. **Three-dot menu (`CardActionMenu`)** — Used on **Library** installed cards: Open Folder, Verify Files, Uninstall. Closes on outside click, Escape, and after action.

4. **Store card states & labels**
   - Not installed → **Install**
   - Downloading → **Downloading** (simple disabled primary; progress lives on Library/Downloads)
   - Installing → **Installing**
   - Installed → hover **View details** + **View in Library** only (no Installed button; meta may still say Installed)
   - Genuine failure → **Try Again** + metadata **Installation issue**
   - Cancelled → record removed; Store returns to **Install**

5. **Cancelled installs are not failures**
   - On `cancelled`, `removeInstalledGame()` drops the temporary install record. Only genuine `failed` sets failed status.

6. **Store metadata** — Centered title/badges/meta; storefront status text only (no last-played management chrome).

**Testing:** Rebuild Windows installer after pull.

### Feature/Fix — Store/Library polish & install system phase 2 (2026-07-16 evening)

Managed library folder, live Library cards, and header/title polish. Files touched: `apps/desktop/electron/main.ts`, `apps/desktop/electron/preload.cts`, `apps/desktop/src/vite-env.d.ts`, `apps/desktop/src/App.tsx`, `apps/desktop/src/styles.css`.

1. **Duplicate Store title removed.**
   - **Symptom:** Store header stacked `PRIVATE GAME STORE` (eyebrow) over an identical `Private Game Store` (h1).
   - **Cause:** Both the eyebrow and the `<h1>` used the same words.
   - **Fix:** Eyebrow `Private Game Store`, h1 `Your Store` (App.tsx Store header). Matches the eyebrow/h1 pattern used by other pages.

2. **Page header alignment.**
   - **Symptom:** Store page title sat lower on the page than Library/Downloads/Settings titles.
   - **Cause:** `.library-header { align-items: center }`. Store's header carries a tall search box; the other pages carry short controls (button/connection/none). Centering pushed the Store title down to the vertical middle of the tall row.
   - **Fix:** `.library-header { align-items: flex-start; min-height: 46px }` + small `padding-top` on the title block, so the title starts at the same Y on every page regardless of the right-side control's height.

3. **Managed library folder (never install into a drive root).**
   - **Why:** Games were extracted into `userData/installed-games/<gameId>` (hidden AppData), and there was no way to pick a drive. Requirement: behave like Steam/Epic — pick a drive/folder, we manage a `Game Manager Library` subfolder.
   - **What changed (main.ts):** New `library-config.json` in userData persists `libraryRoot` (default `Documents/Game Manager Library`). `ensureLibraryRoot()` auto-creates it. `toManagedLibraryRoot()` nests a `Game Manager Library` folder inside whatever the user picks (so choosing `D:\` → `D:\Game Manager Library`), unless the chosen folder is already named that. `install:extract` now extracts into `<libraryRoot>/<sanitized game title>` (folder per game, like `D:\Game Manager Library\Sonic Forces\`). `sanitizeFolderName()` strips illegal filename chars.
   - **Security:** `assertUnderManagedRoot()` validates every launch/open/uninstall/verify path is inside the current library root **or** the legacy `installed-games` root (so pre-existing installs still work). Path-traversal + `.exe`-only checks retained.
   - **New IPC:** `library:get-location`, `library:choose-location` (native folder picker via `dialog.showOpenDialog`), `library:open-location`. Exposed through preload + `vite-env.d.ts`.

4. **Installed games not appearing in Library.**
   - **Symptom:** After a game finished downloading + extracting, it never showed up in Library.
   - **Cause (primary):** `install:extract` required the owner-configured `executableRelativePath` to match the extracted layout exactly. Most game zips wrap contents in a top-level folder (e.g. `Sonic Forces/Game.exe`), so an owner who set `Game.exe` produced an "Executable not found after extract" error → install went to `failed`, and Library only rendered `status === "installed"`, so nothing appeared.
   - **Cause (secondary):** Library only showed `installed` records — downloading/extracting/failed states were invisible, so the user saw "nothing" even while work was happening or after a failure.
   - **Fix:** (a) `findExecutableRelative()` in main.ts tries the exact relative path first, then recursively searches (depth 6) for the executable by file name and returns the real relative path, which is persisted back to the install record. (b) Library now renders every locally-tracked game (installed, downloading, extracting, failed, uninstalling), sorted installed-first. So the game appears immediately on install and any failure is visible with Retry/Remove.

5. **Downloading games appear in Library with circular progress.**
   - **What changed:** `libraryGames` includes in-progress records. New `CircularProgress` component (SVG ring, `stroke-dashoffset` fill) shows live download %; percent/speed pulled from the matching active download via new `activeDownloadByGameId` map. Extracting shows a spinner + "Installing...". After extract completes the same card flips to Play (no duplicate card — records are keyed by `gameId` via `upsertInstalledGame`).

6. **Library card states.**
   - **Downloading:** circular progress ring + "Downloading" + speed.
   - **Extracting/Uninstalling:** spinner + "Installing..."/"Removing...".
   - **Installed:** hover overlay with Play / Open Folder / Details / Verify Files / Uninstall.
   - **Failed:** red `!` badge + inline Retry (`handleRetryInstall` re-runs install from catalog) and Remove (`handleRemovePartial` deletes any partial folder + local record). New CSS: `.card-status`, `.card-progress-ring`, `.card-spinner`, `.card-status-*`, `.library-card.failed`.

7. **Install location in Settings.**
   - **What changed:** New "Game Library" settings card shows the read-only install location, with **Change Folder** (native picker → auto-nests `Game Manager Library`) and **Open Folder**. Loaded on mount via `library:get-location`.

8. **Store/Library separation (unchanged intent, reaffirmed):** Store always lists remote published games; Library lists only locally-tracked games. Uninstall removes the folder + local record so the game leaves Library; it stays in the Store.

**Gotchas for future agents**
- Existing published games still need a `executableRelativePath` in Admin, but it no longer has to match the zip's wrapper folder exactly — the installer searches by file name. It must still be a real `.exe` name that exists somewhere in the archive.
- Changing the install location only affects **new** installs; already-installed games keep their folders (validation trusts both the current library root and the legacy `installed-games` root).
- Only `.zip` archives install (PowerShell `Expand-Archive`).
- Rebuild the Windows installer after these desktop changes (main/preload/renderer all changed).

#### Admin login click did nothing (2026-07-16)
- **Symptom:** Clicking Sign in on `/admin` did nothing (no error, page looked unchanged). User had also appended `@123` to their password.
- **Cause:** Not the `@` in the password. Client validation in `adminPage.ts` used `exe.startsWith("\\")` inside the HTML template literal; TypeScript collapsed `\\` → `\`, so the served script became `startsWith("\")` and failed to parse. The login submit handler never registered; the form did a native GET reload that looked like a no-op.
- **Fix:** Quadruple backslashes in the template (`"\\\\"` / `[\\\\/]`) so the browser receives valid JS. Hard refresh `/admin` after server reload. `@` in `ADMIN_PASSWORD` is fine; update `apps/server/.env` and restart the server if you change the password.

#### Admin login hardening (2026-07-16 afternoon)
- **Symptom:** User reported inability to log into `/admin`.
- **Cause (checked):** Server was healthy; `POST /api/admin/login` with the configured `ADMIN_PASSWORD` from `apps/server/.env` returned 200 + token; games API also OK. So this was not a broken Store/Library schema change. Likely wrong password typed, `.env` whitespace/quotes mismatch, stale browser session, or unclear UI error.
- **Fix:** Trim + strip surrounding quotes on `ADMIN_PASSWORD`/`JWT_SECRET` at config load; trim password on login compare; clearer login errors (empty password, network down, rate limit); failed login clears stale `adminToken`. Hard refresh `/admin` after server reload.
- **Gotcha:** Password is whatever is in `apps/server/.env` as `ADMIN_PASSWORD` (not the desktop activation code). URL must be `http://localhost:4177/admin` while `npm run dev:server` is running.

### Feature — Store / Library install-and-play (2026-07-16)

**Why:** Launcher only saved zip archives to Downloads. Needed a real install → Library → Play workflow.

**What changed**

1. **Nav rename:** Former catalog view `"library"` is now `"store"` (Private Game Store). New `"library"` shows only locally installed games. Sidebar: Store / Library / Downloads / Settings.
2. **Owner field `executableRelativePath`:** Shared `Game`/`PublicGame`, DB column `executable_relative_path` (migrated), admin drawer input “Launch executable (inside zip)”, required to publish. Must be relative (no `..` / absolute). Example: `Game.exe` or `Folder/Game.exe`.
3. **Install flow:** Store **Install** downloads via existing Dropbox temp-link + Electron download manager, then on `completed` calls `install:extract` (PowerShell `Expand-Archive` for `.zip` only) into `app.getPath('userData')/installed-games/<gameId>`, verifies exe exists, deletes archive best-effort, persists `installedGames` in `localStorage`.
4. **Library actions:** Play (`install:launch` / `shell.openPath`), Open Folder, Verify Files, Uninstall (deletes managed folder + local record). Empty state is text-only (use sidebar Store; Browse Store button removed).
5. **Security:** Launch/uninstall/open/verify reject paths outside managed installs root; relative exe cannot escape install dir; Windows requires `.exe`.
6. **IPC:** `install:extract`, `install:launch`, `install:open-folder`, `install:uninstall`, `install:verify` (preload + `vite-env.d.ts`).
7. **Desktop helper:** `apps/desktop/src/installedGames.ts` (`localStorage` key `installedGames`).
8. **Gotchas:** Existing published games need an executable path set in Admin before Install works. Only `.zip` archives install. Rebuild Windows installer after desktop changes. Restart server after admin/schema changes. In-progress download/extract rows become `failed` after app restart (cannot resume mid-extract).
9. **Installer rebuilt:** `apps/desktop/release/Game-Manager-Setup-0.2.0.exe` (includes Store/Library install-and-play). Reinstall to pick up the desktop changes.

**Symptom / Cause / Fix (related)**

- **Symptom:** After download, game was not playable from the app.
- **Cause:** No extract/install inventory; no configured launch exe; catalog was labeled “Library”.
- **Fix:** Store vs Library split + extract-after-download + owner `executableRelativePath` + local install records + Play IPC.

### Fix catalog — 2026-07-16 release arc (`0.1.0` → `0.2.0`)

Each numbered item is one discrete fix. Read Cause before reintroducing old patterns.

#### 1. Save Draft rejected incomplete games
- **Symptom:** Admin Save Draft showed Zod error `String must contain at least 1 character(s)` (or invalid URL) when title, description, thumbnail, or Dropbox path were empty.
- **Cause:** `gameInputSchema` in `apps/server/src/app.ts` always required `title`/`description`/`dropboxPath` with `.min(1)` and `thumbnailUrl` with `.url()`, even for `status: "draft"`. Drawer inputs also had HTML `required`.
- **Fix:** Relaxed schema strings; `superRefine` requires full fields only for `published`/`disabled`. Empty draft title → `Untitled draft`. Removed HTML `required`; added client `validateGameForPublish` for Publish/Disable. Test: `allows incomplete drafts and rejects incomplete publishes`. Restart `npm run dev:server` after change.

#### 2. Server `tsc` failed after draft schema change
- **Symptom:** `npm run build -w @game-manager/server` → `TS2322: string | undefined` not assignable to `SqlValue` on game INSERT/UPDATE.
- **Cause:** Zod `.default("")` inferred optional strings; sql.js `SqlValue` rejects `undefined`.
- **Fix:** Coerce `title`/`description`/`thumbnailUrl`/`dropboxPath`/`version`/`sizeLabel` with `?? ""` before `database.run` in POST/PUT game handlers.

#### 3. Game card info text left-aligned (wanted horizontal center)
- **Symptom:** Title, edition badge(s), and `version • size` left-aligned under artwork with empty space on the right.
- **Cause (design):** Earlier polish only vertically centered the info block and kept `text-align: left` on `.game-card-info` / `.card-title-button`.
- **Cause (still wrong after CSS edit):** Source `styles.css` was centered, but packaged `dist`/installer still shipped left-aligned CSS until rebuild.
- **Fix:** `.game-card-info`: `align-items: center`, `text-align: center`. Title button + meta span: `width: 100%`, `text-align: center`. Badge row: `width: 100%`, `justify-content: center`. Did not change card width, artwork, hover buttons, download/details, or badge logic. Rebuilt `Game-Manager-Setup-0.2.0.exe`.

#### 4. Admin draft edit felt broken
- **Symptom:** Saving drafts felt flaky; no clear publish path; drawer always closed so the same record was hard to confirm.
- **Cause:** Not a broken PUT. Primary Save kept current status (new games defaulted to `draft`); no Publish intent; success always closed the drawer.
- **Fix:** Intent actions Save Draft / Publish / Save Changes / Disable; POST vs PUT by `#game-id`; keep returned id; refresh list; reopen drawer with clean dirty baseline; published cannot demote via Save Draft.

#### 5. Clear history wiped active downloads
- **Symptom:** Clear history removed in-progress downloads from the list/tracking.
- **Cause:** Clear operated on the whole list, not terminal-only rows.
- **Fix:** Clear only `completed`/`failed`/`cancelled`. Active rows stay. Persist terminal-only to `localStorage` `downloadHistory` (cap 30).

#### Feature — Re-validate installed games without forced reinstall (2026-07-16)
- **Symptom:** Checking an already-installed game forced a full redownload path (status became `failed` → only Try Again).
- **Cause:** Verify flipped installs to `failed`, which shares UI with fresh install failures; no “repair” state that keeps the folder.
- **Fix:** Installed Library cards: **⋯ → Re-validate** (`install:verify` only — no re-download). If validation fails → status `needs_repair` (folder kept) with **Re-validate** + **Reinstall**. Fresh install failures stay **Installation issue** with **Try Again** + **Remove** only.
- **Files:** `apps/desktop/src/App.tsx`, `apps/desktop/src/installedGames.ts`, `apps/desktop/electron/main.ts`, preload/`vite-env`, `styles.css`, `PROJECT_NOTES.md`.

#### Fix — Hollow Knight failed after zip prefix left in Admin path (2026-07-16)
- **Symptom:** Original Hollow Knight (previously installable) showed Installation issue after reinstall. Debug showed extraction **succeeded** with real files including `Hollow.Knight.v1.5.12620/Hollow.Knight.v1.5.12620/hollow_knight.exe`, but validation looked for `HollowKnight.zip/Hollow.Knight.v1.5.12620/.../hollow_knight.exe`.
- **Cause:** Exact-path resolution stopped stripping Explorer-style `ArchiveName.zip\` prefixes. Admin still had `HollowKnight.zip\...` stored. Extract was fine; path join added a non-existent `HollowKnight.zip` folder under the extraction root.
- **Fix:** Install resolve = strip leading `.zip`/`.7z`/`.rar` segment(s) only, then exact `extractionRoot + cleanedRelative` (still no fuzzy basename search). Server maps/strips archive prefixes when reading games. One-time DB cleanup script for existing rows.
- **Correct Hollow Knight relative path:** `Hollow.Knight.v1.5.12620/Hollow.Knight.v1.5.12620/hollow_knight.exe`
- **Files:** `apps/desktop/electron/main.ts`, `apps/server/src/models.ts`, `apps/server/src/app.ts`, `PROJECT_NOTES.md`.

#### Fix — Large / ZIP64 extract for multi-GB and ~200GB games (2026-07-16)
- **Symptom / ask:** Owner needs installs to unpack very large game zips (Silksong ~4.5GB and future ~200GB titles), not only small archives.
- **Cause:** PowerShell `Expand-Archive` is unsuitable for huge/ZIP64 game zips (can finish with an empty folder). Relying only on `tar` / .NET one-shot extract is also fragile for 100GB+ archives.
- **Fix:** Extract pipeline is now: **7-Zip if installed** → **streaming yauzl (ZIP64)** → **Windows tar**. Pre-checks free disk space using zip uncompressed size (central directory). Rejects empty destinations. Still never uses `Expand-Archive`. Optional: install 7-Zip for the fastest path on huge archives (`SEVEN_ZIP_PATH` override supported).
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/package.json` (yauzl), `PROJECT_NOTES.md`.

#### Fix — Empty extract tree after Expand-Archive (2026-07-16)
- **Symptom:** `install-last-extract-debug.json` showed correct extraction root and configured path (`…\Hollow Knight Silksong\Hollow.Knight.Silksong.v1.0.30000\Hollow.Knight.Silksong.v1.0.30000\Hollow Knight Silksong.exe`) but `extractedRelativeTree: []` and `executablesRelativeToExtractionRoot: []`.
- **Cause:** Not a wrong Admin path and not spaces in the exe name. PowerShell `Expand-Archive` returned success for the ~4.5 GB Silksong zip while leaving the staging folder empty, so exact path resolution correctly reported “executable not found.”
- **Fix:** Stop using `Expand-Archive`. Extract with Windows `tar.exe` first, then .NET `ZipFile::ExtractToDirectory` fallback. Reject empty/incomplete archives and throw if the destination stays empty after extract.
- **Files:** `apps/desktop/electron/main.ts`, `PROJECT_NOTES.md`.

#### Fix — Archives download into Settings library location (2026-07-16)
- **Symptom:** User set Game Library to `E:\MY GAMES I USE\Game Manager Library` and expected the zip to appear there while downloading; it still landed in OS `Downloads` (`C:\Users\MainK\Downloads\…`), so it looked like nothing was downloading in the chosen folder.
- **Cause:** `getUniqueDownloadPath` used `app.getPath("downloads")` (Chromium OS Downloads). Settings only controlled the **extract/install** root, not the archive save path — documented historically but mismatched the user’s “download location” expectation.
- **Fix:** Save archives to `<libraryRoot>/Downloads/` (created under the Settings Game Library path). `download:remove-file` may delete under that folder (and still under legacy OS Downloads for old partials). Settings copy clarifies downloads + installs use this location.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/src/App.tsx`, `PROJECT_NOTES.md`.

#### Fix — Silksong executable resolution after extract (2026-07-16)
- **Symptom:** Silksong download completed, extract started, then failed with `Executable not found after extraction` even though Admin launch path is `Hollow.Knight.Silksong.v1.0.30000/Hollow.Knight.Silksong.v1.0.30000/Hollow Knight Silksong.exe` and matches the zip layout shown in Explorer.
- **Live inspection (2026-07-16 ~18:43):**
  - **Extraction root:** `E:\MY GAMES I USE\Game Manager Library\Hollow Knight Silksong`
  - **installFolderName:** `Hollow Knight Silksong` (from game title; colon stripped). This is the library subfolder only — **not** prepended twice to the configured relative path.
  - **Archive destination:** `C:\Users\MainK\Downloads\HollowKnightSilksong.zip` (OS Downloads; not named by game id).
  - **Observed lifecycle:** status `extracting` with 1 library subfolder present → archive deleted + staging folder removed → status `failed`.
  - **Configured relative path (unchanged):** `Hollow.Knight.Silksong.v1.0.30000/Hollow.Knight.Silksong.v1.0.30000/Hollow Knight Silksong.exe`
  - **Expected resolved absolute path:** `E:\MY GAMES I USE\Game Manager Library\Hollow Knight Silksong\Hollow.Knight.Silksong.v1.0.30000\Hollow.Knight.Silksong.v1.0.30000\Hollow Knight Silksong.exe`
  - **Actual extracted tree at failure:** not captured by the packaged 0.3.0 build (staging cleaned immediately). Even the old suffix/basename search found no exe → extracted tree likely did not contain that file at the expected relative location (different inner layout, incomplete extract, or exe removed during extract).
- **Cause:** Install validation used fuzzy suffix/basename matching and cleaned staging before diagnostics. Downloads row could show **Complete** before extract/validation finished. Library cards showed raw IPC errors.
- **Fix:** Fresh installs now resolve **exactly once** as `extractionRoot + configuredRelativePath` (no zip name, Downloads path, or second install-folder segment). On failure, write `%APPDATA%\Game Manager\install-last-extract-debug.json` with extraction root, relative tree, all `.exe` paths, and resolved path **before** cleanup. Downloads row stays `Extracting` until validation succeeds; **Complete** only after install succeeds. Library cards show **Installation issue** only. Retry still replaces the same logical row and deletes failed archive + staging first.
- **Files:** `apps/desktop/electron/main.ts`, `apps/desktop/src/App.tsx`, `apps/desktop/src/styles.css`, `PROJECT_NOTES.md`.

#### Fix — Retry must replace the failed install attempt (2026-07-16)
- **Symptom:** After extract/exe validation failed, Try Again downloaded again and Downloads showed duplicate completed rows; multiple copies of the same archive could remain in Downloads.
- **Cause:** Store/Library Try Again called `startGameDownload` without reuse, allocating `${gameId}-${Date.now()}`. Extract failure left the history row as `completed`, so each retry added another terminal row. Archives used unique `(1)`, `(2)` names when the prior zip still existed.
- **Fix:** One stable logical download id per game (`id === gameId`) plus a new `attemptId` each retry. Every Install/Try Again/Retry path replaces all history rows for that `gameId`. Extract failure marks the same row `failed` (not a leftover Complete). Failed extract cleans library folder + archive; retry deletes prior archives for that game only via `download:remove-file`. History load collapses duplicates by `gameId`.
- **Files:** `apps/desktop/src/App.tsx`, `apps/desktop/electron/main.ts`, `apps/desktop/electron/preload.cts`, `apps/desktop/src/vite-env.d.ts`, `PROJECT_NOTES.md`.

#### 6. Retry created duplicate download rows
- **Symptom:** Retry left a cancelled/failed row and started a new one.
- **Cause:** Retry allocated a new `downloadId`/row (and Store/Library Try Again still did after Downloads Retry was fixed).
- **Fix:** Originally Downloads Retry reused the row. Superseded by the 2026-07-16 stable-per-game replace fix above.

#### 7. Cancel left partial files / start races
- **Symptom:** Cancelled/failed downloads left incomplete files; cancel-before-start could still write.
- **Cause:** Chromium file locks; cancel before `will-download` not tracked; no retry delete.
- **Fix:** Cancel clears pending+active, waits for lock, deletes partial with retries; failed/cancelled also clean. Main `cancelledDownloadIds` covers cancel-before-`will-download`.

#### 8. Desktop top toast competed with Downloads list
- **Symptom:** Floating top toasts duplicated feedback already shown in Downloads rows.
- **Cause:** Separate `app-toast` / `showToast` system ran in parallel with the download list UI.
- **Fix:** Removed desktop `app-toast` / `showToast`. Feedback = Downloads list + occasional library `message`. Admin keeps bottom-right toasts. Do not reintroduce desktop top toasts without asking.

#### 9. Details drawer closed instantly
- **Symptom:** X/backdrop/Escape unmounted instantly; close felt abrupt.
- **Cause:** Close path unmounted immediately instead of reversing open animation.
- **Fix:** Mounted vs visible; `240ms ease-out` fade+slide; shared `requestClose()`; unmount after animation (+280ms fallback).

#### 10. Card hover cut hard into info panel
- **Symptom:** Overlay looked like a hard cut above titles; buttons sat too high.
- **Cause:** Overlay treated artwork/info as a hard boundary.
- **Fix:** Soft gradient fade into info; buttons ~10px lower; title→badge 8px / badge→meta spacing. Same card width.

#### 11. Game cards resized with window
- **Symptom:** Cards stretched/shrunk when resizing.
- **Cause:** `repeat(auto-fill, minmax(220px, 1fr))` + `max-width: 320px`.
- **Fix:** Fixed `--game-card-width: 280px` tracks; `justify-content: start`; artwork `aspect-ratio: 16 / 9`.

#### 12. Search lagged / Featured went stale
- **Symptom:** Typing search felt laggy; Featured could show wrong/stale game.
- **Cause:** Debounced `GET /api/games?q=…` replaced `games`; Featured derived from filtered array; out-of-order responses lagged.
- **Fix:** Full library load only on activate/refresh/token change; client-side All games filter; Featured always newest from full library; hide hero while searching.

#### 13. Newest game missing from list section
- **Symptom:** Newest title missing from “Recently added” / list.
- **Cause:** Grid used `recentGames` with `id !== featuredGame.id`, excluding the hero.
- **Fix:** Section **All games**; every enabled game newest→oldest; Featured may also appear in grid; hide Featured while searching.

#### 14. Featured hero left-edge light bleed
- **Symptom:** Bright art leaked through rounded left edge.
- **Cause:** Combined gradient+thumbnail `backgroundImage` with shared `cover`; left stop ~96% opaque.
- **Fix:** Solid `#080b12` base; image on `::before`; left-weighted scrub on `::after`; inherit radius + overflow hidden + isolate.

#### 15. Taskbar/desktop showed Electron icon
- **Symptom:** Shortcuts/taskbar used default Electron icon.
- **Cause:** `signAndEditExecutable: false` (needed to avoid winCodeSign symlink errors) so `.exe` never got embedded icon; shortcuts use exe resource.
- **Fix:** Multi-size `icon.ico` via `generate-icons.ps1`; `afterPack` + `rcedit`; `extraResources`; `app.setAppUserModelId`. Reinstall; recreate old shortcuts / clear icon cache if needed.

#### 16. Black Electron window after hostname work
- **Symptom:** Blank/black window; UI failed to mount.
- **Cause:** Likely `node:os` import in sandboxed preload.
- **Fix:** Hostname/platform via main `device:get-info` IPC; preload free of Node `os`; disable hardware acceleration; guard missing `window.gameManager`.

#### 17. Collapsed sidebar purple corner pixels
- **Symptom:** Tiny purple dots on active/hover nav when collapsed.
- **Cause:** `box-shadow: inset 3px 0 0 var(--accent)` on rounded `.nav-item` clipped.
- **Fix:** Removed inset accent bar; soft purple background only for active.

#### 18. Sidebar too narrow / Downloads truncated
- **Symptom:** Downloads nav text cramped.
- **Cause:** `--sidebar-width: 164px` too narrow.
- **Fix:** Increased to `192px`.

#### 19. Device status green dot off-center
- **Symptom:** Dot misaligned vs “Device active” (expanded and collapsed).
- **Cause:** `align-items: flex-start` + `margin-top: 4px` on the dot.
- **Fix:** `align-items: center`; remove dot top margin.

#### 20. Details drawer lagged when maximized
- **Symptom:** View details stuttered in fullscreen.
- **Cause:** Full-window `backdrop-filter` blur + heavy shadow during slide.
- **Fix:** Removed heavy blur/shadow during animation; GPU `translate3d`.

#### 21. Details drawer said Preparing...
- **Symptom:** Drawer download label mismatched cards/hero.
- **Cause:** Stale copy on `GameDetailsDrawer`.
- **Fix:** Show `Downloading...`.

#### 22. Redundant “Available” pill on details
- **Symptom:** Status pill next to version/size looked redundant.
- **Cause:** Drawer meta always showed an “Available” badge even though listed games are already available.
- **Fix:** Removed pill; meta is version + size only.

#### 23. Download mini covered library header
- **Symptom:** Active download popup sat over the library header.
- **Cause:** Mini indicator was positioned over header content instead of a corner chrome area.
- **Fix:** Bottom-right; hide on Downloads page; sidebar badge still counts.

#### 24. Launcher copy said “owner”
- **Symptom:** User-facing revoke/disable/activation/settings messages said “owner”.
- **Cause:** Early copy assumed owner-facing language in the end-user launcher.
- **Fix:** Friendly wording without “owner”; admin login says “Admin”.

#### 25. Audit: activation race, orphans, connection-check cancel, duplicate card
- **Symptom:** Possible double code use; orphan `download_events`; connection check not cancelling; single-game duplicate card; flaky download pending match.
- **Cause:** Non-atomic uses claim; missing orphan cleanup; racey client cancel; duplicate render path; weak pending matching.
- **Fix:** Atomic uses claim; throttle `last_seen` 60s; delete orphan events with games; SQLite FKs; cache admin HTML; fix connection-check cancel; fix single-game duplicate; harden pending match. Removed unused `bcryptjs`, `cookie-parser`, `electron-is-dev`, unused `openExternal`.

#### 26. sql.js dirty write / no backups
- **Symptom:** Risk of corrupt DB after crash; no restore copies.
- **Cause:** sql.js cannot use real WAL; naive overwrite save left a dirty-write window.
- **Fix:** Atomic temp+rename save; daily + latest backups under `data/backups/`; graceful SIGINT/SIGTERM flush. See `SERVER_RELIABILITY_AUDIT.md`.

#### 27. Version bump left lockfile/`dist` stale
- **Symptom:** Lockfile workspace packages still `0.1.0`; packaged app lagged `src`.
- **Cause:** `package.json` bumped without lockfile sync; installer not rebuilt after CSS.
- **Fix:** Synced root/desktop/server/shared + lockfile workspace entries to `0.2.0`; rebuilt dist + `Game-Manager-Setup-0.2.0.exe`. Left third-party npm `0.1.0` packages alone.

#### 28. Hygiene leftovers after redesign
- **Symptom:** Dead CSS/types/files still in the tree after redesigns.
- **Cause:** Removed features left unused selectors/types; stray Vitest log at repo root; lockfile/sidebar tokens not cleaned with the redesign.
- **Fix:** Removed unused shared `ApiError`/`AdminLoginResponse`; desktop `--surface-3`/`--radius-small`; admin `.muted`/`.badge.off`; stray `test-output.txt`; dead download `setMessage` after link failure; wired sidebar to `--bg-sidebar`.

#### 29. Download mini / row vertical alignment
- **Symptom:** Mini popup text and Downloads rows looked vertically misaligned vs icons.
- **Cause:** Text block not centered with icon; rows used top alignment.
- **Fix:** Mini text `align-items: center` + flex column; download rows `align-items: center`.

#### 30. Activation code disable/re-enable missing
- **Symptom:** Could not disable a code without deleting; no re-enable path.
- **Cause:** Codes only had create/list/delete-style flows; no enabled flag PATCH.
- **Fix:** `PATCH /api/admin/activation-codes/:id` `{ enabled }`; disabled → `ACTIVATION_CODE_DISABLED`; existing devices stay active; friendly desktop message.

#### 31. Device revoke without disabling code
- **Symptom:** Needed to kick one device while keeping the activation code usable.
- **Cause:** Only code-level disable existed; no per-device revoke API.
- **Fix:** `DELETE /api/admin/devices/:id`; auth `DEVICE_REVOKED`; launcher returns to activation with friendly message.

#### 32. Delete activation code without disable first
- **Symptom:** Live codes could be deleted accidentally.
- **Cause:** Delete endpoint did not require the code to be disabled first.
- **Fix:** `DELETE /api/admin/activation-codes/:id` requires code disabled first; Codes UI shows device name/platform/dates + Copy/Disable/Re-enable/Revoke/Delete.

### Features in the same arc (not prior bugs)
- **Admin SaaS redesign:** Sidebar + Overview/Games/Codes/Devices/Downloads/Settings; Games table + drawer; additive stats `publishedGames`/`draftGames`/`disabledGames`. Inter + zinc/blue. Desktop untouched.
- **Game status model:** `draft`|`published`|`disabled` (`enabled` synced); drafts never in desktop library; dirty-drawer discard confirm.
- **Edition badges:** `isDeluxeEdition` / `includesAllDLC` / `isGotyEdition` DB + admin checkboxes + purple pills on hero/cards/drawer.
- **Titlebar/icon mark:** Purple double-chevron in titlebar; same mark in `icon.png`/`icon.ico`.
- **Version ship:** Product `0.2.0`; installer `apps/desktop/release/Game-Manager-Setup-0.2.0.exe`.
- **start-server.bat:** Double-click runs `npm run dev:server`.
- **PebbleHost prep:** See `DEPLOY_PEBBLEHOST.md` (not migrated yet).

### Ops reminders
- Server: `npm run dev:server` → `http://localhost:4177/admin`. Restart after `adminPage.ts` / `app.ts` edits.
- Desktop: always `npm run package:windows` after CSS/UI changes or installed EXE lags `src`.
- Do not reintroduce desktop top toasts or Downloads/Settings shared status banner without asking.

### Older bullet log (historical, kept for search)
- **Incomplete admin drafts allowed:** Save Draft no longer requires title/description/thumbnail/Dropbox path. Server `gameInputSchema` only fully validates those for `published`/`disabled`; empty draft title → `Untitled draft`. Publish still blocked until fields are complete. Restart server after change.
- **Game card text horizontally centered:** Title, edition badges, and version/size centered under artwork via `.game-card-info` / `.card-title-button` / badge row. Card size and hover actions unchanged. Rebuild installer after CSS change — packaged app can lag behind `src`.
- **Version `0.2.0` shipped:** Root + desktop + server + shared + lockfile workspace entries; installer `Game-Manager-Setup-0.2.0.exe`.
- **Admin structural redesign (desktop untouched):** Rebuilt `/admin` as a real SaaS shell — fixed sidebar with icons + active indicator, sticky page header, separate Overview / Games / Codes / Devices / Downloads / Settings views. Overview uses additive stats (`publishedGames`, `draftGames`, `disabledGames`) plus recent lists from real data. Games is a compact table with search + status filters; Add/Edit only via right drawer (no permanent form). Draft workflow: Save Draft / Publish / Save Changes / Disable choose POST vs PUT by existing `#game-id`, keep same id, refresh list, reopen drawer with clean dirty baseline. One-click Publish/Disable from table rows. Visual system: Inter + zinc/blue Linear-style (not a color-only retheme of the old layout).
- **Admin draft save workflow:** Root cause of draft edit feeling broken: primary **Save** kept whatever status was selected (new games defaulted to `draft`), there was no dedicated **Publish** action, and success always closed the drawer instead of refreshing the same record in place. Fixed with intent-based actions and id-preserving create/update.
- **Game card hover rebalance:** Soft gradient overlay fades into the info panel (no hard cut); buttons sit ~10px lower in the artwork; title→badge 8px / badge→meta spacing. Same card width/height budget; existing lift + fade kept.
- **App icon = titlebar mark:** `scripts/generate-icons.ps1` now draws the same purple double-chevron (transparent PNG, no box) into `build/icon.png` + multi-size `icon.ico` for taskbar/desktop/installer. Reinstall required to refresh Windows shortcuts.
- **Desktop toasts removed:** Floating top `app-toast` / `showToast` removed; download feedback is the Downloads list (and library `message` for a few edge errors). Activation form errors unchanged.
- **Admin drafts + unsaved guard:** Games have `status`: `draft` | `published` | `disabled` (keeps `enabled` synced: published⇒1, else 0). Existing games migrate to published; previously `enabled=0` → disabled (not draft). Admin status select, Save as draft, discard confirm (Keep editing / Save as draft / Discard) when closing dirty drawer. Drafts never appear in desktop library.
- **Game edition badges:** Optional `isDeluxeEdition` / `includesAllDLC` / `isGotyEdition` / `isYorhaEdition` (DB: `is_deluxe_edition`, `includes_all_dlc`, `is_goty_edition`, `is_yorha_edition`, default 0). Safe migration. Admin checkboxes. Shared type + GET/POST/PUT. Hero, cards, and details drawer show pills only when enabled (no empty space).
- **Server reliability hardening:** Atomic DB save (temp + rename); daily + latest backups under `data/backups/`; graceful SIGINT/SIGTERM flush. Full write-up in `SERVER_RELIABILITY_AUDIT.md`. sql.js cannot use real WAL.
- **Download mini / row alignment:** Mini popup text block vertically centered with icon (`align-items: center`, flex column text). Downloads list rows use `align-items: center`.
- **Details drawer “Available” pill removed:** Redundant status badge dropped from game details meta row (version + size only).
- **Titlebar mark only:** Titlebar uses a clean inline double-chevron SVG (purple stroke, no box, no glow) at 26px — matches the reference arrow mark; taskbar/desktop icon unchanged.
- **Safe polish pass (historical):** Library “Loading library…” empty state; connection-checking pulse; Electron window bg matched to `--bg-primary`; removed dead `drawer-open` body class + unused `.sidebar-brand`; dropped unused `fetchGames` query arg. Admin: hide stats/+Add game off Overview/Games (later superseded by full admin redesign), SVG drawer close, styled delete-game confirm. *(Note: Downloads/Settings shared status banner and desktop toasts from that pass were later removed — do not reintroduce without asking.)*
- **Windows taskbar/desktop icon missing:** Cause was `signAndEditExecutable: false` (needed to avoid winCodeSign symlink errors), so the `.exe` never got an embedded icon — shortcuts/taskbar use the exe resource, not the BrowserWindow icon alone. Fix: multi-size `build/icon.ico` via `scripts/generate-icons.ps1`, `afterPack` embeds it with `rcedit`, `extraResources` ships icon for the window, `app.setAppUserModelId` kept. Reinstall from the new setup EXE; if an old shortcut still shows Electron, delete it and recreate or clear the Windows icon cache.
- **Game card size consistency:** Cause was `repeat(auto-fill, minmax(220px, 1fr))` plus `max-width: 320px`, so cards stretched/shrunk with window width. Fix: fixed `--game-card-width: 280px` tracks (`auto-fill` adds/removes columns), `justify-content: start`, artwork `aspect-ratio: 16 / 9`. Same `.game-grid` for All games and Search results.
- **Library search decoupled from Featured:** Cause of lag/stale/flicker: every keystroke debounced into `GET /api/games?q=…`, which replaced `games`; Featured was derived from that filtered array and out-of-order responses lagged one step behind. Fix: load the full library only on activate/refresh/token change; filter the All games grid client-side; keep `featuredGame` always as newest from the full ordered library and only hide the hero while `isSearching`.
- **Featured hero left-edge light bleed:** Cause was a combined `backgroundImage` of gradient + thumbnail sharing `background-size: cover`, so the darkening layer did not map 1:1 to the card and the left stop was only ~96% opaque — bright art showed through the rounded left AA. Fix: solid `#080b12` base, image on `::before`, left-weighted scrub on `::after` (fully opaque only at the far left), shared `border-radius: inherit` + `overflow: hidden` + `isolation: isolate`.
- **Library “All games” ordering:** Root cause of missing second game in the list section: grid used `recentGames`, which filtered out the Featured game (`id !== featuredGame.id`). Newest title became the hero and was hidden from “Recently added”. Fix: rename section to **All games**, render every enabled game newest→oldest (client sort on `createdAt`), keep Featured as newest when not searching, allow Featured to also appear in the grid, hide Featured while searching and restore it when search clears.
- **start-server.bat:** Double-click helper at repo root runs `npm run dev:server` (local admin at `http://localhost:4177/admin`). Keep the window open while hosting.
- **Taskbar / app icon:** Added `apps/desktop/build/icon.png` (also copied to `public/icon.png`). Wired electron-builder `win.icon` + NSIS installer icons, BrowserWindow icon, Windows `app.setAppUserModelId("com.gamemanager.desktop")`, and titlebar logo image. Rebuild installer after icon changes.
- **Admin Refresh everywhere useful:** Codes, Games, Overview, Devices, and Downloads all have Refresh. Refresh shows a short loading label and toast on success/failure.
- **Codebase audit cleanup:** Removed unused `bcryptjs`, `cookie-parser`, `electron-is-dev`, and unused `openExternal` bridge. Fixed activation race (atomic `uses` claim), throttled device `last_seen` writes (60s), deleted orphan `download_events` with games, enabled SQLite foreign keys, cached admin HTML string, fixed desktop connection-check cancel bug, fixed single-game library duplicate card, hardened download pending matching.
- **PebbleHost prep (not migrated yet):** See `DEPLOY_PEBBLEHOST.md`. Server loads `.env` from package root, binds `HOST` (default `0.0.0.0`), refuses default secrets in production. `.env.example` scrubbed to placeholders — rotate any previously exposed secrets.
- **Download mini indicator moved:** Active download popup sits bottom-right instead of over the library header, and hides while already on the Downloads page. Sidebar badge still shows the count.
- **Titlebar brand alignment:** Kept brand on the left; logo and “Game Manager” text are vertically aligned on the same line.
- **Details drawer lag when maximized:** Removed full-window `backdrop-filter` blur and heavy shadow during slide-in; drawer now uses GPU `translate3d` animation so View details feels smooth in fullscreen.
- **Black Electron window:** Likely caused by importing `node:os` inside the sandboxed preload after hostname support was added, which can prevent the UI from mounting. Fix: move hostname/platform lookup to Electron main via `device:get-info` IPC, keep preload free of Node `os`, disable hardware acceleration, and guard missing `window.gameManager` access.
- **Sidebar device status label only:** Compact status now shows only the green dot + “Device active” (no Win32/date meta line).
- **Activation-code history / device name / delete:** Desktop activation sends OS hostname + platform via Electron preload. Admin Codes rows show device name, platform, activated date, last seen, Copy / Disable / Re-enable / Revoke device / Delete (disabled only). `DELETE /api/admin/activation-codes/:id` requires the code to be disabled first.
- **No "owner" in launcher copy:** User-facing revoke/disable/activation/settings messages no longer say "owner". Admin login labels use "Admin" instead of "Owner".
- **Phase: Device Revoke:** Admin can revoke one activated device without disabling its activation code. Revoked launcher returns to activation with a friendly message. API: `DELETE /api/admin/devices/:id`. Auth returns `DEVICE_REVOKED`.
- **Collapsed sidebar purple dots:** Active/hover used `box-shadow: inset 3px 0 0 var(--accent)` on `.nav-item`, which also has `border-radius`. The inset bar clipped into tiny purple corner pixels. Fix: removed the inset accent bar entirely for active/hover in both expanded and collapsed sidebar. Active state still uses the soft purple background only.
- **Sidebar too narrow / Downloads truncated:** Normal `--sidebar-width` increased from `164px` to `192px`. Nav items keep icon + `nav-item-label` + optional `nav-badge` with flex truncation only as fallback.
- **Downloads badge cramped:** Badge kept at previous visual size; layout flexibility + wider sidebar fixed overflow without redesigning the badge.
- **Details drawer said Preparing...:** `GameDetailsDrawer` download button now shows `Downloading...` to match featured/card hover buttons.
- **Collapsed device status green dot off-center:** When `.device-status-copy` is hidden, the status row still used `align-items: flex-start` and the dot had `margin-top: 4px`. Collapsed mode now centers `.sidebar-device-status` and clears the dot top margin.
- **Expanded device status green dot also off-center:** Same root cause in normal sidebar width. Base `.sidebar-device-status` now uses `align-items: center` and the dot no longer has `margin-top: 4px`, so the green indicator sits centered with the status text in expanded mode and remains centered alone when collapsed.
- **Activation code disable/re-enable:** Admin Codes view can disable/re-enable codes via `PATCH /api/admin/activation-codes/:id` with `{ enabled }`. Disabled codes return `ACTIVATION_CODE_DISABLED`. Existing devices stay active. Desktop shows a friendly disabled-code message.

## Key Files

### Desktop launcher
- `apps/desktop/src/App.tsx` — main React UI (Store / Library / Downloads / Settings / FeaturedHero / GamesSearchField).
- `apps/desktop/src/styles.css` — visual system; Featured layout contract; `--sidebar-width: 220px` (76px collapsed ≤1080px).
- `apps/desktop/src/api.ts` — activation/API client; client state hydrate/save.
- `apps/desktop/src/installedGames.ts` — installed-game types + normalize helpers; legacy localStorage migration only.
- `apps/desktop/src/installProgress.ts` — weighted install phase progress model.
- `apps/desktop/electron/main.ts` — Electron main: window, single-instance, downloads, extract/Play/uninstall/rescan, library path, userData JSON, desktop update download + updater handoff.
- `apps/desktop/electron/preload.cts` — typed bridge to React (no Node `os` in preload).
- `apps/desktop/package.json` — **shipped desktop version** + electron-builder config (`productName: Game Manager`).
- `apps/desktop/release/Game-Manager-Setup-*.exe` — packaged installer output.
- `apps/desktop/build/icon.ico` / `icon.png` — taskbar/installer icons.
- `apps/desktop/build/updater/GameManagerUpdater.cjs` — helper copied in at package time.

### Updater helper
- `apps/updater/src/main.ts` — wait / re-hash / NSIS `/S` / WinForms panel / relaunch / cleanup.
- `apps/updater/scripts/package-windows.mjs` — produce `GameManagerUpdater.cjs` for desktop resources.

### Server + admin
- `apps/server/src/app.ts` — Express routes (games, activation, devices, downloads, updates).
- `apps/server/src/adminPage.ts` — owner admin HTML/CSS/JS (cached string).
- `apps/server/src/dropbox.ts` — Dropbox API (temp links, metadata, Node `https` content/text, streaming SHA-256).
- `apps/server/src/releases.ts` — validate/hash/publish/rollback + `loadUpdateManifest`.
- `apps/server/src/db.ts` — sql.js schema + migrations.
- `apps/server/src/config.ts` — env from server package root.
- `apps/server/src/index.ts` — listen banner (Local / LAN / Public URLs).
- `apps/server/.env` — secrets (gitignored).

### Shared + docs
- `packages/shared/src/index.ts` — shared API types + `stripArchiveNameFromExecutablePath` + updater argv helpers.
- `PROJECT_NOTES.md` — **this file** (System map + Recent Fixes Log).
- `DEPLOY_PEBBLEHOST.md` — later Node hosting transfer.
- `SERVER_RELIABILITY_AUDIT.md` — SQLite/sql.js findings.
- Game fields to remember: `status` (`draft`|`published`|`disabled`), `executableRelativePath`, `hideVersion`, edition flags (Deluxe / All DLC / GOTY / YoRHa).

## Hosting Status (current)

- **Server:** Hosted locally for now (`npm run dev:server` → `http://localhost:4177`).
- **Desktop:** Packaged Windows installer for end users.
- **Files:** Dropbox temporary links only (binaries not stored on the Node host).
- **Later:** Move API to PebbleHost using `DEPLOY_PEBBLEHOST.md`. Do not upload only `apps/server` without `packages/shared` + root lockfile.

## Audit Snapshot (2026-07-16)

Fixed in this pass:

- Unused deps removed (`bcryptjs`, `cookie-parser`, `electron-is-dev`).
- Unused preload `openExternal` removed (main still uses `shell.openExternal` for window open handler).
- Activation TOCTOU race hardened with transactional `UPDATE … WHERE uses < max_uses`.
- `last_seen_at` disk writes throttled to ≥60s.
- Game delete cleans `download_events`; foreign keys enabled on open.
- Admin page HTML cached after first build.
- Desktop connection effect cancel fixed; single-game grid no longer duplicates featured card.
- Download pending matching no longer falls back to raw URL as downloadId.
- `.env.example` placeholders only (rotate any old exposed values).

Deferred / acceptable for now:

- Splitting giant `App.tsx` / admin HTML into modules (maintainability, not a blocker).
- Throttling Electron download progress IPC (fine for few concurrent downloads).
- Bulk disable/re-enable for codes.
- Focus trapping in details drawer.
- Signing the Windows installer.
- Implementing real `queued` / `paused` download states (types exist as stubs only).

Later same-day hygiene:

- Unused shared types removed; server/shared `dist` rebuilt.
- Desktop unused CSS tokens cleaned; empty-state CSS split; dead download `setMessage` removed.

## Done

- Built monorepo structure: `apps/server`, `apps/desktop`, `packages/shared`.
- Implemented admin login using `ADMIN_PASSWORD` and JWT.
- Implemented activation codes and device activation.
- Implemented game CRUD in admin.
- Implemented Dropbox temporary download links.
- Added Dropbox access-token and refresh-token support.
- Added Dropbox path validation and metadata size lookup.
- Added admin stats, devices, and download-event routes.
- Added download event logging on download-link generation.
- Built modern desktop launcher UI.
- Kept large featured hero card as the Library focus.
- Added sidebar navigation: Store, Library, Downloads, Settings.
- Added compact sidebar device status (Device active + optional Assigned Name + PC hostname).
- Fixed Downloads sidebar badge so it stays inside the nav item without increasing sidebar width.
- Widened normal desktop sidebar to **220px** so Store, Library, Downloads, and Settings labels fit with the download count badge (was 164 → 192 → 220).
- Install metadata + activation + download history persist under `%APPDATA%\Game Manager` (migrates from `@game-manager/desktop` and legacy localStorage).
- Activation codes support optional Assigned Name (admin create/edit/search; desktop shows after activate).
- Games support `hideVersion` so version-less titles do not show “No version” in the launcher.
- Fixed collapsed sidebar purple dots caused by the inset accent bar clipping against nav-item border-radius.
- Centered the collapsed sidebar device-status green dot after the label text is hidden.
- Centered the expanded sidebar device-status green dot with the status text (removed flex-start + top margin offset).
- Matched details-drawer download button label to cards (`Downloading...`).
- Implemented admin activation-code disable/re-enable with confirmation, status badges, and desktop friendly error.
- Implemented admin device revoke (separate from code disable) with confirmation, toast, and desktop sign-out message.
- Activation stores PC hostname + platform; admin Codes history shows linked devices and can delete disabled codes.
- Custom Windows taskbar/installer icon (`apps/desktop/build/icon.ico`) + titlebar logo.
- Admin Refresh on Codes/Games/Overview/Devices/Downloads with loading + toast.
- PebbleHost transfer guide prepared in `DEPLOY_PEBBLEHOST.md` (still hosting locally).
- Audit pass: unused deps removed, activation race fixed, last-seen throttled, orphan download events cleaned, env load hardened for panel hosts.
- Removed redundant sidebar Manage button.
- Added cleaner activation screen with advanced server settings.
- Added local download history page for the previous external-link download flow.
- Added Settings page basics: server URL, connection check, reset activation, clear history.
- Replaced permanent details side column with a details drawer.
- Replaced text window controls with SVG controls.
- Added real maximize/restore state from Electron main process to React.
- Fixed Vite file asset paths for packaged Electron.
- Fixed CommonJS preload output.
- Rebuilt installer repeatedly after UI changes.
- Install/extract arc (`0.4.0`): ZIP64 extract (7-Zip → yauzl → tar), library `<root>/Downloads/`, exact exe resolve + shared zip-prefix strip, stable per-game retry, failure-only extract debug JSON, Re-validate / `needs_repair`, clean-sweep dead code.
- Desktop updater (`0.5.0`): Dropbox `latest.json` + Settings check/download/verify/install; SHA-256 gated; opt-in Install & Restart.
- Admin Releases tab: publish desktop updates from the panel (validate → signed token → re-hash → write `latest.json`), history + rollback (`app_releases`).
- Updater checksum hardening: optional manifest size/rev metadata; refuse download if Dropbox file changed; immutable installer filenames; structured desktop mismatch errors.
- Store “Showing X of Y” above Load more.
- GOTY Edition and Game of the YoRHa Edition badge toggles (admin + desktop pills), alongside Deluxe / Includes All DLC.
- `DROPBOX_UPDATE_MANIFEST_PATH=/Releases/latest.json` added to real `apps/server/.env` (restart server).
- One game install/download at a time (`exclusiveInstallGameIdRef` + Store Install disable).
- Single-instance launcher (`0.6.14`): `requestSingleInstanceLock` / `second-instance` focuses existing window.
- Library UI: Store-like hover Play overlay; title alignment with other pages; `GAMES_PAGE_SIZE` 20; shorter Settings library/data copy.
- Featured hero polish arc (`0.6.15`→`0.6.26`): stationary art + opacity crossfade; fixed **360px** height; panel-relative title (`cqi`); 2-line title + 3-line description; badges in metadata; centered dots; copy `bottom: 84px`. See Post-0.6.26 clean sweep.
- Accent cohesion (`0.6.27`): decorative greens → `--accent`; green kept for online/active/completed status only.
- Details drawer Install under description (`0.6.28`).
- Discord-style standalone updater window (`0.6.29`): launcher quits; dark borderless progress panel applies silent NSIS update.
- Download mini (`0.6.30`–`0.6.31`): icon collapses/expands (right side); title opens Downloads; width/fade toward bottom-right.
- Default window **1166×800** (`0.6.32`–`0.6.39`) + Store `scrollbar-gutter: stable` / full-width alignment.
- Store cards (`0.6.40`–`0.6.41`): 16:9 media, fixed 112px info, hover seam fixed.
- Solid tags (`0.6.42`–`0.6.43`): edition accent fill; meta/Featured solid surface; Featured badge specificity.
- Store + Library lists A–Z by title (`0.6.44`); Featured = newest by `createdAt` (`0.6.45`).
- Card enter stagger tied to `GAMES_PAGE_SIZE` 20 via `--card-stagger-index` (`0.6.46`).
- Settings Local data / Clear download history card removed; Clear history remains on Downloads (`0.6.47`).
- Store search fixed width 280px; Library search via shared `GamesSearchField`.
- Library card ⋯ menu: `createPortal` fixed popover (not clipped by card overflow).

## Current Installer

`apps/desktop/release/Game-Manager-Setup-0.6.47.exe` (after `npm run package:windows`)

**Product version:** `0.6.47` (`apps/desktop/package.json`). Artifact name: `Game-Manager-Setup-${version}.exe`.

**Local disk:** only the current setup EXE is kept under `apps/desktop/release/`; Dropbox remains source of truth once published.

**Desktop updates (v2):** Upload a unique EXE → Admin → Releases Validate → Publish. Launcher downloads/verifies then hands off to **`GameManagerUpdater.cjs`** via `ELECTRON_RUN_AS_NODE=1` (optional `.exe` helper if present; do not ship `.cmd`). Discord-style dark updater panel applies silent NSIS. Never overwrite a published EXE path.

**Single-instance:** Second launches focus/restore the existing window (`requestSingleInstanceLock`).

**Local `release/` hygiene after packaging:** Keep the setup EXE(s) you need; delete regenerable `win-unpacked/`, `builder-debug.yml`, `*.blockmap`, `__uninstaller*`, and empty `release-build/` intermediates.

## Current Server Run Command

```powershell
npm run dev:server
```

## Current Verification Commands

```powershell
npm run typecheck
npm run test
npm run build
npm run package:windows
```

## Phase 2 Done: Real Electron Download Manager

The old "open Dropbox temporary link externally" desktop behavior has been replaced with Electron-managed downloading while keeping Dropbox credentials server-side.

Implemented behavior:

- Desktop still calls the server to get a Dropbox temporary link.
- Electron main process downloads the file using Electron's `will-download`.
- Renderer receives typed progress updates over IPC.
- Downloads page shows real download states.
- Tracks `preparing`, `downloading`, `extracting`, `completed`, `cancelled`, and `failed`.
- Shows percentage, received bytes, total bytes, speed, and estimated remaining time when reliable.
- Archives save under the Settings library path: `<libraryRoot>/Downloads/` (not OS Downloads).
- Supports cancel, retry (same row id), open folder/show in folder, local persisted **terminal** history, active download mini indicator.
- **No desktop top toast bar** — feedback is the Downloads list / status pills.
- Clear history removes terminal rows only; active downloads keep running.
- Cancel/fail deletes partial files after Chromium releases Windows locks.
- Saves files to the user's Downloads folder.
- Avoids overwriting existing files by appending `(1)`, `(2)`, etc. when needed.
- Marks stale `preparing` or `downloading` entries as failed on startup so history never gets stuck after closing the app mid-download.
- Tracks `preparing`, `downloading`, `completed`, `cancelled`, and `failed` (`queued`/`paused` exist as type stubs only).
- Do not add pause/resume unless it genuinely works.

## Phase 2 IPC Plan

New preload methods:

- `startDownload({ downloadId, title, url })`
- `cancelDownload(downloadId)`
- `showDownloadedFile(filePath)`
- `onDownloadUpdated(callback)`

- Keep existing bridge methods except unused `openExternal` (removed): `minimize`, `maximize`, `isMaximized`, `onMaximizedChange`, `close`, plus `getDeviceInfo` and download APIs.
## Latest Verification

Completed after Phase 2:

```powershell
npm run typecheck
npm run test
npm run package:windows
```

Latest installer:

`apps/desktop/release/Game-Manager-Setup-0.2.0.exe`

## Known Limitations

- Desktop details drawer has basic Escape/backdrop close. Full focus trapping can be improved later.
- Admin page is still a server-generated HTML string, not a React admin app.
- Installer is unsigned. App icon is custom (`build/icon.ico`); code signing still deferred.
- Dropbox generated access tokens can expire. Long-term hosting should use refresh-token setup.
- Server remains on local machine until PebbleHost transfer; see `DEPLOY_PEBBLEHOST.md`.

## TODO — Next Phase: Admin Activation-Code Control (REQUIRED)

Status: **Implemented.** Individual disable/re-enable is available in the admin Codes view.

Completed:

- Kept existing `activation_codes.disabled` column (already present) and added safe startup migration for `disabled` + `updated_at`.
- Activation rejects disabled codes before incrementing uses, with `ACTIVATION_CODE_DISABLED`.
- Owner-only `PATCH /api/admin/activation-codes/:id` with `{ "enabled": true | false }`.
- Admin Codes table shows Active / Disabled / Expired / Exhausted badges plus Copy / Disable / Re-enable actions.
- Disable confirmation dialog and toast notifications.
- Desktop shows a friendly disabled-code activation message.
- Existing activated devices remain usable after their original code is disabled.

Still optional / deferred:

- Bulk disable/re-enable selected codes.

## Phase: Device Revoke (REQUIRED)

Status: **Implemented.**

Completed:

- Owner-only `DELETE /api/admin/devices/:id`.
- Clears `download_events.device_id` for that device, then deletes the device row.
- Does not disable or change the activation code.
- Other devices remain active.
- Device auth after revoke returns `DEVICE_REVOKED`.
- Admin Devices page has Revoke device + confirmation dialog + toast.
- Desktop clears local activation and shows a friendly revoked-device message.

---

### Original requirements archive (activation codes)

The owner must be able to disable and re-enable individual activation codes from the admin panel.

This is different from revoking one activated device:

- Disabling a code prevents that code from being used for any new activations.
- Existing devices that already used the code should remain activated by default.
- Revoking a device should be handled separately from disabling its original code.
- Do not unexpectedly deactivate every existing device when a code is disabled.

### Data Model

Inspect the current activation-code database schema before editing it.

Add an enabled or status field if one does not already exist.

Preferred representation:

```sql
enabled INTEGER NOT NULL DEFAULT 1
```

Rules:

- Existing activation codes must remain enabled after migration.
- Do not destroy or regenerate existing codes.
- Add safe startup migration logic for existing SQLite databases.

Migration steps (idempotent):

1. Inspect activation-code table columns.
2. Add `enabled` with a default of `1` only when missing.
3. Preserve every existing record.
4. Make the migration safe to run multiple times.

Use the real table and column names from the project (`apps/server/src/db.ts`).

### Server Behavior

During activation, reject a disabled code before incrementing its usage count or creating a device token.

Validation order:

1. Code exists.
2. Code is enabled.
3. Code has not expired.
4. Code has remaining uses.
5. Any existing device or reuse rules pass.

Return a stable machine-readable API error, for example:

```json
{
  "error": "ACTIVATION_CODE_DISABLED",
  "message": "This activation code has been disabled by the owner."
}
```

Rules:

- Use an appropriate 4xx response.
- Do not return internal database information.
- Do not increment uses for rejected activation attempts.
- Do not change existing activation behavior for enabled codes.

### Admin API

Add authenticated owner-only endpoints using the project’s existing route conventions.

Required actions:

- Disable an activation code.
- Re-enable an activation code.
- Refresh / reset uses back to 0 (`{ "resetUses": true }` on the same PATCH) so an exhausted code can activate again without deleting devices.

Prefer one status endpoint when consistent with the existing API:

`PATCH /api/admin/activation-codes/:id`

Body:

```json
{ "enabled": false }
```

or:

```json
{ "enabled": true }
```

or:

```json
{ "resetUses": true }
```

If activation codes do not have stable numeric IDs, inspect the current schema and safely use the code itself through an encoded route or request body.

Rules:

- Do not expose this action through any unauthenticated route.
- Validate that the code or record exists.
- Validate that `enabled` is a boolean.
- Validate that the admin session is valid.
- Repeated disable or enable requests must be idempotent.
- Return the updated activation-code record or a clear success result.

### Admin Activation-Codes Table UI

Add a Status column.

Possible statuses:

- Active
- Disabled
- Expired
- Exhausted

Derive the displayed status in this priority order:

1. Disabled
2. Expired
3. Exhausted
4. Active

Each code row must include an actions menu or button.

For an active code:

- Copy code
- Disable code

For a disabled code:

- Copy code
- Re-enable code

Use clear status badges:

- Active: green or neutral-success
- Disabled: red or muted-danger
- Expired: muted gray
- Exhausted: amber or muted warning

Do not rely on color alone; always show status text.

### Disable Confirmation

Disabling must use a custom confirmation dialog.

- Title: `Disable activation code?`
- Body: `This code will no longer work for new device activations. Devices that are already activated will remain active.`
- Show the code being disabled in monospace text.
- Buttons: `Cancel`, `Disable code`

The destructive action must:

- Show a loading state.
- Prevent duplicate submissions.
- Close after success.
- Refresh or update the row immediately.
- Show a success toast.

Toasts:

- Success: `Activation code disabled`
- Failure: `The activation code could not be disabled.`

### Re-enable Behavior

Re-enabling can be a normal admin action, but still show a loading state.

After success:

- Update the table immediately.
- Show Active unless the code is expired or exhausted.
- Show success toast: `Activation code re-enabled`

Re-enabling must not:

- Reset its usage count.
- Extend its expiration date.
- Create additional uses.
- Change maximum uses.
- Reactivate revoked devices.

### Desktop Activation Error

When a user tries to activate using a disabled code, display:

`This activation code has been disabled by the owner. Ask the owner for a new code.`

Do not display:

- HTTP status codes
- Axios errors
- Raw server response objects
- Internal error names

### Device Revocation Remains Separate

Keep these as different actions:

Disable code:

- Blocks future activations using that code.
- Existing activated devices stay active.

Revoke device:

- Invalidates one selected device.
- Does not necessarily disable the activation code.
- The revoked launcher returns to the activation screen with a friendly message.

Do not label code disabling as device revocation.

### Optional Bulk Actions

After individual disabling works reliably, support:

- Select multiple codes.
- Disable selected.
- Re-enable selected.

Bulk actions must have confirmation, loading state, result counts, and partial-failure handling.

Do not delay the individual action in order to implement bulk actions.

### Audit Fields

When practical, store:

- `disabledAt`
- `reenabledAt` or `updatedAt`

Do not add a fake `disabledBy` user when the admin system has only one owner account.

### Tests And Verification

Verify:

- Existing codes remain active after migration.
- An enabled valid code still activates.
- A disabled code cannot activate.
- A disabled attempt does not increase uses.
- A disabled attempt does not create a device token.
- Re-enabling restores activation when the code is not expired or exhausted.
- Re-enabling does not reset uses.
- Expired status still applies after re-enabling.
- Exhausted status still applies after re-enabling.
- Existing activated devices continue working when their original code is disabled.
- Admin endpoints reject unauthenticated requests.
- The admin table updates without a full page reload where practical.

### Likely Files To Touch

- `apps/server/src/db.ts`
- `apps/server/src/app.ts`
- `apps/server/src/adminPage.ts`
- `apps/desktop/src/App.tsx` (friendly disabled-code message)
- `packages/shared/src/index.ts` if shared types need updating
- `apps/server/test/app.test.ts` for activation/disable coverage
