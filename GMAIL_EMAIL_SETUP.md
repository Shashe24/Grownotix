# Connect `grownotix@gmail.com` for Automatic Review Emails (~2 Minutes)

Your **Grownotix backend is already coded and live** to email every new guest review automatically from **`grownotix@gmail.com`** to the event's linked **Catering Gmail ID** — including:
- Catering Name & Catering Email
- Event Name & Event Date
- Star Rating (e.g., `★★★★★ 5/5`)
- Review Description / Comment
- Updated Event Average Rating & Total Reviews

Cloudflare Workers cannot log into Gmail SMTP directly with a password, so this uses a free **Google Apps Script Web App** running inside your **`grownotix@gmail.com`** account (zero password in code, zero third-party signup, zero cost).

---

## Step 1: Create the Gmail Sender Script (in Browser)

1. Open **[https://script.google.com](https://script.google.com)** while signed in as **`grownotix@gmail.com`**.
2. Click **New project**.
3. Delete the sample code and paste the full contents of [`backend/gmail-apps-script.gs`](backend/gmail-apps-script.gs).
4. Click the **gear icon (Project Settings)** on the left → scroll to **Script Properties** → click **Add script property**:
   - **Property:** `EMAIL_SECRET`
   - **Value:** *(generate a random key by running `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` in PowerShell, and save the exact same key)*
   - Click **Save script properties**.
5. Click **Deploy → New deployment**:
   - Type: **Web app**
   - Execute as: **Me (`grownotix@gmail.com`)**
   - Who has access: **Anyone** *(protected by your `EMAIL_SECRET`)*
   - Click **Deploy** → **Authorize access** → choose `grownotix@gmail.com` → **Allow**.
6. Copy the **Web app URL** (looks like `https://script.google.com/macros/s/.../exec`).

---

## Step 2: Save Both Secrets in Cloudflare

Paste the **Web app URL** and the exact same **`EMAIL_SECRET`** into Cloudflare Secrets (or paste **only** the Web app URL here and ask me to wire them — better to keep secrets private in PowerShell):

```powershell
cd C:\Users\shash\Documents\prinopix\backend
npx wrangler secret put EMAIL_SECRET
npx wrangler secret put GMAIL_SCRIPT_URL
```

That's it — **no redeploy needed!** Every time a guest submits a review on any QR page, **`grownotix@gmail.com`** immediately emails the linked **Catering Gmail ID** with the event name, rating, and review description.
