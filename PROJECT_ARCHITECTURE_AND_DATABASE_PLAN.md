# Grownotix — Complete Project Plan, Architecture & Database Guide

> **Tagline:** `EVENTS • MENU • REVIEWS`  
> **Architecture:** 100% Serverless on Cloudflare (Workers, Static Assets, D1 SQLite, R2 Storage, Secrets)  
> **Status:** Active MVP (Live & Deployed)  
> **Last Updated:** 2026-12-29

This document is the single master reference covering **everything built in Grownotix from the start**, **how every system connects**, **every database table and column**, **R2 file storage**, **API endpoints**, **security rules**, and **pending next steps**.

---

## 1. Live System URLs & Cloudflare Resources

| Component | Name / Binding | Live URL / Identifier | Purpose |
|---|---|---|---|
| **Landing Page** | `grownotix-admin` (Assets) | `https://grownotix-admin.grownotix.workers.dev/` | Public marketing site with Admin Panel link |
| **Admin Login** | `login.html` | `https://grownotix-admin.grownotix.workers.dev/login.html` | Admin authentication page |
| **Admin Panel** | `admin.html` | `https://grownotix-admin.grownotix.workers.dev/admin.html` | Manage caterings, events, menus, `.zip` designs, QR codes & reviews |
| **Legacy Redirect** | `/dashboard.html` | Redirects `302` → `/admin.html` | Keeps old bookmarks working |
| **Caterer Portal** | `caterer.html` | `https://grownotix-admin.grownotix.workers.dev/caterer.html` | Read-only portal for catering owners (phone + email login) |
| **Backend API Worker** | `grownotix-api` | `https://grownotix-api.grownotix.workers.dev` | Single Cloudflare Worker API router + Guest QR page renderer |
| **Guest QR Link** | `/qr/{qr_id}` | `https://grownotix-api.grownotix.workers.dev/qr/{qr_id}` | Live guest menu & private review submission page *(admin domain also redirects `/qr/*` here)* |
| **Health Check** | `/api/health` | `https://grownotix-api.grownotix.workers.dev/api/health` | Verifies Worker status |
| **D1 Database** | `grownotix_db` (binding: `DB`) | `0411c006-deb6-4992-937e-ea171757aec2` | Relational SQLite data |
| **R2 Bucket** | `grownotix-uploads` (binding: `UPLOADS`) | R2 Object Storage | Logos, `.zip` templates & review JSON files |
| **GitHub Repository** | `Shashe24/Grownotix` | `https://github.com/Shashe24/Grownotix.git` (`main`) | Source control |

---

## 2. High-Level Architecture Diagram

```mermaid
flowchart LR
  subgraph Users["Users"]
    Admin["Admin (Phone / Laptop)"]
    Caterer["Catering Owner"]
    Guest["Event Guest (Scans QR)"]
  end

  subgraph Frontend["grownotix-admin (Static Assets Worker)"]
    Landing["index.html"]
    Login["login.html"]
    AdminUI["admin.html"]
    CatererUI["caterer.html"]
  end

  subgraph Backend["grownotix-api (Cloudflare Worker)"]
    Router["Single API Router & Auth"]
    QrPage["Guest QR Page Renderer (/qr/:qr_id)"]
    ZipEngine["ZIP Validator & Review Bridge"]
  end

  subgraph Storage["Cloudflare Data Layer"]
    D1[("D1 SQLite: grownotix_db")]
    R2[("R2 Bucket: grownotix-uploads")]
    Secrets["Secrets: AUTH_SECRET, EMAIL_SECRET, GMAIL_SCRIPT_URL"]
  end

  Email["Google Apps Script (Gmail Alerts)"]

  Admin --> Login --> AdminUI
  Caterer --> CatererUI
  Guest --> QrPage
  Landing --> Login

  AdminUI -->|"HTTPS + Bearer JWT"| Router
  CatererUI -->|"HTTPS + Caterer JWT"| Router
  QrPage -->|"Same-origin POST /api/reviews"| Router

  Router --> D1
  Router --> R2
  Router --> ZipEngine
  ZipEngine --> R2
  Router --> Secrets
  Router -.->|"ctx.waitUntil (async)"| Email
```

**Why serverless matters:** Nothing runs 24/7 on a laptop or VPS. Everything executes on Cloudflare's edge only when a request arrives, keeping costs on the free tier while syncing across every device.

---

## 3. Complete History — What We Have Built From the Start

| Phase / Milestone | What Was Built |
|---|---|
| **1. Initial Foundation** | Built serverless Cloudflare Worker (`grownotix-api`) with single router, D1 SQLite schema (`schema.sql`), R2 storage binding (`UPLOADS`), PBKDF2-SHA256 admin login, JWT auth middleware, and strict origin-only CORS. |
| **2. Landing Page & Separate Asset Structure** | Integrated the Grownotix marketing landing page (`index.html`) with Admin Panel button. Renamed `dashboard.html` → `admin.html` (with 302 redirect). Separated CSS and JS per page (`index.*`, `login.*`, `admin.*`, `caterer.*`). |
| **3. Multi-Catering Management** | Added **Catering Details** as the starting admin screen: catering name, phone, owner name, optional owner phone, and Gmail ID. Added exact **`1080 × 1080 px` logo upload** stored in R2 (`catering-logos/`). Added search bar, **7-per-page pagination**, total count badge (`X Caterings` / `X of Y`), **most-recently-created/updated first** ordering, and 3-dot dropdown actions (`Events`, `Edit`, `Delete`). |
| **4. Events CRUD & Event-Specific QR Links** | Linked caterings → events (`1 catering → many events`). Each new event automatically generates its own QR code row and live `/qr/{qr_id}` link. Switched new Event IDs to collision-safe **12-digit IST timestamp IDs (`YYMMDDHHMMSS`)** while preserving legacy IDs `#5–#9`. Upgraded Events table with Deep Navy header, Emerald accent line, hover tints, status dots, rating pills, and 3-dot dropdown (`Menu`, `Reviews`, `Edit`, `Deactivate/Activate`, `Delete`). |
| **5. Menu Builder** | Per-event menu editor with sections (e.g., Starters, Main, Dessert) and items (name, description, price). Stored as structured JSON in D1 `menus.menu_json`. |
| **6. Custom `.zip` Template Upload & Safe Preview** | Upload `.zip` packages (HTML, CSS, JS, images, fonts) with strict security checks (blocks path traversal `../`, `.exe`, `.php`, `.env`, etc., 15 MB compressed / 30 MB uncompressed / 250-entry zip-bomb guard). Stores `.zip` in R2 (`custom-templates/`), shows sandboxed iframe preview in Admin Panel, and adds **Delete ZIP** to remove files everywhere (R2 + D1 + reset `template_id` to `'default'`). |
| **7. Auto-Linked Review Bridge for Custom `.zip`s** | Detects `GROWNOTIX_REVIEW` inside uploaded `.zip` HTML/JS without modifying the original `.zip` in R2: **Mode A (`custom_bridge`)** connects the designer's own form via `postMessage`; **Mode B (`auto_linked`)** injects Grownotix's private review form automatically below the custom menu. Admin Panel displays status badge + copyable snippet. |
| **8. Modular QR Code Customizer & Center Logo** | Built pure-JS ISO/IEC 18004 encoder (`SimpleQR`, Versions 1–10, Byte mode, EC Level **M** default / **H 30%** with logo). **20 body shapes**, **15 eye frame shapes**, **18 eye ball shapes**, **12 color themes**, and optional `SCAN MENU` banner. Fixed canvas `cutInner` path leak and darkened inner eye colors — **70/70 styles verified scannable** via headless Chrome + `jsQR`. Split QR tab into **left QR cards grid + right sticky customizer panel**. Every QR stores its **own** `design_json` and `show_logo` flag in D1 (no global overwrite). Added per-QR catering logo overlay fetched via CORS `blob:` URL (fixes 24h non-CORS cache collision). |
| **9. Cross-Device Sync** | Moved QR design and logo toggle out of `localStorage` into D1 (`qr_codes.design_json`, `qr_codes.show_logo`, `app_settings`) and added `cache: "no-store"` in `apiFetch()` so phone and laptop always show identical state. |
| **10. R2 JSON Review Storage & Guest Privacy** | Every guest review saves to D1 `reviews` **and** rewrites `reviews/event-{id}.json` in R2. Admin Reviews and Caterer Portal read directly from R2 JSON. **Guest privacy:** removed public review list & summary from guest pages (`GET /api/qr/:qr_id/reviews` returns `{ private: true, reviews: [] }`). Added optional **`customer_name`** and **`customer_phone`** fields stored privately in D1, R2 JSON, Admin, Caterer Portal, and Gmail alerts — without displaying the word `(optional)` on the guest form. |
| **11. Caterer Owner Portal (Read-Only)** | Separate login page (`caterer.html`) where catering owners sign in using their **phone number** (catering phone or owner phone) + **catering email**. Scoped strictly to their single `catering_id` and reads reviews directly from R2 JSON. |
| **12. Gmail Review Email Notifications** | Integrated async `ctx.waitUntil` webhook call to Google Apps Script (`GMAIL_SCRIPT_URL` + `EMAIL_SECRET` secrets) to email review details (event, rating, comment, customer name/phone) to the linked catering Gmail ID. |
| **13. Official Grownotix Brand Identity** | Applied official palette (`#0B192C` Deep Navy, `#10B981` Emerald Green, `#06B6D4` Bright Cyan, `#F8F9FA` Off-White, `#E6F7F2` Mint Tint), typography (`Montserrat`, `Plus Jakarta Sans`, `Inter`), split `Grow`+`notix` wordmark, SVG favicons, tagline `EVENTS • MENU • REVIEWS`, and `Grownotix Navy` default QR theme across every page and backend template. |
| **14. Documentation & GitHub** | Created `DATABASE_AND_R2_GUIDE.md`, `DEPLOYMENT_RUNBOOK.md`, `GMAIL_EMAIL_SETUP.md`, `.gitignore`, installed Git for Windows, and pushed clean codebase to `Shashe24/Grownotix`. |
| **15. Same-Catering QR Assignment Lock** | Added `qr_codes.catering_id` (backfilled all 6 live QR rows). QR `Assigned Event` dropdown now lists **only events from that QR's catering company**. Backend `POST /api/qr/assign` and `POST /api/caterings/:id/set-active-event` enforce the lock (`403` on cross-catering attempts) and preserve `catering_id` even when a QR is unassigned. |

---

## 4. Complete Project File Structure

```text
prinopix/
├── wrangler.jsonc                          # Frontend Worker config (grownotix-admin)
├── grownotix-admin-worker.js               # Static asset server + /qr/* & /dashboard.html redirects
├── .gitignore                              # Excludes secrets, .wrangler/, .env, seed_admin.sql, *.zip
│
├── grownotix/                              # Frontend static site (separate CSS & JS per page)
│   ├── index.html                          # Public Grownotix landing page
│   ├── login.html                          # Admin login page (no sensitive info exposed)
│   ├── admin.html                          # Admin dashboard (Caterings, Events, Menu, QR, Reviews)
│   ├── caterer.html                        # Read-only Catering Owner Portal
│   ├── css/
│   │   ├── index.css                       # Landing page styles
│   │   ├── login.css                       # Login page styles
│   │   ├── admin.css                       # Admin dashboard styles (including QR split layout)
│   │   └── caterer.css                     # Caterer portal styles
│   └── js/
│       ├── api.js                          # API base URL, Bearer token, cache:'no-store' fetch helper
│       ├── index.js                        # Landing page interactions & demo QR
│       ├── login.js                        # Admin login form logic
│       ├── admin.js                        # Admin auth bootstrap, tabs & shared state
│       ├── catering.js                     # Catering CRUD, 1080×1080 logo upload, search, pagination
│       ├── events.js                       # Event CRUD, IST Event IDs, 3-dot action dropdown
│       ├── menu.js                         # Menu Builder & custom .zip upload/delete/preview
│       ├── qr.js                           # SimpleQR encoder, 70 styles, per-QR design & logo toggle
│       ├── reviews.js                      # Admin Reviews viewer (reads R2 JSON summary + rows)
│       └── caterer.js                      # Caterer portal login & dashboard loader
│
├── backend/                                # Backend API Worker (grownotix-api)
│   ├── wrangler.toml                       # Worker config, ALLOWED_ORIGIN, D1 (DB), R2 (UPLOADS)
│   ├── schema.sql                          # Canonical Cloudflare D1 SQLite schema & indexes
│   ├── create-admin.mjs                    # CLI helper to hash admin password (PBKDF2-SHA256)
│   ├── gmail-apps-script.gs                # Google Apps Script template for Gmail review emails
│   └── src/
│       └── index.js                        # Complete single-worker router, API, ZIP engine & QR renderer
│
└── Docs/
    ├── PROJECT_ARCHITECTURE_AND_DATABASE_PLAN.md  # This master document
    ├── DATABASE_AND_R2_GUIDE.md                   # Beginner-friendly D1 & R2 reference
    ├── DEPLOYMENT_RUNBOOK.md                      # Step-by-step Cloudflare deployment guide
    └── GMAIL_EMAIL_SETUP.md                       # Gmail Apps Script setup instructions
```

---

## 5. Database Design — Cloudflare D1 (`grownotix_db`)

### 5.1 Entity-Relationship Diagram (How Every Table Links)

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
    text logo_r2_path "R2: catering-logos/..."
    text qr_id FK "Legacy (nullable)"
    text created_at
    text updated_at
  }

  EVENTS {
    int id PK "New: YYMMDDHHMMSS (IST)"
    int catering_id FK "Nullable, ON DELETE SET NULL"
    text name
    text event_date "YYYY-MM-DD"
    text notes
    text template_id "'default' or 'custom'"
    text custom_zip_url "R2: custom-templates/..."
    int is_active "0 or 1"
  }

  QR_CODES {
    text qr_id PK "e.g. qr-47wvngyn"
    int catering_id FK "Locked catering, ON DELETE SET NULL"
    int active_event_id FK "Nullable, ON DELETE SET NULL"
    int show_logo "0 or 1 (per QR)"
    text design_json "Per-QR style JSON"
    text created_at
  }

  MENUS {
    int id PK
    int event_id FK "Unique, ON DELETE CASCADE"
    text menu_json "JSON sections & items"
  }

  REVIEWS {
    int id PK
    int event_id FK "ON DELETE CASCADE"
    text customer_name "Optional ('' if blank)"
    text customer_phone "Optional ('' if blank)"
    int rating "1..5"
    text comment
    text created_at
  }

  CUSTOM_TEMPLATES {
    int id PK
    int event_id FK "ON DELETE CASCADE"
    text r2_path "R2: custom-templates/..."
    text uploaded_at
  }

  APP_SETTINGS {
    text key PK "e.g. qr_design"
    text value_json
    text updated_at
  }

  CATERINGS ||--o{ EVENTS : "owns (1 to many)"
  CATERINGS ||--o{ QR_CODES : "locks QR to catering"
  EVENTS ||--o{ QR_CODES : "active_event_id"
  EVENTS ||--o| MENUS : "has 1 menu"
  EVENTS ||--o{ REVIEWS : "collects many"
  EVENTS ||--o{ CUSTOM_TEMPLATES : "has optional ZIP"
  QR_CODES ||--o{ CATERINGS : "legacy qr_id"
```

### 5.2 Complete Table-by-Table Reference

#### 1. `admins` — Admin Login Accounts
- **Purpose:** Authenticates administrators logging into `admin.html`.
- **Columns:**
  - `id` (`INTEGER PK AUTOINCREMENT`)
  - `username` (`TEXT UNIQUE NOT NULL`)
  - `password_hash` (`TEXT NOT NULL`) — stored as `pbkdf2$100000$<salt_hex>$<hash_hex>`, **never plaintext**.

#### 2. `caterings` — Catering Companies
- **Purpose:** Master list of catering businesses. Displayed **most recently created/updated first** (`ORDER BY COALESCE(updated_at, created_at) DESC, id DESC`).
- **Columns:**
  - `id` (`INTEGER PK AUTOINCREMENT`)
  - `catering_name` (`TEXT NOT NULL`)
  - `catering_phone` (`TEXT NOT NULL`) — used for Caterer Portal login
  - `owner_name` (`TEXT NOT NULL`)
  - `owner_phone` (`TEXT NOT NULL DEFAULT ''`) — optional; also accepted for Caterer Portal login
  - `catering_email` (`TEXT NOT NULL`) — receives Gmail review emails & used for Caterer Portal login
  - `logo_r2_path` (`TEXT`) — R2 object path for the `1080 × 1080 px` logo (`NULL` if none)
  - `qr_id` (`TEXT FK → qr_codes.qr_id ON DELETE SET NULL`) — *legacy column kept for compatibility; new workflow assigns a QR per event*
  - `created_at` (`TEXT DEFAULT datetime('now')`)
  - `updated_at` (`TEXT DEFAULT datetime('now')`)

#### 3. `events` — Catering Events
- **Purpose:** Individual events under a catering company (e.g., Wedding, Birthday, Reception).
- **Columns:**
  - `id` (`INTEGER PK`) — **New events** receive a collision-safe 12-digit numeric **IST timestamp ID (`YYMMDDHHMMSS`)** generated by `generateTimestampEventId(env)` (retries `+1` up to 20 times on same-second collisions). Existing legacy rows `#5–#9` stay unchanged so live QR URLs never break.
  - `catering_id` (`INTEGER FK → caterings.id ON DELETE SET NULL`) — optional link to the catering company.
  - `name` (`TEXT NOT NULL`)
  - `event_date` (`TEXT NOT NULL`) — `YYYY-MM-DD`
  - `notes` (`TEXT NOT NULL DEFAULT ''`) — venue / extra notes
  - `template_id` (`TEXT NOT NULL DEFAULT 'default'`) — `'default'` (Menu Builder) or `'custom'` (uploaded `.zip`)
  - `custom_zip_url` (`TEXT`) — active R2 `.zip` path (`NULL` if none)
  - `is_active` (`INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))`) — `1` live / `0` inactive

#### 4. `qr_codes` — Reusable Dynamic QR Codes & Per-QR Styling
- **Purpose:** Maps permanent `/qr/{qr_id}` links to an active event, and syncs each QR code's unique visual design across devices.
- **Columns:**
  - `qr_id` (`TEXT PK`) — format `qr-<random>` (3–48 chars: letters, numbers, `-`, `_`)
  - `catering_id` (`INTEGER FK → caterings.id ON DELETE SET NULL`) — **locks this QR code to its catering company** (preserved even if unassigned, so it can never be reassigned to another catering's event)
  - `active_event_id` (`INTEGER FK → events.id ON DELETE SET NULL`) — which event currently opens when scanned
  - `show_logo` (`INTEGER NOT NULL DEFAULT 0 CHECK (show_logo IN (0,1))`) — `1` renders the linked catering's logo in the center using EC Level H (30%); `0` hides it (EC Level M)
  - `design_json` (`TEXT`) — per-QR JSON `{ bodyShape, eyeFrameShape, eyeBallShape, colorId, showFrame }`
  - `created_at` (`TEXT DEFAULT datetime('now')`)

#### 5. `menus` — Event Menus (Menu Builder)
- **Purpose:** Holds the structured menu for each event (one-to-one with `events`).
- **Columns:**
  - `id` (`INTEGER PK AUTOINCREMENT`)
  - `event_id` (`INTEGER UNIQUE NOT NULL FK → events.id ON DELETE CASCADE`)
  - `menu_json` (`TEXT NOT NULL DEFAULT '{"sections":[]}'`) — max 100 KB JSON `{ sections: [{ title, items: [{ name, description, price }] }] }`

#### 6. `reviews` — Private Guest Reviews (SQLite Copy + Source for R2 Sync)
- **Purpose:** Stores every review submitted via `POST /api/reviews`. **Never exposed back to guests.**
- **Columns:**
  - `id` (`INTEGER PK AUTOINCREMENT`)
  - `event_id` (`INTEGER NOT NULL FK → events.id ON DELETE CASCADE`)
  - `customer_name` (`TEXT NOT NULL DEFAULT ''`) — optional
  - `customer_phone` (`TEXT NOT NULL DEFAULT ''`) — optional
  - `rating` (`INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5)`) — required
  - `comment` (`TEXT NOT NULL DEFAULT ''`) — optional, max 1000 chars
  - `created_at` (`TEXT DEFAULT datetime('now')`)

#### 7. `custom_templates` — Custom `.zip` Template Metadata
- **Purpose:** Records uploaded `.zip` file locations in R2 for each event.
- **Columns:**
  - `id` (`INTEGER PK AUTOINCREMENT`)
  - `event_id` (`INTEGER NOT NULL FK → events.id ON DELETE CASCADE`)
  - `r2_path` (`TEXT NOT NULL`) — exact key in R2 `grownotix-uploads`
  - `uploaded_at` (`TEXT DEFAULT datetime('now')`)

#### 8. `app_settings` — Cross-Device Platform Settings
- **Purpose:** Small key-value JSON store synced across devices.
- **Columns:**
  - `key` (`TEXT PK`) — e.g., `qr_design` (legacy global default)
  - `value_json` (`TEXT NOT NULL`)
  - `updated_at` (`TEXT DEFAULT datetime('now')`)

#### 9. `catering_profile` — Legacy / Unused
- Kept from the initial single-catering prototype before multi-catering (`caterings`) was introduced. Not used in active workflows.

### 5.3 Database Indexes
- `idx_events_date` on `events(event_date DESC)`
- `idx_events_catering` on `events(catering_id)`
- `idx_qr_codes_catering` on `qr_codes(catering_id)`
- `idx_qr_codes_active_event` on `qr_codes(active_event_id)`
- `idx_menus_event` on `menus(event_id)`
- `idx_reviews_event` on `reviews(event_id, created_at DESC)`
- `idx_custom_templates_event` on `custom_templates(event_id, uploaded_at DESC)`

### 5.4 Delete & Cleanup Behavior (What Happens When Something Is Deleted)

| Deleted Entity | D1 Behavior | R2 Behavior |
|---|---|---|
| **Catering** | Deletes row in `caterings`. Linked `events.catering_id` is set to `NULL` (**events are kept**). | Deletes catering logo from `catering-logos/`. |
| **Event** | Batched cleanup: sets `qr_codes.active_event_id = NULL` (**physical QR stays alive & locked to its catering**), deletes `menus`, `reviews`, `custom_templates`, and `events` rows (hidden from the Admin Panel). | Deletes all `.zip` files for that event. **Keeps `reviews/event-{id}.json` permanently in R2** (archived with `event_deleted: true`). **Caterer Portal** still displays archived reviews for that catering from R2. |
| **Custom `.zip`** | Deletes `custom_templates` rows; resets `events.template_id = 'default'` & `events.custom_zip_url = NULL`. | Deletes `.zip` from `custom-templates/`. |
| **Catering Logo** | Sets `caterings.logo_r2_path = NULL`. | Deletes image from `catering-logos/`. |
| **QR Code** | Deletes row from `qr_codes`. Event itself remains untouched. | — |

---

## 6. Object Storage Design — Cloudflare R2 (`grownotix-uploads`)

| Folder Prefix | Key Format | Limits / Validation | Public / CORS | Used For |
|---|---|---|---|---|
| `catering-logos/` | `catering-logos/catering-{id}/{timestamp}-{rand}.{ext}` | Exact **`1080 × 1080 px`**, PNG/JPG/WebP, max 5 MB | Public `GET /api/caterings/:id/logo` with `Access-Control-Allow-Origin: *` | Admin table, Catering Details, Caterer Portal, guest menu header & QR center logo |
| `custom-templates/` | `custom-templates/event-{id}/{timestamp}-{rand}.zip` | Max 15 MB compressed, 30 MB uncompressed, 250 files; blocks `../`, `.exe`, `.php`, `.env`, etc. | Served only via Worker (`preview` / `/qr/:qr_id`) | Custom event menu websites |
| `reviews/` | `reviews/event-{id}.json` | Rewritten after every new review; **kept permanently even if event is deleted** | **Private** (never exposed to guests) | Direct read source for Admin Reviews & Caterer Portal; permanent archive in R2 |

### R2 Review JSON Schema (`reviews/event-{event_id}.json`)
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

---

## 7. Complete API Endpoint Reference (`grownotix-api`)

### Public & Guest Endpoints
| Method | Endpoint | Auth | What It Does | Data Touched |
|---|---|---|---|---|
| `GET` | `/` | Public | Service metadata JSON | — |
| `GET` | `/api/health` | Public | Health check `{ ok: true }` | — |
| `GET` | `/qr/:qr_id` | Public HTML | Renders live guest menu (default or custom `.zip`) + private review form | D1 `qr_codes`, `events`, `caterings`, `menus`, `custom_templates`; R2 `custom-templates/` |
| `GET` | `/api/caterings/:id/logo` | Public (CORS `*`) | Serves catering logo image | D1 `caterings`; R2 `catering-logos/` |
| `GET` | `/api/qr/:qr_id` | Public | Returns QR lookup & linked event metadata | D1 `qr_codes`, `events` |
| `GET` | `/api/qr/:qr_id/reviews` | Public (Same-Origin) | Returns `{ private: true, reviews: [] }` (never leaks guest reviews) | D1 `qr_codes` |
| `POST` | `/api/reviews` | Public (Same-Origin) | Saves guest review (resolves `event_id` server-side from `qr_id`) + writes R2 JSON + triggers Gmail webhook | D1 `qr_codes`, `events`, `caterings`, `reviews`; R2 `reviews/`; Gmail Script |

### Authentication & Caterer Portal Endpoints
| Method | Endpoint | Auth | What It Does | Data Touched |
|---|---|---|---|---|
| `POST` | `/api/admin/login` | Public | Verifies PBKDF2 hash, issues 12h Admin JWT | D1 `admins` |
| `GET` | `/api/admin/me` | Admin JWT | Verifies current admin session | — |
| `POST` | `/api/caterer/login` | Public | Matches phone (`catering_phone` or `owner_phone`) + `catering_email`, issues scoped Caterer JWT | D1 `caterings` |
| `GET` | `/api/caterer/dashboard` | Caterer JWT | Returns catering info, linked events, summary & reviews from R2 JSON (read-only) | D1 `caterings`, `events`; R2 `reviews/` |

### Admin-Protected Endpoints (Require `Authorization: Bearer <Admin JWT>`)
| Group | Method | Endpoint | What It Does |
|---|---|---|---|
| **Caterings** | `GET` | `/api/caterings` | List caterings (most recent first) |
| | `POST` | `/api/caterings` | Create catering company |
| | `PUT` | `/api/caterings/:id` | Update catering details & refresh `updated_at` |
| | `DELETE` | `/api/caterings/:id` | Delete catering & its R2 logo (keeps linked events) |
| | `POST` | `/api/caterings/:id/logo` | Upload `1080 × 1080 px` logo to R2 (deletes old file) |
| | `DELETE` | `/api/caterings/:id/logo` | Delete logo from R2 & clear `logo_r2_path` |
| | `POST` | `/api/caterings/:id/set-active-event` | Legacy helper to switch active event on catering's QR |
| | `GET/POST/PUT` | `/api/catering-profile` | Legacy compatibility alias |
| **Events** | `GET` | `/api/events` | List all events with linked catering info, QR & review count |
| | `POST` | `/api/events` | Create event with IST `YYMMDDHHMMSS` ID + auto-create QR row |
| | `PUT` | `/api/events/:id` | Update event details / catering link / active flag |
| | `DELETE` | `/api/events/:id` | Delete event, menu, reviews, `.zip` & R2 JSON (unassigns QR) |
| **Menu Builder** | `GET` | `/api/events/:id/menu` | Fetch event menu JSON |
| | `POST` | `/api/events/:id/menu` | Save/upsert menu JSON (max 100 KB) |
| **Custom `.zip`** | `POST` | `/api/events/:id/upload-zip` | Validate `.zip`, save to R2, detect `GROWNOTIX_REVIEW` |
| | `GET` | `/api/events/:id/custom-template` | Render safe sandboxed HTML preview + bridge status |
| | `DELETE` | `/api/events/:id/custom-template` | Delete `.zip` from R2 & D1, reset `template_id='default'` |
| **QR Codes** | `GET` | `/api/qr` | List all QR codes with linked event, catering, logo & `design_json` |
| | `POST` | `/api/qr/assign` | Create or reassign a QR code's `active_event_id` |
| | `PUT` | `/api/qr/design` | Save legacy global default design in `app_settings` |
| | `PUT` | `/api/qr/:qr_id/design` | Save **per-QR** `design_json` |
| | `PUT` | `/api/qr/:qr_id/logo` | Toggle **per-QR** `show_logo` (`0`/`1`) |
| | `DELETE` | `/api/qr/:qr_id` | Delete QR code record |
| **Reviews** | `GET` | `/api/reviews/:event_id` | Read event reviews & rating summary directly from R2 JSON |

---

## 8. How Key Workflows Connect End-to-End

### Workflow A — Catering → Event → Auto QR
1. Admin creates a Catering in **Catering Details** (`caterings` row + optional `1080 × 1080` logo in `catering-logos/`).
2. Admin creates an Event in **Events** and selects that Catering.
3. Worker generates a 12-digit **IST timestamp Event ID (`YYMMDDHHMMSS`)** and inserts into `events`.
4. Worker automatically creates a matching QR row in `qr_codes` pointing to that `event_id`.
5. Event now has a permanent scannable URL: `https://grownotix-api.grownotix.workers.dev/qr/{qr_id}`.

### Workflow B — Menu Content (Default vs. Custom `.zip`)
- **Default (`template_id = 'default'`):** Guest page renders the structured menu from `menus.menu_json` + built-in private review section.
- **Custom `.zip` (`template_id = 'custom'`):** Original `.zip` in R2 stays untouched. Worker checks its HTML/JS for the marker `GROWNOTIX_REVIEW`:
  - **Found (`custom_bridge`):** Keeps designer HTML intact and wires its custom review UI to Grownotix via `postMessage`.
  - **Not Found (`auto_linked`):** Automatically injects Grownotix's private review section at the bottom of the served page.

### Workflow C — QR Customization & Scannability Rules
- Rendered purely client-side using `SimpleQR` (ISO/IEC 18004, Byte mode, Versions 1–10).
- **Split UI:** Left shows all QR cards; right shows sticky **Customize QR Design** panel that edits **only** the selected QR card (`PUT /api/qr/:qr_id/design`).
- **Logo Overlay:** Per-QR button toggles `show_logo` (`PUT /api/qr/:qr_id/logo`). Fetches logo with `mode: "cors"` + `?cors=1` into a `blob:` URL and upgrades error correction to **EC Level H (30%)** so codes remain scannable.
- **Brand Contrast Rule:** High-contrast dark modules/eyes (default **Deep Navy `#0B192C`** on **Off-White `#F8F9FA`**).

### Workflow D — Guest Review → Private Storage & Email
1. Guest scans QR → views menu → submits rating (1–5), optional comment, name & phone *(no `(optional)` label shown)*.
2. Guest browser sends `POST /api/reviews` with `{ qr_id, rating, comment, customer_name, customer_phone }`.
3. Worker resolves `active_event_id` server-side from `qr_codes` (guests never spoof `event_id`).
4. Saves row to D1 `reviews` → rebuilds & uploads `reviews/event-{id}.json` to R2 → fires async Gmail notification via `GMAIL_SCRIPT_URL`.
5. Guest sees **confirmation only** (never sees other guests' reviews).
6. Admin (**Reviews** tab) & Catering Owner (**Caterer Portal**) read directly from R2 JSON.

---

## 9. Security & Privacy Controls

| Area | Control Implemented |
|---|---|
| **Admin Passwords** | Salted PBKDF2-SHA256 (`100,000` iterations). Never stored in plaintext. |
| **Session Auth** | Stateless HMAC-SHA256 JWTs signed with Cloudflare Secret `AUTH_SECRET` (12-hour TTL). Separate role scoping for `admin` vs `caterer`. |
| **Secrets** | `AUTH_SECRET`, `EMAIL_SECRET`, `GMAIL_SCRIPT_URL` stored in Cloudflare Secrets — never in code or Git. |
| **CORS** | Admin endpoints accept **only** `env.ALLOWED_ORIGIN` (`https://grownotix-admin.grownotix.workers.dev`). Guest review endpoints also accept same-origin `/qr/:qr_id`. |
| **ZIP Security** | Blocks path traversal (`../`), absolute paths, dangerous extensions (`.exe`, `.php`, `.sh`, `.env`, `.pem`, etc.), and zip-bombs (>30 MB uncompressed or >250 files). Previews run inside sandboxed iframes. |
| **Guest Privacy** | Public review list endpoint disabled (`{ private: true, reviews: [] }`). Guest name & phone visible only to Admin, linked Caterer Portal, and catering Gmail alert. |
| **Git Hygiene** | `.gitignore` blocks `.wrangler/`, `.dev.vars`, `.env`, `seed_admin.sql`, `node_modules/`, and raw `.zip`/image uploads. |

---

## 10. Official Grownotix Brand Guidelines

| Token | Value | Usage |
|---|---|---|
| **Deep Navy** | `#0B192C` | Headings, `"Grow"`, logo mark, QR codes, dark topbars |
| **Emerald Green** | `#10B981` | `"notix"`, primary CTA buttons, active indicators |
| **Bright Cyan** | `#06B6D4` | Secondary accents & interactive highlights |
| **Off-White** | `#F8F9FA` | Page backgrounds, cards, QR backgrounds |
| **Mint Tint** | `#E6F7F2` | Soft card tints, table hover, subtle shading |
| **Fonts** | `Montserrat` (700/500), `Plus Jakarta Sans` (600/700), `Inter` (400/500/600) | Wordmark/tagline, headings/buttons, body/menus/forms |

---

## 11. Pending / Planned Next Steps

1. **Gmail Apps Script `doPost(e)` Redeploy *(User Action)***
   - Ensure `backend/gmail-apps-script.gs` (containing `doPost(e)`) is pasted into Google Apps Script and redeployed as a **new version** so automated Gmail review notifications send successfully.
