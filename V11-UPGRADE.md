# Capital Street V11 — free Neon PostgreSQL upgrade

This package updates an existing V10 repository. **Do not delete your existing GitHub files or re-upload public/photos.** The frontend, 47 businesses, 25 markets, banking, owner controls, taxation and 220 luxury catalog entries stay unchanged.

## Before updating: old progress
Render Free does not retain files on its local disk after a restart, spin-down or redeploy. V10 stored accounts in `capital.sqlite` on that local disk. The DATABASE_URL you added earlier was not used by V10.

If you already redeployed and no backup of the old SQLite database exists, old progress may be unrecoverable. This upgrade cannot reconstruct missing player accounts, passwords or activity. **If anyone currently has important progress, stop before uploading, record existing balances via the owner dashboard and locate a real backup.** A screenshot is useful for manual balance adjustments but does not recover a whole account. Never send passwords or database files publicly.

### Optional migration (only if you have a real V10 backup)
Do this before V11 first starts on Neon, while the destination database is empty and the game is not accepting new accounts. Otherwise the import intentionally refuses to overwrite existing players.

1. Extract this update into your local V10 source folder; preserve the SQLite backup separately. For an active local V10 SQLite database, take a consistent backup using SQLite backup or shut V10 down cleanly before copying the database file (including a WAL if necessary). Do not upload any database files to GitHub.
2. In the project folder run `npm ci`.
3. In a private PowerShell terminal, set the URL without putting it in shell history:
   ```powershell
   $secret = Read-Host "Paste your Neon DATABASE_URL" -AsSecureString
   $env:DATABASE_URL = [System.Net.NetworkCredential]::new("", $secret).Password
   node migrate-v10.mjs "C:\path\to\capital.sqlite"
   Remove-Item Env:DATABASE_URL
   ```
4. The migration transfers account names, original password hashes, roles, bans, balances, assets, taxes, settings, and history in one transaction. It leaves the V10 backup unchanged and intentionally does not import login sessions; players sign in again with their old username/password.
5. If the destination already contains a user or event, stop and contact me to plan a non-destructive merge. Do not clear or drop the target database.

If you have **no backup**, skip migration. Existing lost accounts need to be created again. You can manually restore known balances through the owner dashboard if appropriate.

## Deployment (normal upgrade)
1. Download and extract this update ZIP. Inside are eight files.
2. Open your existing GitHub repository **salimov-m/businessgame**. At the **repository root** (where Dockerfile and server.mjs are), click **Add file → Upload files**.
3. Drag all eight extracted files into the upload area in **one commit**. Confirm replacing the existing `server.mjs`, `package.json`, `Dockerfile` and `tests.mjs`. Keep every other original file, especially `engine.mjs`, `catalog.mjs` and `public/`. Do not upload the ZIP itself.
4. In Render → **businessgame-3 → Environment**, make sure your actual Neon PostgreSQL connection string is saved as `DATABASE_URL`. Don't paste it into GitHub, chat or screenshots. This code upgrades remote connections to verified TLS. No paid persistent disk is needed.
5. If you need a new owner account on the empty Neon database, set `OWNER_USERNAME` and `OWNER_PASSWORD` in Render Environment **before the first launch**. Choose a strong private password of at least 10 characters. If you imported your existing owner, use that account and do not create a new one. After successfully signing in as the owner, remove both bootstrap variables from Render; the account is stored in Neon.
6. Stay on Render **Free**. Runtime should remain Docker. Render may auto-deploy the new GitHub commit; otherwise choose **Manual Deploy → Deploy latest commit**.
7. Wait until Render shows Live. Check the logs for `Database: postgresql`. Visit https://businessgame-3.onrender.com/health — a successful V11 startup reports `{"ok":true,"database":"postgresql","version":11}`. The health response confirms the configured backend and successful initial connection, not a continuous database connectivity test.
8. Open the game, sign in or create a test player, make a small game purchase, close the tab, reopen, and check the balance and history. Once verified, redeploy once and check that the **same test account** still has its saved progress.

## Troubleshooting
- If startup fails, check that DATABASE_URL is the actual Neon URL from Connect; verify that its project is active and the connection string has not expired or been changed. Never share a screenshot containing the URL.
- If Render reports an npm error, verify package.json and package-lock.json were uploaded together and the Dockerfile was replaced. The Docker build automatically installs the pg dependency.
- If the page shows not found, ensure the existing public/index.html and public/game.js are still in the repo.
- If the free service or Neon reaches a usage limit it may suspend or be unavailable. Do not upgrade to a paid plan unless you want to; keep a private database backup. Render Free may take time to wake after idle. Neon persists saved actions across Render deployments as long as the same database remains available.
- Your real player database was not accessed by this development environment. Tests used a temporary local PostgreSQL-compatible instance over TCP, so confirm your real deployment as described above.

## Included files
- Dockerfile — installs locked dependencies and runs the Node server.
- package.json and package-lock.json — Node PostgreSQL driver and reproducible dependency versions.
- database.mjs — PostgreSQL pool, verified TLS, transactional SQL, initial schema; SQLite only for local development.
- server.mjs — server-side saves, login, owner controls, history; no fallback to ephemeral storage in production.
- migrate-v10.mjs — optional safe import from an existing V10 database backup.
- tests.mjs — local SQLite and PostgreSQL protocol integration tests, simultaneous deposit protection, restart persistence, authorization and migration tests.
- V11-UPGRADE.md — this guide.

Run `npm ci` then `npm test` locally using Node 24. The tests start their own temporary databases; they do not connect to Neon or change the live game. For local development without a database URL, `node server.mjs` uses your local SQLite file as before. Production/Docker requires DATABASE_URL.

Official docs: https://render.com/docs/free and https://neon.com/docs/connect/connect-securely
