# Beginner Deployment Runbook — Grownotix Admin Panel (Phase 1)

This guide walks you through putting the **Grownotix Admin Panel** live on Cloudflare **step by step**, assuming zero coding knowledge.

Everything runs on Cloudflare's free tier (R2 may ask for a payment method on file, though normal usage stays free).

---

## Step 1: Prepare Your Computer & Cloudflare Account

1. Create a free account at [https://dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up).
2. Install **Node.js (LTS version)** from [https://nodejs.org](https://nodejs.org) using the default options.
3. Open PowerShell (Windows) or Terminal (Mac) inside this project folder (`prinopix`).
4. Go into the `backend` folder and verify Wrangler works:
   ```bash
   cd backend
   npx wrangler --version
   ```
   *(If prompted "Ok to proceed? (y)", type `y` and press Enter.)*
5. Log in to your Cloudflare account:
   ```bash
   npx wrangler login
   ```
   Your browser will open. Click **Allow**, then return to your terminal.

---

## Step 2: Create the Database (Cloudflare D1)

1. Run inside `backend/`:
   ```bash
   npx wrangler d1 create grownotix_db
   ```
2. Copy the printed `database_id` value (looks like `12345678-abcd-ef01-2345-6789abcdef01`).
3. Open `backend/wrangler.toml` in Notepad (or any text editor), replace `REPLACE_WITH_YOUR_D1_DATABASE_ID` with that ID, and save.
4. Create all 6 Grownotix database tables on Cloudflare:
   ```bash
   npx wrangler d1 execute grownotix_db --remote --file=./schema.sql
   ```

---

## Step 3: Create File Storage (Cloudflare R2)

1. Inside `backend/`, run:
   ```bash
   npx wrangler r2 bucket create grownotix-uploads
   ```
   *(If R2 asks to be enabled first, open Cloudflare Dashboard → **R2 Object Storage**, click **Enable R2**, then re-run this command.)*

---

## Step 4: Set Your Secret Signing Key (Cloudflare Secrets)

1. Generate a strong random secret and copy it:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. Save it securely in Cloudflare Secrets (never put it in `wrangler.toml`):
   ```bash
   npx wrangler secret put AUTH_SECRET
   ```
   Paste the 64-character secret when prompted and press Enter.

---

## Step 5: Create Your First Grownotix Admin Account

Passwords are stored as salted `PBKDF2-SHA256` hashes—never plain text.

1. Generate a password hash (replace `YOUR_STRONG_PASSWORD`):
   ```bash
   node -e "const c=require('crypto');const s=c.randomBytes(16);const h=c.pbkdf2Sync('YOUR_STRONG_PASSWORD',s,100000,32,'sha256');console.log('pbkdf2$100000$'+s.toString('hex')+'$'+h.toString('hex'));"
   ```
2. Copy the printed hash (starts with `pbkdf2$100000$...`).
3. Insert your admin account into D1 (**use single quotes** around the hash so PowerShell doesn't strip `$` characters):
   ```bash
   npx wrangler d1 execute grownotix_db --remote --command "INSERT INTO admins (username, password_hash) VALUES ('admin', 'PASTE_HASH_HERE');"
   ```

---

## Step 6: Deploy the Grownotix Backend Worker

1. Still inside `backend/`, run:
   ```bash
   npx wrangler deploy
   ```
2. Copy the printed Worker URL (for example: `https://grownotix-api.yourname.workers.dev`).
3. Test it in your browser by opening:
   ```
   https://grownotix-api.yourname.workers.dev/api/health
   ```
   You should see: `{"ok":true,"service":"grownotix-api","phase":1}`.

---

## Step 7: Connect & Deploy the Grownotix Admin Frontend (Cloudflare Pages)

1. Open `grownotix-admin/js/api.js` in Notepad/text editor.
2. Replace `DEFAULT_API_BASE_URL` on line 9 with your real Worker URL from Step 6 (no trailing slash):
   ```javascript
   const DEFAULT_API_BASE_URL = "https://grownotix-api.yourname.workers.dev";
   ```
   Save the file.
3. Go back to the root project folder and deploy `grownotix-admin` to Cloudflare Pages:
   ```bash
   cd ..
   npx wrangler pages deploy grownotix-admin --project-name grownotix-admin
   ```
4. Copy the printed Pages URL (for example: `https://grownotix-admin.pages.dev`).
   *(Alternative: drag and drop the `grownotix-admin` folder into Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Upload assets**.)*

---

## Step 8: Lock Down CORS to Your Grownotix Admin URL

1. Open `backend/wrangler.toml`.
2. Update `ALLOWED_ORIGIN` to match your exact Pages URL from Step 7 (no trailing slash):
   ```toml
   [vars]
   ALLOWED_ORIGIN = "https://grownotix-admin.pages.dev"
   ```
3. Re-deploy the Worker so the CORS rule takes effect:
   ```bash
   cd backend
   npx wrangler deploy
   ```

---

## Step 9: Sign In & Smoke Test

1. Visit `https://grownotix-admin.pages.dev/login.html`.
2. Sign in with the username and password from Step 5.
3. Verify each tab:
   - **Events:** Create a test event, edit it, toggle Active/Inactive.
   - **Menu Builder:** Select the event, add a section + item, click **Save Menu**.
   - **Custom Design (.zip):** Optionally upload a small `.zip` with `index.html` and check the sandboxed preview.
   - **QR Codes:** Generate a permanent QR code, assign/unassign an event, test **Download PNG** and **Print Card**.
   - **Reviews:** Select the event (shows `0 reviews` until Phase 2 guest review submission is built).

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Could not reach the API...` on login | Verify `DEFAULT_API_BASE_URL` in `grownotix-admin/js/api.js` (or expand **Backend API Settings** on `login.html`). Confirm `ALLOWED_ORIGIN` in `backend/wrangler.toml` matches your exact Pages URL with no trailing slash, then re-run `npx wrangler deploy`. |
| `Server auth secret is not configured` | Run `npx wrangler secret put AUTH_SECRET` inside `backend/` and paste a 32+ character random string. |
| `Invalid username or password` | Confirm the admin row exists with `npx wrangler d1 execute grownotix_db --remote --command "SELECT id, username FROM admins;"`. Always wrap the PBKDF2 hash in single quotes so `$` characters aren't expanded by PowerShell. |
| Custom ZIP rejected | Only `.zip` files up to 15 MB with safe web assets (`.html`, `.css`, `.js`, `.json`, images, fonts) are allowed. Archives containing `../`, `\`, `.exe`, `.php`, `.sh`, `.env`, or encrypted entries are blocked automatically. |
