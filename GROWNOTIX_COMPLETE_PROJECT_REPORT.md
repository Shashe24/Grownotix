# Grownotix — Complete Project & Architecture Report

> **Platform Name:** Grownotix  
> **Tagline:** `EVENTS • MENU • REVIEWS`  
> **Architecture:** 100% Serverless (Cloudflare Workers + Static Assets + D1 + R2 + Secrets)  
> **Repository:** `https://github.com/Shashe24/Grownotix.git` (`main`)  
> **Report Generated:** 2026-12-30

---

## 1. Executive Summary (At-a-Glance Counts)

| Resource Category | Exact Count | Details |
|---|---|---|
| **Cloudflare Workers** | **2** | `grownotix-api` (backend API + guest QR pages) and `grownotix-admin` (frontend static site wrapper) |
| **Cloudflare D1 Databases** | **1** | `grownotix_db` (`0411c006-deb6-4992-937e-ea171757aec2`, binding: `DB`, size: ~94 KB) |
| **D1 Tables (Live)** | **8** | `admins`, `caterings`, `events`, `qr_codes`, `menus`, `reviews`, `custom_templates`, `app_settings` *(plus SQLite's built-in `sqlite_sequence`)* |
| **D1 Custom Indexes** | **7** | Covering dates, catering links, QR lookups, menus, reviews, and templates |
| **Cloudflare R2 Buckets** | **1** | `grownotix-uploads` (binding: `UPLOADS`) |
| **R2 Logical Folders** | **3** | `catering-logos/`, `custom-templates/`, `reviews/` |
| **Cloudflare Secrets** | **3** | `AUTH_SECRET`, `EMAIL_SECRET`, `GMAIL_SCRIPT_URL` (stored on `grownotix-api`) |
| **API / Worker Endpoints** | **38** | 7 public/guest + 3 auth/caterer + 28 admin-protected *(plus CORS `OPTIONS` preflights)* |
| **Frontend Static Files** | **18** | 4 HTML pages, 4 CSS stylesheets, 10 Vanilla JS modules |
| **Backend Worker Code** | **1 file** | `backend/src/index.js` (3,739 lines / 141.9 KB) |
| **External Integrations** | **1** | Google Apps Script webhook (Gmail notifications from `grownotix@gmail.com`) |
| **Always-On Servers Required** | **0** | 100% serverless on Cloudflare's edge |

### Current Live Database Snapshot (`grownotix_db`)

| Table | Live Row Count |
|---|---|
| `admins` | 1 |
| `caterings` | 10 |
| `events` | 8 |
| `qr_codes` | 11 |
| `menus` | 0 |
| `reviews` | 1 |
| `custom_templates` | 1 |
| `app_settings` | 1 |

---

## 2. Live URLs & Deployed Worker Versions

| Service | Worker Name | Live URL | Latest Version ID |
|---|---|---|---|
| **Landing Page** | `grownotix-admin` | `https://grownotix-admin.grownotix.workers.dev/` | `9902d45d-c601-4814-b077-f013575757de` |
| **Admin Login** | `grownotix-admin` | `https://grownotix-admin.grownotix.workers.dev/login.html` | `9902d45d-c601-4814-b077-f013575757de` |
| **Admin Dashboard** | `grownotix-admin` | `https://grownotix-admin.grownotix.workers.dev/admin.html` | `9902d45d-c601-4814-b077-f013575757de` |
| **Caterer Portal** | `grownotix-admin` | `https://grownotix-admin.grownotix.workers.dev/caterer.html` | `9902d45d-c601-4814-b077-f013575757de` |
| **Backend API** | `grownotix-api` | `https://grownotix-api.grownotix.workers.dev` | `eac565b8-755a-42dd-916d-78a805ecfbee` |
| **Health Check** | `grownotix-api` | `https://grownotix-api.grownotix.workers.dev/api/health` | `eac565b8-755a-42dd-916d-78a805ecfbee` |
| **Guest QR Page** | `grownotix-api` | `https://grownotix-api.grownotix.workers.dev/qr/{qr_id}` | `eac565b8-755a-42dd-916d-78a805ecfbee` |

---

## 3. System Architecture Diagram

```mermaid
flowchart TB
  subgraph Users["Users & Devices"]
    Admin["Admin (Laptop / Mobile)"]
    Owner["Catering Owner"]
    Guest["Event Guest (Scans QR)"]
  end

  subgraph W1["Cloudflare Worker #1: grownotix-admin (Static Assets)"]
    EdgeWrap["grownotix-admin-worker.js<br/>• /favicon.ico → 204<br/>• /dashboard.html → 302 /admin.html<br/>• /qr/* → 302 grownotix-api/qr/*"]
    Landing["index.html (Marketing Site)"]
    Login["login.html (Admin Login)"]
    AdminUI["admin.html (5-Tab Dashboard)"]
    CatererUI["caterer.html (Read-Only Portal)"]
  end

  subgraph W2["Cloudflare Worker #2: grownotix-api (Single Router)"]
    Router["API Router (38 Endpoints)<br/>CORS + PBKDF2 + HMAC-SHA256 JWT"]
    GuestRender["Guest Menu Renderer (/qr/:qr_id)<br/>Default Menu OR Custom ZIP + Bottom-Right ★ Review Pill"]
    ZipEngine["ZIP Validator & Safe Sandbox Preview"]
    EmailBridge["Async Email Notifier (ctx.waitUntil)"]
  end

  subgraph Data["Cloudflare Data & Security Layer"]
    D1[("D1 SQLite: grownotix_db<br/>8 Live Tables · 7 Indexes")]
    R2[("R2 Bucket: grownotix-uploads<br/>catering-logos/ · custom-templates/ · reviews/")]
    Secrets["Worker Secrets<br/>AUTH_SECRET · EMAIL_SECRET · GMAIL_SCRIPT_URL"]
  end

  GAS["Google Apps Script Web App<br/>(Sends Gmail review alerts)"]

  Admin --> Login --> AdminUI
  Owner --> CatererUI
  Guest --> GuestRender
  Landing --> Login

  EdgeWrap --> Landing & Login & AdminUI & CatererUI
  AdminUI -->|"HTTPS + Admin JWT (cache: no-store)"| Router
  CatererUI -->|"HTTPS + Caterer JWT (cache: no-store)"| Router
  GuestRender -->|"Same-origin POST /api/reviews"| Router

  Router --> D1
  Router --> R2
  Router --> ZipEngine --> R2
  Router --> Secrets
  Router -.-> EmailBridge -.-> GAS
```

### Cloudflare Workers Breakdown (**2 Total**)

1. **`grownotix-admin`** (`wrangler.jsonc` + `grownotix-admin-worker.js`)
   - Serves all **18 static frontend assets** directly from Cloudflare's edge (`grownotix/`).
   - Handles `/favicon.ico` (`204`), redirects legacy `/dashboard.html` → `/admin.html` (`302`), and forwards `/qr/*` → `https://grownotix-api.grownotix.workers.dev/qr/*` (`302`).
2. **`grownotix-api`** (`backend/wrangler.toml` + `backend/src/index.js`)
   - Single-worker backend router handling **38 endpoints**, authentication, D1 queries, R2 object management, `.zip` validation/preview, live guest QR HTML rendering, and async Gmail notifications.
   - Bindings: `DB` (D1 `grownotix_db`), `UPLOADS` (R2 `grownotix-uploads`), env var `ALLOWED_ORIGIN = "https://grownotix-admin.grownotix.workers.dev"`.

---

## 4. Database Architecture — Cloudflare D1 (`grownotix_db`)

### 4.1 Entity-Relationship Diagram

```mermaid
erDiagram
  ADMINS {
    int id PK
    text username UK
    text password_hash
  }

  CATERINGS {
    int id PK
    text catering_name
    text catering_phone
    text owner_name
    text owner_phone
    text catering_email
    text logo_r2_path
    text qr_id FK "Legacy nullable"
    text created_at
    text updated_at
  }

  EVENTS {
    int id PK "New: YYMMDDHHMMSS (IST)"
    int catering_id FK "ON DELETE SET NULL"
    text name
    text event_date
    text notes
    text template_id "'default' or 'custom'"
    text custom_zip_url
    int is_active
  }

  QR_CODES {
    text qr_id PK
    int catering_id FK "Locked catering"
    int active_event_id FK "ON DELETE SET NULL"
    int show_logo "0 or 1 (per QR)"
    text design_json "Per-QR style JSON"
    text created_at
  }

  MENUS {
    int id PK
    int event_id FK "UNIQUE, CASCADE"
    text menu_json
  }

  REVIEWS {
    int id PK
    int event_id FK "CASCADE"
    text customer_name
    text customer_phone
    int rating "1..5"
    text comment
    text created_at
  }

  CUSTOM_TEMPLATES {
    int id PK
    int event_id FK "CASCADE"
    text r2_path
    text uploaded_at
  }

  APP_SETTINGS {
    text key PK
    text value_json
    text updated_at
  }

  CATERINGS ||--o{ EVENTS : "has many"
  CATERINGS ||--o{ QR_CODES : "locks QR to catering"
  EVENTS ||--o{ QR_CODES : "active_event_id"
  EVENTS ||--o| MENUS : "has 1 menu"
  EVENTS ||--o{ REVIEWS : "receives many"
  EVENTS ||--o{ CUSTOM_TEMPLATES : "has optional ZIP"
```

### 4.2 All 8 Live D1 Tables

| # | Table Name | Rows (Live) | Key Purpose | Key Constraints & Design Notes |
|---|---|---|---|---|
| 1 | `admins` | 1 | Admin login accounts | `username UNIQUE`; passwords stored as salted `pbkdf2$100000$...` hashes |
| 2 | `caterings` | 10 | Catering companies | Ordered most recently created/updated first (`COALESCE(updated_at, created_at) DESC`). Stores logo R2 path (`1080×1080 px`). `owner_phone` is optional. |
| 3 | `events` | 8 | Catering events | New IDs are collision-safe 12-digit **IST timestamp IDs (`YYMMDDHHMMSS`)**. Links to `caterings(id) ON DELETE SET NULL`. |
| 4 | `qr_codes` | 11 | QR codes & per-QR design | `catering_id` **locks** each QR to its catering company (even when unassigned). Stores per-QR `show_logo` (`0/1`) and `design_json` synced across devices. |
| 5 | `menus` | 0 | Menu Builder data | One-to-one (`event_id UNIQUE`, `ON DELETE CASCADE`). Max 100 KB structured JSON `{ sections: [...] }`. |
| 6 | `reviews` | 1 | Guest reviews (D1 copy) | Private; stores optional `customer_name`, `customer_phone`, required `rating` (1–5), optional `comment`. Mirrors immediately to R2 JSON. |
| 7 | `custom_templates` | 1 | `.zip` template metadata | Tracks active R2 `.zip` key per event (`ON DELETE CASCADE`). |
| 8 | `app_settings` | 1 | Global cross-device settings | Key-value JSON table (e.g., legacy default `qr_design`). |

> **System table note:** `sqlite_sequence` is automatically created and managed by SQLite/D1 to track the highest `AUTOINCREMENT` ID per table. It is mandatory to keep and cannot be dropped.

### 4.3 All 7 Live D1 Indexes
1. `idx_events_date` on `events(event_date DESC)`
2. `idx_events_catering` on `events(catering_id)`
3. `idx_qr_codes_catering` on `qr_codes(catering_id)`
4. `idx_qr_codes_active_event` on `qr_codes(active_event_id)`
5. `idx_menus_event` on `menus(event_id)`
6. `idx_reviews_event` on `reviews(event_id, created_at DESC)`
7. `idx_custom_templates_event` on `custom_templates(event_id, uploaded_at DESC)`

---

## 5. Object Storage Architecture — Cloudflare R2 (`grownotix-uploads`)

| # | Folder Prefix | Object Path Format | Rules & Limits | Lifecycle / Deletion Rule |
|---|---|---|---|---|
| 1 | `catering-logos/` | `catering-logos/catering-{id}/{ts}-{rand}.{ext}` | Exact **`1080 × 1080 px`**, PNG/JPG/WebP, max 5 MB; served publicly with `Access-Control-Allow-Origin: *` | Old file deleted when replaced, removed, or when its catering is deleted |
| 2 | `custom-templates/` | `custom-templates/event-{id}/{ts}-{rand}.zip` | Max 15 MB compressed / 30 MB uncompressed / 250 entries; blocks `../`, `.exe`, `.php`, `.sh`, `.env`, `.pem`, etc. | Deleted when **Delete ZIP** is clicked, replaced, or when the event is deleted |
| 3 | `reviews/` | `reviews/event-{id}.json` | Rewritten after every new review (`cacheControl: no-store`). **Private** — never exposed to guests. | **PERMANENT ARCHIVE** — **never deleted** when an event is deleted (tagged `event_deleted: true` + `event_deleted_at`). Read directly by **Admin Reviews** and **Caterer Portal**. |

### `reviews/event-{id}.json` Format
```json
{
  "event_id": 261230032153,
  "event_name": "Royal Wedding Celebration",
  "event_date": "2027-02-18",
  "catering_id": 14,
  "catering_name": "Mangaluru Ghee Roast Catering",
  "updated_at": "2026-12-30T00:00:00.000Z",
  "event_deleted": false,
  "summary": {
    "total_reviews": 1,
    "average_rating": 5,
    "rating_counts": { "1": 0, "2": 0, "3": 0, "4": 0, "5": 1 }
  },
  "reviews": [
    {
      "id": 1,
      "event_id": 261230032153,
      "customer_name": "Priya",
      "customer_phone": "9876543210",
      "rating": 5,
      "comment": "Wonderful service!",
      "created_at": "2026-12-30 00:00:00"
    }
  ]
}
```

---

## 6. Complete API Inventory (**38 Endpoints** on `grownotix-api`)

### 6.1 Public & Guest Endpoints (**7**)
| # | Method | Path | Purpose |
|---|---|---|---|
| 1 | `GET` | `/` | Returns Worker metadata & admin panel link |
| 2 | `GET` | `/api/health` | Health check (`{ ok: true, service: "grownotix-api", phase: 2 }`) |
| 3 | `GET` | `/qr/:qr_id` | Renders live guest menu (default or custom `.zip` + bottom-right floating `★ Review` pill) |
| 4 | `GET` | `/api/caterings/:id/logo` | Serves catering logo from R2 with CORS `*` |
| 5 | `GET` | `/api/qr/:qr_id` | Public QR lookup & active event metadata |
| 6 | `GET` | `/api/qr/:qr_id/reviews` | Same-origin privacy stub (`{ private: true, reviews: [] }`) — never leaks reviews to guests |
| 7 | `POST` | `/api/reviews` | Submits private guest review (resolves event server-side from `qr_id`) → D1 + R2 JSON + async Gmail |

### 6.2 Authentication & Caterer Portal Endpoints (**3**)
| # | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| 8 | `POST` | `/api/admin/login` | Public | Verifies PBKDF2 password hash, issues 12h Admin JWT |
| 9 | `POST` | `/api/caterer/login` | Public | Matches catering/owner phone + catering email, issues scoped Caterer JWT |
| 10 | `GET` | `/api/caterer/dashboard` | Caterer JWT | Read-only dashboard reading active + **archived** R2 review JSON files for that catering only |

### 6.3 Admin-Protected Endpoints (**28** — Require `Authorization: Bearer <Admin JWT>`)

| Group | # | Method | Path | Purpose |
|---|---|---|---|---|
| **Session (1)** | 11 | `GET` | `/api/admin/me` | Verify active admin session |
| **Caterings (10)** | 12 | `GET` | `/api/caterings` | List caterings (most recent first) |
| | 13 | `POST` | `/api/caterings` | Create catering company |
| | 14 | `PUT` | `/api/caterings/:id` | Update catering details |
| | 15 | `DELETE` | `/api/caterings/:id` | Delete catering & R2 logo (keeps linked events) |
| | 16 | `POST` | `/api/caterings/:id/set-active-event` | Legacy event switch (enforces same-catering check `403`) |
| | 17 | `POST` | `/api/caterings/:id/logo` | Upload `1080×1080 px` logo to R2 |
| | 18 | `DELETE` | `/api/caterings/:id/logo` | Delete logo from R2 & clear DB column |
| | 19 | `GET` | `/api/catering-profile` | Legacy alias |
| | 20 | `POST` | `/api/catering-profile` | Legacy alias |
| | 21 | `PUT` | `/api/catering-profile` | Legacy alias |
| **Events (4)** | 22 | `GET` | `/api/events` | List events with catering, QR, review count & avg rating |
| | 23 | `POST` | `/api/events` | Create event (IST `YYMMDDHHMMSS` ID) + auto-create locked QR row |
| | 24 | `PUT` | `/api/events/:id` | Update event details / catering / active flag |
| | 25 | `DELETE` | `/api/events/:id` | Delete event, D1 reviews & `.zip`; **archives `reviews/event-{id}.json` permanently in R2**; unassigns QR while keeping `catering_id` locked |
| **Menus (2)** | 26 | `GET` | `/api/events/:id/menu` | Fetch event menu JSON |
| | 27 | `POST` | `/api/events/:id/menu` | Save/upsert menu JSON (max 100 KB) |
| **Custom `.zip` (3)** | 28 | `POST` | `/api/events/:id/upload-zip` | Validate & store `.zip` in R2, check `GROWNOTIX_REVIEW` hook |
| | 29 | `GET` | `/api/events/:id/custom-template` | Serve sandboxed preview HTML + bottom-right floating `★ Review` preview |
| | 30 | `DELETE` | `/api/events/:id/custom-template` | Delete `.zip` from R2 & D1, reset `template_id = 'default'` |
| **QR Codes (6)** | 31 | `GET` | `/api/qr` | List all QRs with locked catering, logo & per-QR `design_json` |
| | 32 | `POST` | `/api/qr/assign` | Assign/unassign event (**enforces same-catering lock `403`**) |
| | 33 | `PUT` | `/api/qr/design` | Legacy global default design in `app_settings` |
| | 34 | `PUT` | `/api/qr/:qr_id/design` | Save design for **one** QR code |
| | 35 | `PUT` | `/api/qr/:qr_id/logo` | Toggle center catering logo (`0`/`1`) for **one** QR code |
| | 36 | `DELETE` | `/api/qr/:qr_id` | Permanently delete QR row |
| **Reviews (2)** | 37 | `GET` | `/api/reviews` | List **ALL** reviews straight from R2 `reviews/` (active + archived deleted events) |
| | 38 | `GET` | `/api/reviews/:event_id` | Read one event's review JSON straight from R2 (works even after event deletion) |

---

## 7. Frontend Module Architecture (**18 Static Files**)

```text
grownotix/
├── index.html          + css/index.css    + js/index.js      # Public landing page
├── login.html          + css/login.css    + js/login.js      # Admin login (clean, no secrets shown)
├── caterer.html        + css/caterer.css  + js/caterer.js    # Read-only Catering Owner Portal (R2 active + archived)
└── admin.html          + css/admin.css    + js/
    ├── api.js          # API base URL, Bearer JWT, cache:'no-store', tab persistence (#hash + sessionStorage)
    ├── admin.js        # Auth check, tab restore on refresh, boot sequence
    ├── catering.js     # Catering CRUD, 1080×1080 logo upload, search, 7/page pagination, count badge, 3-dot menu
    ├── events.js       # Event CRUD, IST IDs, 3-dot action dropdown, rating pill
    ├── menu.js         # Menu Builder + .zip upload/delete/sandboxed preview + side-review badge
    ├── qr.js           # Pure-JS SimpleQR (V1-V10, EC M/H), 20×15×18×12 styles, per-QR design & logo, catering-locked assign
    └── reviews.js      # Reads all R2 review JSONs + searchable combobox dropdowns for Catering & Event
```

---

## 8. Key Implemented Features Summary

1. **Multi-Catering First Workflow:** Admin starts on **Catering Details** (recent-first sorting, search, 7/page pagination, total count badge, `1080×1080 px` R2 logo upload, 3-dot action dropdown).
2. **Events & IST Timestamp IDs:** Collision-safe 12-digit numeric `YYMMDDHHMMSS` IST Event IDs; auto-creates a linked QR code on creation.
3. **Strict Same-Catering QR Lock:** Both UI dropdown (`qr.js`) and backend (`POST /api/qr/assign`, `POST /api/caterings/:id/set-active-event`) allow assigning **only** events from that QR's own catering company — even after unassigning.
4. **Custom `.zip` Menu Experience:** Secure validation + sandboxed preview; clean guest menu with **no inline review form** — only a rounded **bottom-right floating `★ Review` pill button** (`right: 20px; bottom: 20px;`) that opens the private review panel. Designers can also opt in with `GROWNOTIX_REVIEW` (`postMessage` bridge).
5. **Modular QR Customizer (70/70 Verified Scannable):** Offline pure-JS ISO/IEC 18004 encoder (`SimpleQR`) with **20 body shapes, 15 eye frames, 18 eye balls, 12 themes**, optional `SCAN MENU` banner, per-QR D1 sync, and per-QR center logo fetched via CORS `blob:` URL at **EC Level H (30%)**.
6. **Permanent R2 Review Archive:** Every review mirrors to `reviews/event-{id}.json`. Deleting an event removes it from D1 (and deletes its `.zip`) while **permanently keeping its review JSON in R2** (`event_deleted: true`).
7. **Admin Reviews (R2 Direct + Searchable Comboboxes):** Reads **all** active + archived R2 JSON files straight from `grownotix-uploads` with custom searchable dropdown menus for both **Catering** and **Event** (typing live-filters options and reviews; picking a catering narrows the event list).
8. **Caterer Owner Portal (Read-Only):** Phone + email login scoped strictly to one `catering_id`; reads active + archived R2 reviews with `cache: "no-store"`.
9. **Tab Persistence Across Refresh:** Refreshing on **Events**, **QR Codes**, **Menu Builder**, or **Reviews** keeps you on that exact tab (via URL `#hash` + `sessionStorage`); logging out clears it so fresh logins open **Catering Details**.
10. **Official Brand Identity:** Deep Navy `#0B192C`, Emerald Green `#10B981`, Bright Cyan `#06B6D4`, Off-White `#F8F9FA`, Mint Tint `#E6F7F2`; `Montserrat`, `Plus Jakarta Sans`, `Inter`; split `Grow`+`notix` wordmark and `EVENTS • MENU • REVIEWS` tagline.

---

## 9. Security & Privacy Controls

| Control | Implementation |
|---|---|
| **Password Hashing** | Salted PBKDF2-SHA256 (`100,000` iterations) — zero plaintext passwords |
| **Authentication** | Stateless HMAC-SHA256 JWT signed with `AUTH_SECRET` (12h TTL); separate `admin` vs `caterer` role scoping |
| **CORS Policy** | Admin routes restricted strictly to `https://grownotix-admin.grownotix.workers.dev`; guest review routes also allow same-origin `/qr/:qr_id` |
| **ZIP Validation** | Blocks path traversal (`../`), absolute paths, dangerous extensions (`.exe`, `.php`, `.sh`, `.env`, `.pem`, etc.), and zip-bombs (>30 MB / >250 files) |
| **Guest Privacy** | Public review list disabled (`{ private: true, reviews: [] }`). Optional guest name/phone stored privately for Admin, Caterer Portal, R2 archive, and catering Gmail alert |
| **Secrets & Git Hygiene** | `AUTH_SECRET`, `EMAIL_SECRET`, `GMAIL_SCRIPT_URL` stored only in Cloudflare Secrets; `.gitignore` blocks `.wrangler/`, `.env`, `.dev.vars`, `seed_admin.sql`, `*.zip` |

---

## 10. Pending External Action & Companion Docs

- **Pending User Action:** Confirm `doPost(e)` from `backend/gmail-apps-script.gs` is pasted and redeployed as a new version in Google Apps Script so automated Gmail review alerts deliver to catering Gmail IDs.
- **GitHub Sync Note:** Local changes from the latest updates (same-catering QR lock, tab persistence, permanent R2 archiving, Caterer Portal archived reviews, bottom-right `★ Review` pill, Admin Reviews R2 + searchable comboboxes) are deployed live on Cloudflare and ready to push to `Shashe24/Grownotix` whenever requested.
- **Companion Guides:**
  - `PROJECT_ARCHITECTURE_AND_DATABASE_PLAN.md` — Detailed design & schema reference
  - `DATABASE_AND_R2_GUIDE.md` — Beginner-friendly D1 & R2 cheat sheet
  - `DEPLOYMENT_RUNBOOK.md` — Step-by-step Cloudflare deployment steps
  - `GMAIL_EMAIL_SETUP.md` — Google Apps Script setup instructions
