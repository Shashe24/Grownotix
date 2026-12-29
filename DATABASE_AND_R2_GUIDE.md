# Grownotix — Database (D1) & Storage (R2) Guide

This guide explains **everything stored in your Cloudflare account** for Grownotix in simple language — every D1 table, every column, every R2 folder, and how they work together.

---

## 1. Big Picture: D1 vs R2

| Service | Name in Cloudflare | What it stores | Think of it like… |
|---|---|---|---|
| **Cloudflare D1** | `grownotix_db` (`0411c006-deb6-4992-937e-ea171757aec2`) | Structured rows (admins, caterings, events, QR settings, menus, reviews) | **Smart Excel sheets** linked together |
| **Cloudflare R2** | `grownotix-uploads` | Actual files (logos, `.zip` templates, review `.json` files) | **Cloud Google Drive** for your app |
| **Cloudflare Secrets** | On `grownotix-api` | Private keys (`AUTH_SECRET`, `EMAIL_SECRET`, `GMAIL_SCRIPT_URL`) | **Locked password safe** |

---

## 2. How the Tables Connect

```mermaid
erDiagram
  caterings ||--o{ events : "has many"
  events ||--o{ qr_codes : "linked to"
  events ||--o| menus : "has one"
  events ||--o{ reviews : "receives many"
  events ||--o{ custom_templates : "can have"
```

- **1 Catering** → can have **many Events**
- **1 Event** → gets its own **QR Code**, **Menu**, **Reviews**, and optional **Custom `.zip` Template**
- **1 Event** → also has its own **JSON file** in R2 (`reviews/event-{id}.json`)

---

## 3. All Cloudflare D1 Tables (`grownotix_db`)

### 1) `admins` — Admin Login Accounts
Stores who can log in to `admin.html`.

| Column | Type | What it does |
|---|---|---|
| `id` | INTEGER | Unique admin number (1, 2, …) |
| `username` | TEXT | Admin login username (unique, e.g. `admin`) |
| `password_hash` | TEXT | Safely scrambled password (`pbkdf2$100000$...`). Plain passwords are **never** stored. |

---

### 2) `caterings` — Catering Companies
Stores every catering business you add in **Catering Details**. Sorted most recently created/updated first.

| Column | Type | What it does |
|---|---|---|
| `id` | INTEGER | Unique catering ID (1, 2, 3, …) |
| `catering_name` | TEXT | Business name (required) |
| `catering_phone` | TEXT | Business phone (required; used for Caterer Portal login) |
| `owner_name` | TEXT | Owner's name (required) |
| `owner_phone` | TEXT | Owner's phone (optional; also works for Caterer Portal login) |
| `catering_email` | TEXT | Business Gmail/email (required; receives review emails & used for Caterer Portal login) |
| `logo_r2_path` | TEXT | Path to the **1080 × 1080 px** logo file in R2 (or `NULL` if no logo uploaded) |
| `qr_id` | TEXT | *Legacy column (unused — kept `NULL` because every event now has its own QR code)* |
| `created_at` | TEXT | Date/time created (UTC) |
| `updated_at` | TEXT | Date/time last updated (UTC) — used to put the latest catering at the **top** |

---

### 3) `events` — Catering Events
Stores every event created in the **Events** tab.

| Column | Type | What it does |
|---|---|---|
| `id` | INTEGER | Unique Event ID. **New events** use IST date/time format **`YYMMDDHHMMSS`** (e.g. `261229220611`). *(Older events keep `5–9` so their live links don't break.)* |
| `catering_id` | INTEGER | Links this event to a row in `caterings.id` (becomes `NULL` if that catering is deleted — the event itself is NOT deleted) |
| `name` | TEXT | Event name (e.g. `Wedding`, `Birthday`) |
| `event_date` | TEXT | Event date in `YYYY-MM-DD` format |
| `notes` | TEXT | Venue / extra notes |
| `template_id` | TEXT | `'default'` (uses Menu Builder) or `'custom'` (uses uploaded `.zip`) |
| `custom_zip_url` | TEXT | R2 path of the active `.zip` file (or `NULL` if none) |
| `is_active` | INTEGER | `1` = Active/Online, `0` = Inactive/Hidden |

---

### 4) `qr_codes` — QR Codes & Per-QR Design Settings
Stores every QR code, which event it opens, its **own custom design**, and whether its **catering logo** sits in the center.

| Column | Type | What it does |
|---|---|---|
| `qr_id` | TEXT | Unique short code used in `/qr/{qr_id}` (e.g. `qr-47wvngyn`) |
| `catering_id` | INTEGER | Locks this QR code to its catering company (`caterings.id`) — even when unassigned, it can **only** be assigned to events from this same catering |
| `active_event_id` | INTEGER | Which event (`events.id`) this QR opens (`NULL` if unassigned) |
| `show_logo` | INTEGER | `1` = Show catering logo in center of **this** QR (uses 30% High Error Recovery), `0` = No logo |
| `design_json` | TEXT | JSON storing **this QR's own** design: `bodyShape`, `eyeFrameShape`, `eyeBallShape`, `colorId`, `showFrame` |
| `created_at` | TEXT | Date/time created (UTC) |

> **Why it syncs across devices:** Because `show_logo` and `design_json` live in D1 (not just browser memory), changes made on your phone appear identically on your laptop.

---

### 5) `menus` — Event Menus (Menu Builder)
Stores the sections and food items built in **Menu Builder** (one row per event).

| Column | Type | What it does |
|---|---|---|
| `id` | INTEGER | Unique menu row ID |
| `event_id` | INTEGER | Linked event (`events.id`, unique — 1 menu per event) |
| `menu_json` | TEXT | JSON containing all sections & items (name, description, price) |

---

### 6) `reviews` — Private Guest Reviews
Stores every review submitted by guests. **Guests can NEVER see other guests' reviews** — only Admin and the linked Caterer Portal can read them.

| Column | Type | What it does |
|---|---|---|
| `id` | INTEGER | Unique review ID |
| `event_id` | INTEGER | Which event (`events.id`) was reviewed |
| `customer_name` | TEXT | Guest's name (optional; blank `''` if skipped) |
| `customer_phone` | TEXT | Guest's phone number (optional; blank `''` if skipped) |
| `rating` | INTEGER | Star rating from `1` to `5` (required) |
| `comment` | TEXT | Guest's written feedback (optional, max 1000 chars) |
| `created_at` | TEXT | Date/time submitted (UTC) |

---

### 7) `custom_templates` — Uploaded `.zip` Template Records
Tracks which `.zip` file in R2 belongs to which event.

| Column | Type | What it does |
|---|---|---|
| `id` | INTEGER | Unique template record ID |
| `event_id` | INTEGER | Linked event (`events.id`) |
| `r2_path` | TEXT | Exact file path inside R2 bucket `grownotix-uploads` |
| `uploaded_at` | TEXT | Date/time uploaded (UTC) |

---

### 8) `app_settings` — Global Platform Settings
Small key-value table for shared app-wide settings synced across devices.

| Column | Type | What it does |
|---|---|---|
| `key` | TEXT | Setting name (e.g. `qr_design` legacy default) |
| `value_json` | TEXT | JSON value |
| `updated_at` | TEXT | Last updated timestamp (UTC) |

---

### 9) `catering_profile` — *(Legacy / Unused)*
Old single-catering table kept from the very first version before multi-catering (`caterings`) was added. You do not need to touch it.

---

## 4. Cloudflare R2 Storage (`grownotix-uploads`)

Inside your R2 bucket **`grownotix-uploads`**, files are organized into **3 clean folders**:

### 📁 `catering-logos/`
- **Example path:** `catering-logos/catering-3/1798473237243-06d27fa20cbf.jpg`
- **What's inside:** Exact **`1080 × 1080 px`** PNG, JPG, or WebP catering logos (max 5 MB).
- **Used in:** Admin table, Catering Details preview, Caterer Portal, guest menu header, and QR code center logo.
- **Cleanup:** Replacing or deleting a logo automatically deletes the old file from R2.

### 📁 `custom-templates/`
- **Example path:** `custom-templates/event-7/1798479999000-a1b2c3d4e5f6.zip`
- **What's inside:** Validated custom HTML/CSS/JS/image `.zip` menu designs (max 15 MB; `.exe`, `.php`, `../` blocked).
- **Review handling:** Your original `.zip` stays untouched in R2. When served, Grownotix automatically checks for `GROWNOTIX_REVIEW` — if present, it connects the designer's form; if missing, it automatically adds a private review section below the menu.
- **Cleanup:** Clicking **Delete ZIP** (or replacing it, or deleting the event) automatically deletes the `.zip` from R2.

### 📁 `reviews/`
- **Example path:** `reviews/event-7.json`
- **What's inside:** One formatted `.json` file per event containing all reviews, ratings summary, and any optional customer name & phone number:

```json
{
  "event_id": 7,
  "event_name": "Wedding",
  "event_date": "2026-12-30",
  "catering_id": 3,
  "catering_name": "Dhanu catering",
  "updated_at": "2026-12-29T16:40:00.000Z",
  "summary": {
    "total_reviews": 1,
    "average_rating": 5,
    "rating_counts": { "1": 0, "2": 0, "3": 0, "4": 0, "5": 1 }
  },
  "reviews": [
    {
      "id": 12,
      "event_id": 7,
      "customer_name": "Priya",
      "customer_phone": "9876543210",
      "rating": 5,
      "comment": "Amazing food!",
      "created_at": "2026-12-29 16:40:00"
    }
  ]
}
```
- **Where it's read:** The **Caterer Portal** and **Admin Reviews** tab read directly from these R2 JSON files.
- **Privacy:** Guests **never** read this file — they only write to it via `POST /api/reviews`.
- **Permanent archive:** Deleting an event removes it from D1 (so it no longer shows in the Admin Panel), **but keeps `reviews/event-{id}.json` permanently in R2** (marked with `"event_deleted": true`). The **Caterer Portal** also reads these archived R2 JSON files for that catering so owners never lose their review history.

---

## 5. Quick Cheat Sheet: What Updates When You Do Something

| Action | D1 Database (`grownotix_db`) | R2 Storage (`grownotix-uploads`) |
|---|---|---|
| **Add / Edit Catering** | Inserts/updates row in `caterings` | — |
| **Upload Catering Logo** | Saves path in `caterings.logo_r2_path` | Uploads to `catering-logos/...` (deletes old file) |
| **Remove Catering Logo** | Sets `caterings.logo_r2_path = NULL` | Deletes file from `catering-logos/` |
| **Create Event** | Inserts row in `events` (`YYMMDDHHMMSS` ID) + auto-creates row in `qr_codes` | — |
| **Save Menu** | Inserts/updates `menus.menu_json` | — |
| **Upload Custom `.zip`** | Replaces `custom_templates` row; sets `events.template_id = 'custom'` | Uploads to `custom-templates/...zip` (deletes old `.zip`) |
| **Delete Custom `.zip`** | Deletes `custom_templates` rows; resets `events.template_id = 'default'` | Deletes `.zip` from `custom-templates/` |
| **Customize One QR Design** | Updates `qr_codes.design_json` for that `qr_id` only | — |
| **Toggle Catering Logo on One QR** | Updates `qr_codes.show_logo` (`0` or `1`) for that `qr_id` only | — |
| **Guest Submits Review** | Inserts row in `reviews` (with optional name & phone) | Rewrites `reviews/event-{id}.json` |
| **Delete Event** | Deletes event, its menu, reviews & template rows (unassigns QR, keeps QR locked to catering) | Deletes its `.zip` from `custom-templates/` (**keeps `reviews/event-{id}.json` permanently**) |
| **Delete Catering** | Deletes catering row (keeps linked events, sets `events.catering_id = NULL`) | Deletes its logo from `catering-logos/` |
