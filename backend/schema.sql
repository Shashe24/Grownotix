-- Grownotix Dynamic QR Catering Admin Panel — Phase 1 Database Schema (Cloudflare D1 / SQLite)
-- Run locally:  npx wrangler d1 execute grownotix_db --local --file=./schema.sql
-- Run remotely: npx wrangler d1 execute grownotix_db --remote --file=./schema.sql

PRAGMA foreign_keys = ON;

-- 1. Admin users (passwords stored as salted PBKDF2-SHA256 hashes, NEVER plaintext)
--    Format: pbkdf2$100000$<salt_hex>$<hash_hex>
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL
);

-- 2. Catering events (each optionally linked to a catering business)
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  catering_id INTEGER REFERENCES caterings(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  event_date TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  template_id TEXT NOT NULL DEFAULT 'default',
  custom_zip_url TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

-- 3. Permanent reusable QR codes mapped to an optional active event
CREATE TABLE IF NOT EXISTS qr_codes (
  qr_id TEXT PRIMARY KEY,
  catering_id INTEGER REFERENCES caterings(id) ON DELETE SET NULL,
  active_event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
  show_logo INTEGER NOT NULL DEFAULT 0 CHECK (show_logo IN (0, 1)),
  design_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3b. Global platform settings synced across all devices (e.g. qr_design)
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 4. Event menus stored as structured JSON (one active menu document per event)
CREATE TABLE IF NOT EXISTS menus (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,
  menu_json TEXT NOT NULL DEFAULT '{"sections":[]}'
);

-- 5. Guest reviews linked to an event (private — guests cannot see other guests' reviews)
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 6. Metadata for uploaded custom template .zip archives stored in R2
CREATE TABLE IF NOT EXISTS custom_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  r2_path TEXT NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Helpful indexes
CREATE INDEX IF NOT EXISTS idx_events_date ON events(event_date DESC);
CREATE INDEX IF NOT EXISTS idx_qr_codes_catering ON qr_codes(catering_id);
CREATE INDEX IF NOT EXISTS idx_qr_codes_active_event ON qr_codes(active_event_id);
CREATE INDEX IF NOT EXISTS idx_menus_event ON menus(event_id);
CREATE INDEX IF NOT EXISTS idx_reviews_event ON reviews(event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_custom_templates_event ON custom_templates(event_id, uploaded_at DESC);

-- 7. Catering businesses (one catering -> one permanent reusable QR code -> many events)
CREATE TABLE IF NOT EXISTS caterings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  catering_name TEXT NOT NULL,
  catering_phone TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  owner_phone TEXT NOT NULL DEFAULT '',
  catering_email TEXT NOT NULL,
  logo_r2_path TEXT,
  qr_id TEXT REFERENCES qr_codes(qr_id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_events_catering ON events(catering_id);
