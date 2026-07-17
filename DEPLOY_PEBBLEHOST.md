# PebbleHost Transfer Notes

You are still hosting the server locally for now. Use this file when you are ready to move the API to PebbleHost (or any Node panel host). Game files stay on Dropbox either way.

## What moves vs what stays

| Piece | Where it lives | Notes |
|--------|----------------|-------|
| Admin API + SQLite | Server (local now → PebbleHost later) | `apps/server` |
| Shared types | Must deploy with server | `packages/shared` |
| Desktop launcher | Users’ PCs | `apps/desktop` installer |
| Game binaries | Dropbox | Server only issues temporary links |
| Secrets | `apps/server/.env` only | Never put tokens in the desktop app |

## Files / folders to upload for PebbleHost

Minimum upload set (keep the relative monorepo paths):

```
package.json                 (repo root — for workspaces)
package-lock.json
packages/shared/
apps/server/
```

Do **not** upload:

- `apps/server/.env` through public chat or git (create it on the host)
- `apps/desktop/` (not needed on the host)
- `node_modules/`
- local `apps/server/data/*.db` unless you intentionally want to migrate existing codes/devices

## Host setup checklist

1. Node.js **20+** on the panel.
2. Upload the folders above.
3. On the host, from the repo root:

```bash
npm ci
npm run build -w @game-manager/shared
npm run build -w @game-manager/server
```

4. Create `apps/server/.env` on the host (copy from `.env.example`, fill real values):

```env
NODE_ENV=production
PORT=<panel assigned port>
HOST=0.0.0.0
PUBLIC_SERVER_URL=https://your-public-host-or-domain
DATABASE_PATH=./data/game-manager.db
JWT_SECRET=<long random secret>
ADMIN_PASSWORD=<strong password>
DROPBOX_APP_KEY=...
DROPBOX_APP_SECRET=...
DROPBOX_REFRESH_TOKEN=...
CORS_ORIGIN=*
```

5. Prefer **Dropbox refresh token** + app key/secret. Access-only tokens expire.
6. Start command (from `apps/server` or via workspace):

```bash
npm start -w @game-manager/server
```

Equivalent:

```bash
node apps/server/dist/index.js
```

7. Confirm writable storage for `DATABASE_PATH` so activations survive restarts.
8. Point desktop Settings → Server URL to `PUBLIC_SERVER_URL`.
9. Open `/admin` on the public URL and log in.

## Local hosting (current)

Keep using:

```powershell
npm run dev:server
```

Local URL: `http://localhost:4177`  
Admin: `http://localhost:4177/admin`

The desktop installer still talks to whatever server URL is saved in Settings / activation Advanced.

## After transfer

- Rebuild the Windows installer only if desktop code changed; server moves alone do not require a new EXE unless you want a new default server URL baked in (currently users set URL in Advanced/Settings).
- Keep a backup of `game-manager.db` before migrating data.
- Rotate any secrets that were ever pasted into chat, notes, or a committed `.env.example`.

## Gotchas

- `dist/` is gitignored — always build on the host (or ship a built artifact).
- Shared package is `file:../../packages/shared` — uploading only `apps/server` breaks `npm install`.
- `.env` is loaded from the **server package directory**, not the panel’s random cwd.
- Production refuses to start with default `JWT_SECRET` / `ADMIN_PASSWORD`.
