# Clicker Backend Setup

## How to run

1. Install Node.js 18+.
2. Open terminal in project root.
3. Run:

```powershell
npm start
```

4. Open:

`http://localhost:3000`

## Production checklist

1. Use PostgreSQL:
   - set `STORE_DRIVER=postgres`
   - set `DATABASE_URL=postgres://...`
2. Move secrets to env vars:
   - `ADMIN_PASSWORD_SALT`
   - `ADMIN_PASSWORD_HASH`
   - Generate hash with:

```powershell
npm run hash:admin -- "your-salt" "your-password"
```
3. Configure API rate limit (optional override):
   - `API_RATE_WINDOW_MS`
   - `API_RATE_MAX_REQUESTS`
4. Use HTTPS + domain through hosting provider/reverse proxy (Render/Railway/Fly.io/Nginx/Caddy).
5. Run backup command periodically (cron):

```powershell
npm run backup:pg
```

## What changed

- Added server API in `server.js`.
- Added persistent storage with `STORE_DRIVER`:
  - `postgres` via `DATABASE_URL` (recommended)
  - `file` via `data/store.json` (fallback/local)
- Frontend (`script.js`, `transfer.js`, `admin.js`) now uses API only.
- No browser `localStorage/sessionStorage` fallback is used for auth, users, progress, or admin data.
- Added server-side anti-bot checks for progress updates:
  - request rate limiting
  - minimum interval between updates
  - max amount per request validation
  - suspicious events log in `data/store.json` -> `suspiciousEvents`

## API summary

- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/session`
- `GET /api/progress/me`
- `POST /api/progress/add`
- `GET /api/stats/total-clickers`
- `GET /api/users/recipients`
- `POST /api/transfers`
- `POST /api/admin/login`
- `POST /api/admin/logout`
- `GET /api/admin/session`
- `GET /api/admin/users`
- `PATCH /api/admin/users/:username`
- `DELETE /api/admin/users/:username`
