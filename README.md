# Capital Street Online · V10
**Owner source project — keep this ZIP and repository private. Send players only your deployed website URL.**

This is the V9 business game converted to a real server-backed web application. It includes 47 businesses (15 ownership slots), 25 simulated markets with live charts, 7 managed corporations, bank loans/deposits, 30-day taxation, 220 luxury assets with individual garages/property storage, daily reports, accounts, automatic server saves, permanent paginated account history, a leaderboard, and an owner dashboard.

It does not use real money or actual exchange price feeds. The public game UI and catalog can be inspected, but the server independently validates game actions and saves the official balances. No endpoint accepts a player-supplied save. Passwords are salted and hashed with scrypt, and sessions are stored on the server using random HttpOnly cookies.

## 1. Run privately on your Windows computer
1. Install Node.js **24 LTS** from https://nodejs.org/ and Visual Studio Code from https://code.visualstudio.com/.
2. Extract the ZIP. In VS Code choose **File > Open Folder**, then select the extracted capital-street-v10 folder containing package.json.
3. Open the VS Code terminal (PowerShell). On the **first run only**, enter:

```powershell
$env:OWNER_USERNAME = "Muslim"
$secret = Read-Host "Choose your private owner password (at least 10 characters)" -AsSecureString
$env:OWNER_PASSWORD = [System.Net.NetworkCredential]::new("", $secret).Password
node server.mjs
```

Use a unique, strong owner password, preferably 16+ characters. No default owner password is included. Open **http://localhost:3000** in Chrome. Sign in with your owner username and chosen password. To stop the server, press Ctrl+C. Clear the environment afterward:

```powershell
Remove-Item Env:OWNER_PASSWORD, Env:OWNER_USERNAME -ErrorAction SilentlyContinue
```

On subsequent starts, just run `node server.mjs`. The SQLite database persists in the data folder. Register a separate test player using the Create account button. Signing in again on the same server retrieves that account, including its business and event history. The old V9 offline localStorage save is not imported: V10 starts fresh online accounts.

Mac/Linux: use a terminal in this folder, set OWNER_USERNAME and read a password without displaying it (`read -rs OWNER_PASSWORD`, then `export OWNER_PASSWORD`), run `node server.mjs`, then unset both bootstrap variables when finished.

## 2. Edit as owner
| File | What to edit |
|---|---|
| public/index.html | HTML, page design, colors, navigation, labels and CSS |
| public/game.js | Browser UI, chart drawing and buttons |
| catalog.mjs | The official business prices, base profits, markets, luxury models, images, staff and wage lists |
| engine.mjs | Authoritative game mechanics: loan limit, resale %, tax thresholds, corporate upgrades and 15-business limit |
| server.mjs | Account, session, database and owner access logic |
| public/photos/ | 220 preserved asset photos |

Press Ctrl+S in VS Code. For HTML/UI edits refresh your browser. For business catalog and server edits, stop and restart the server. Keep catalog IDs stable to preserve existing purchases; if adding businesses, extend staff and wage arrays in matching order. Keep purchase/price display consistent with engine changes.

**Owner dashboard:** sign in with your private owner account → press your username in the header → Owner dashboard. Change starting cash for new/reset games, savings interest, loan interest and tax rates. Set a player's official cash balance, ban or unban players. Every admin action is logged. The dashboard cannot be accessed by ordinary player accounts, even if a player changes their browser's UI.

## 3. Put it worldwide (Render example)
This requires your own hosting account. Do not use a static HTML host for this project: it needs a Node server and persistent database.

1. Create a **private GitHub repository** at https://github.com/new. Example name: capital-street-online.
2. Upload the contents of this extracted project to that private repository. You can use GitHub Desktop, VS Code / Git, or the GitHub upload interface. Make sure Dockerfile, package.json, server.mjs, engine.mjs, catalog.mjs, public/ and tests.mjs are at the repository root. Do NOT upload the data folder, .env, passwords or database files. The included .gitignore helps prevent this.
3. Create a Render account at https://render.com/ and connect your private GitHub repo.
4. In the Render dashboard choose New → Web Service → your private repo → **Docker** runtime (or use Node 24 with start command `node server.mjs`).
5. Choose a **paid Web Service plan with persistent disk support**. Under service settings add a disk mounted at **/var/data**, with enough capacity for database growth. This is essential: without persistent storage, player accounts and saves can disappear on redeploy/restart.
6. Set these environment variables in the Render dashboard (not in GitHub):

| Key | Value |
|---|---|
| HOST | 0.0.0.0 |
| DATA_DIR | /var/data |
| OWNER_USERNAME | your private owner username, e.g. Muslim |
| OWNER_PASSWORD | your unique private password (10–128 characters) |

The Dockerfile sets the default HOST, PORT and DATA_DIR; Render supplies the service PORT and RENDER_EXTERNAL_URL. For a custom domain, set PUBLIC_ORIGIN to the exact https:// domain you use with no path or trailing slash. Choose only one official origin for sign-in. Health check: /health.
7. Deploy. Open the HTTPS address Render assigns (e.g. https://YOUR-SERVICE.onrender.com). Sign in as the owner, then remove BOTH OWNER_USERNAME and OWNER_PASSWORD environment variables from the hosting configuration after the first successful owner login. The owner account stays in the database; redeployment does not reset the password.
8. Send players **only the HTTPS website URL**. They make separate accounts and sign in using the same username/password on a different phone or computer.
9. Optional: buy your own domain and add it using Render's custom-domain settings; set PUBLIC_ORIGIN to that HTTPS origin.

Render documentation:
- https://render.com/docs/web-services
- https://render.com/docs/disks
- https://render.com/docs/custom-domains

### Updating your worldwide game
Edit the private project in VS Code, test it, commit and push to the private GitHub repository. Your linked web service can automatically redeploy. Preserve the disk and database; never replace production data with a test database. Export/manage backups of the database regularly via the host's storage/backup facilities. Review the host plan, bandwidth and storage costs before launch.

## 4. What is and isn't secure
- All financial actions, account saves and official ownership are server-side. A player can still change their browser's displayed HTML, but cannot use that to change the official server balance.
- The game is designed for one server instance and one SQLite persistent disk. It is a working small-community prototype, not an independently audited large-scale production game. Before a large public release, arrange a security review, stronger abuse prevention, backup/restore testing, monitoring, and password recovery/email verification.
- Usernames and net worth are visible on the in-game leaderboard. Account events are private to each signed-in account. The owner can manage account status/cash. No payment system, email verification or self-service password recovery is included.
- The server sets the Secure cookie on HTTPS, verifies same-origin POSTs, hashes passwords and session tokens, enforces roles and rate limits, and rejects arbitrary saves.
- Photo files from the earlier game are kept unchanged with source credit in the catalog. Confirm public redistribution rights or replace any unlicensed photographs before worldwide publication.
- A game reset clears the active game state after typing RESET; the account's archived activity remains available.

## 5. Test
Run `npm test` in the project directory (no dependencies to install). The tests use a temporary database and temporary accounts, never the production DB. They verify business projects/tax, bank, trading and luxury mechanics, registration, independent accounts, server-authoritative prices and balance validation, rejected cross-origin actions and non-owner admin actions, account history, banning and persistence after server restart.
