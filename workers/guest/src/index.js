/**
 * Grownotix Worker #3 — grownotix-guest
 * Public ultra-fast guest QR menu renderer + public R2 media serving
 * (catering logos, event OG preview images, menu item photos).
 * Zero secrets required — isolated from heavy admin/ZIP uploads.
 * Includes safe edge caching for guest QR HTML pages.
 */

const MAX_MENU_BYTES = 100 * 1024;
const MAX_ZIP_BYTES = 15 * 1024 * 1024;
const MAX_ZIP_UNCOMPRESSED_BYTES = 30 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 250;
const MAX_PREVIEW_ASSET_BYTES = 2 * 1024 * 1024;
const MAX_PREVIEW_HTML_BYTES = 1024 * 1024;
const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const REQUIRED_LOGO_DIM = 1080;

const ALLOWED_ZIP_EXTENSIONS = new Set([
  ".html", ".htm", ".css", ".js", ".json",
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico",
  ".woff", ".woff2", ".ttf", ".eot", ".otf",
  ".txt", ".map",
]);

const BLOCKED_EXTENSIONS = new Set([
  ".exe", ".dll", ".so", ".dylib", ".com", ".msi", ".bat", ".cmd", ".ps1", ".vbs", ".hta",
  ".sh", ".bash", ".zsh", ".php", ".phtml", ".php3", ".php4", ".php5", ".phar",
  ".py", ".pyc", ".rb", ".pl", ".cgi", ".jsp", ".asp", ".aspx", ".jar", ".war", ".class",
  ".scr", ".pif", ".lnk", ".svgz", ".htaccess", ".htpasswd", ".env", ".pem", ".key",
]);

const MIME_BY_EXT = {
  ".html": "text/html", ".htm": "text/html", ".css": "text/css",
  ".js": "application/javascript", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".eot": "application/vnd.ms-fontobject", ".otf": "font/otf",
};

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });
const lenientDecoder = new TextDecoder("utf-8");


export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method.toUpperCase();

    if (method === "GET" && (path === "/" || path === "/api/health")) {
      return jsonResponse({ ok: true, service: "grownotix-guest" }, 200);
    }

    // Public guest QR menu page (edge-cached for 30s for instant wedding/event bursts)
    const guestPageMatch = path.match(/^\/qr\/([^/]+)$/);
    if (method === "GET" && guestPageMatch) {
      try {
        const qrId = decodeURIComponent(guestPageMatch[1]);
        const cache = typeof caches !== "undefined" ? caches.default : null;
        const bypass = url.searchParams.has("nc");
        const cacheKey = cache ? new Request(url.origin + path, { method: "GET" }) : null;
        if (cache && cacheKey && !bypass) {
          const hit = await cache.match(cacheKey);
          if (hit) return hit;
        }
        const origOrigin = request.headers.get("X-Original-Origin") || url.origin;
        const resp = await handleGuestQrPage(qrId, env, origOrigin);
        if (cache && cacheKey && !bypass && resp.status === 200) {
          const cachedResp = new Response(resp.body, resp);
          cachedResp.headers.set("Cache-Control", "public, max-age=0, s-maxage=30, stale-while-revalidate=60");
          ctx.waitUntil(cache.put(cacheKey, cachedResp.clone()).catch(() => {}));
          return cachedResp;
        }
        return resp;
      } catch (err) {
        console.error("grownotix-guest QR error:", err);
        return htmlResponse(renderStatusPage("Something Went Wrong", "Please ask the catering team for assistance.", "#b42318"), 500);
      }
    }

    // Public catering logo serve
    const logoMatch = path.match(/^\/api\/caterings\/(\d+)\/logo$/);
    if (method === "GET" && logoMatch) {
      return await handleGetCateringLogo(parsePositiveInt(logoMatch[1]), env);
    }

    // Public event OG preview image serve
    const ogMatch = path.match(/^\/api\/events\/(\d+)\/preview-image$/);
    if (method === "GET" && ogMatch) {
      return await handleGetEventPreviewImage(parsePositiveInt(ogMatch[1]), env);
    }

    // Public menu item image serve
    const dishMatch = path.match(/^\/api\/menu-item-images\/(\d+)\/([a-zA-Z0-9._-]+)$/);
    if (method === "GET" && dishMatch) {
      return await handleGetMenuItemImage(parsePositiveInt(dishMatch[1]), dishMatch[2], env);
    }

    return jsonResponse({ error: "Not found on grownotix-guest" }, 404);
  },
};

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}


function htmlResponse(html, status = 200, extraHeaders = {}) {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...extraHeaders,
    },
  });
}


function parsePositiveInt(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}


function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}


function isValidQrId(qrId) {
  return typeof qrId === "string" && /^[a-zA-Z0-9_-]{3,48}$/.test(qrId);
}


function buildEventPreviewUrl(eventId, updatedAt) {
  return `/api/events/${eventId}/preview-image?v=${encodeURIComponent(updatedAt || "")}`;
}


function getExtension(filename) {
  const base = filename.split("/").pop() || "";
  const idx = base.lastIndexOf(".");
  if (idx === -1) return "";
  return base.slice(idx).toLowerCase();
}


function inspectZipArchive(bytes) {
  if (bytes.length < 22) {
    return { ok: false, error: "File is too small to be a valid ZIP archive." };
  }

  // Must start with Local File Header signature (PK\x03\x04) or empty EOCD (PK\x05\x06)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const firstSig = view.getUint32(0, true);
  if (firstSig !== 0x04034b50 && firstSig !== 0x06054b50) {
    return { ok: false, error: "File signature is not a valid ZIP archive." };
  }

  // Locate End of Central Directory (EOCD) record scanning backwards
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 22 - 65535);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === bytes.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    return { ok: false, error: "Could not locate ZIP End of Central Directory." };
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    return { ok: false, error: "ZIP64 archives are not supported." };
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    return { ok: false, error: `Archive exceeds maximum of ${MAX_ZIP_ENTRIES} entries.` };
  }
  if (cdOffset + cdSize > bytes.length) {
    return { ok: false, error: "Corrupted ZIP central directory bounds." };
  }

  let cursor = cdOffset;
  let totalUncompressed = 0;
  const entries = [];
  const files = [];

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) {
      return { ok: false, error: "Corrupted ZIP central directory entry." };
    }

    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const externalAttrs = view.getUint32(cursor + 38, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    if (cursor + 46 + nameLen + extraLen + commentLen > bytes.length) {
      return { ok: false, error: "Truncated ZIP entry metadata." };
    }

    if ((flags & 0x0001) !== 0) {
      return { ok: false, error: "Encrypted ZIP archives are not allowed." };
    }

    const unixFileType = (externalAttrs >>> 16) & 0o170000;
    if (unixFileType === 0o120000) {
      return { ok: false, error: "Symbolic links inside ZIP archives are not allowed." };
    }

    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      return { ok: false, error: "ZIP64 entries are not supported." };
    }

    let rawName;
    try {
      rawName = textDecoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    } catch {
      return { ok: false, error: "Archive contains invalid UTF-8 filenames." };
    }

    cursor += 46 + nameLen + extraLen + commentLen;

    const pathCheck = validateZipEntryPath(rawName);
    if (!pathCheck.ok) {
      return { ok: false, error: `${pathCheck.error} ("${rawName}")` };
    }

    if (pathCheck.isDirectory) {
      continue;
    }

    // Ignore harmless macOS metadata files after path safety validation
    const isMacMeta = rawName.startsWith("__MACOSX/") || rawName.endsWith("/.DS_Store") || rawName === ".DS_Store";
    if (!isMacMeta) {
      const extCheck = validateZipFileExtension(pathCheck.normalized);
      if (!extCheck.ok) {
        return { ok: false, error: `${extCheck.error} ("${pathCheck.normalized}")` };
      }
    }

    totalUncompressed += uncompSize;
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      return { ok: false, error: "Uncompressed archive size exceeds the 30 MB limit." };
    }

    if (!isMacMeta) {
      entries.push({
        name: pathCheck.normalized,
        ext: getExtension(pathCheck.normalized),
        method,
        compSize,
        uncompSize,
        localHeaderOffset,
      });
      files.push({ name: pathCheck.normalized, size: uncompSize });
    }
  }

  if (entries.length === 0) {
    return { ok: false, error: "ZIP archive contains no usable files." };
  }

  return { ok: true, entries, files };
}


function validateZipEntryPath(rawName) {
  if (!rawName || typeof rawName !== "string") {
    return { ok: false, error: "Empty entry path" };
  }
  if (/[\x00-\x1f\x7f]/.test(rawName)) {
    return { ok: false, error: "Control character or null byte in filename" };
  }
  if (rawName.includes("\\")) {
    return { ok: false, error: "Backslashes are not allowed in archive paths" };
  }
  if (rawName.startsWith("/") || /^[a-zA-Z]:/.test(rawName)) {
    return { ok: false, error: "Absolute paths are not allowed" };
  }

  const isDirectory = rawName.endsWith("/");
  const trimmed = isDirectory ? rawName.slice(0, -1) : rawName;
  const segments = trimmed.split("/");

  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      return { ok: false, error: "Path traversal or invalid segment detected" };
    }
  }

  return { ok: true, isDirectory, normalized: segments.join("/") };
}


function validateZipFileExtension(normalizedPath) {
  const base = (normalizedPath.split("/").pop() || "").toLowerCase();
  if (!base.includes(".")) {
    return { ok: false, error: "Files without an extension are not allowed" };
  }

  const dotParts = base.split(".");
  // Block hidden dotfiles like .env, .htaccess
  if (dotParts[0] === "" && dotParts.length === 2) {
    return { ok: false, error: "Hidden configuration files are not allowed" };
  }

  const finalExt = `.${dotParts[dotParts.length - 1]}`;
  if (BLOCKED_EXTENSIONS.has(finalExt)) {
    return { ok: false, error: `Blocked dangerous file type (${finalExt})` };
  }
  if (!ALLOWED_ZIP_EXTENSIONS.has(finalExt)) {
    return { ok: false, error: `Unsupported file extension (${finalExt})` };
  }

  // Block double-extension tricks like evil.php.html or app.exe.js
  for (let i = 1; i < dotParts.length - 1; i++) {
    const innerExt = `.${dotParts[i]}`;
    if (BLOCKED_EXTENSIONS.has(innerExt)) {
      return { ok: false, error: `Suspicious double extension containing ${innerExt}` };
    }
  }

  return { ok: true };
}


async function extractZipEntryBytes(zipBytes, entry) {
  if (entry.uncompSize > MAX_PREVIEW_ASSET_BYTES) return null;
  if (entry.method !== 0 && entry.method !== 8) return null;

  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const off = entry.localHeaderOffset;
  if (off + 30 > zipBytes.length || view.getUint32(off, true) !== 0x04034b50) {
    return null;
  }

  const nameLen = view.getUint16(off + 26, true);
  const extraLen = view.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compSize;
  if (dataEnd > zipBytes.length) return null;

  const slice = zipBytes.subarray(dataStart, dataEnd);
  if (entry.method === 0) {
    return slice;
  }

  // Method 8: raw DEFLATE using Web Streams DecompressionStream
  try {
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(slice);
    writer.close();

    const reader = ds.readable.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_PREVIEW_ASSET_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }

    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}


function resolveRelativeZipPath(baseFile, target) {
  if (!target || /^(https?:|data:|blob:|mailto:|tel:|#|\/\/)/i.test(target.trim())) {
    return null;
  }
  const clean = target.trim().split("?")[0].split("#")[0];
  if (!clean || clean.includes("\\")) return null;

  const baseParts = baseFile.includes("/") ? baseFile.split("/").slice(0, -1) : [];
  const rawParts = clean.startsWith("/") ? clean.slice(1).split("/") : [...baseParts, ...clean.split("/")];
  const resolved = [];
  for (const part of rawParts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolved.length === 0) return null;
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join("/");
}


async function buildSafePreviewHtml(zipBytes, entries) {
  // Prefer root index.html, then nested index.html, then any .html file
  const htmlEntry =
    entries.find((e) => e.name.toLowerCase() === "index.html") ||
    entries.find((e) => e.name.toLowerCase().endsWith("/index.html")) ||
    entries.find((e) => e.ext === ".html" || e.ext === ".htm");

  if (!htmlEntry || htmlEntry.uncompSize > MAX_PREVIEW_HTML_BYTES) {
    return "";
  }

  const rawHtmlBytes = await extractZipEntryBytes(zipBytes, htmlEntry);
  if (!rawHtmlBytes) return "";

  let html = lenientDecoder.decode(rawHtmlBytes);
  const entryMap = new Map(entries.map((e) => [e.name, e]));

  // Cache extracted text/data-URI assets for inlining inside the sandboxed preview iframe
  const assetCache = new Map();
  async function getAssetDataUri(path) {
    if (assetCache.has(path)) return assetCache.get(path);
    const entry = entryMap.get(path);
    if (!entry) return null;
    const mime = MIME_BY_EXT[entry.ext];
    if (!mime) return null;
    const data = await extractZipEntryBytes(zipBytes, entry);
    if (!data) return null;
    const uri = `data:${mime};base64,${bytesToBase64(data)}`;
    assetCache.set(path, uri);
    return uri;
  }

  // Inline local <link rel="stylesheet" href="..."> tags
  const linkRegex = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi;
  const linkMatches = [...html.matchAll(linkRegex)];
  for (const m of linkMatches) {
    if (!/rel=["']?stylesheet["']?/i.test(m[0])) continue;
    const target = resolveRelativeZipPath(htmlEntry.name, m[1]);
    const cssEntry = target && entryMap.get(target);
    if (!cssEntry || cssEntry.ext !== ".css") continue;
    const cssBytes = await extractZipEntryBytes(zipBytes, cssEntry);
    if (!cssBytes) continue;
    let cssText = lenientDecoder.decode(cssBytes);
    // Inline url(...) inside CSS safely
    const urlMatches = [...cssText.matchAll(/url\(["']?([^"')]+)["']?\)/gi)];
    for (const um of urlMatches) {
      const assetPath = resolveRelativeZipPath(cssEntry.name, um[1]);
      if (!assetPath) continue;
      const uri = await getAssetDataUri(assetPath);
      if (uri) cssText = cssText.replace(um[0], `url("${uri}")`);
    }
    html = html.replace(m[0], `<style>\n${cssText.replace(/<\/style/gi, "<\\/style")}\n</style>`);
  }

  // Inline local <script src="..."> tags
  const scriptRegex = /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>/gi;
  const scriptMatches = [...html.matchAll(scriptRegex)];
  for (const m of scriptMatches) {
    const target = resolveRelativeZipPath(htmlEntry.name, m[1]);
    const jsEntry = target && entryMap.get(target);
    if (!jsEntry || jsEntry.ext !== ".js") continue;
    const jsBytes = await extractZipEntryBytes(zipBytes, jsEntry);
    if (!jsBytes) continue;
    const jsText = lenientDecoder.decode(jsBytes).replace(/<\/script/gi, "<\\/script");
    html = html.replace(m[0], `<script>\n${jsText}\n</script>`);
  }

  // Inline local <img src="..."> attributes as data URIs
  const imgRegex = /(<img\b[^>]*\bsrc=["'])([^"']+)(["'])/gi;
  const imgMatches = [...html.matchAll(imgRegex)];
  for (const m of imgMatches) {
    const target = resolveRelativeZipPath(htmlEntry.name, m[2]);
    if (!target) continue;
    const uri = await getAssetDataUri(target);
    if (uri) html = html.replace(m[0], `${m[1]}${uri}${m[3]}`);
  }

  // Prepend strict sandbox CSP inside preview document (blocks network exfiltration)
  const cspMeta =
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline' data:; font-src data:; script-src 'unsafe-inline';">`;

  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (match) => `${match}\n${cspMeta}`);
  } else {
    html = `<!doctype html><html><head><meta charset="utf-8">${cspMeta}</head><body>${html}</body></html>`;
  }

  return html;
}


function escapeHtmlServer(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}


function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}


function formatGuestDate(dateStr) {
  if (!dateStr) return "";
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}


async function fetchEventReviewBundle(env, eventId) {
  const { results } = await env.DB.prepare(
    `SELECT id, customer_name, customer_phone, rating, comment, created_at
     FROM reviews
     WHERE event_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT 100`
  )
    .bind(eventId)
    .all();

  const reviews = results || [];
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;

  for (const r of reviews) {
    const rating = Number(r.rating);
    if (rating >= 1 && rating <= 5) {
      counts[rating] += 1;
      sum += rating;
    }
  }

  const totalRow = await env.DB.prepare(
    "SELECT COUNT(*) AS total, ROUND(AVG(rating), 2) AS avg_rating FROM reviews WHERE event_id = ?"
  )
    .bind(eventId)
    .first();

  const total = Number(totalRow?.total) || 0;
  const average = total > 0 ? Number(totalRow?.avg_rating) || Math.round((sum / Math.max(1, reviews.length)) * 100) / 100 : 0;

  return {
    summary: {
      total_reviews: total,
      average_rating: average,
      rating_counts: counts,
    },
    reviews,
  };
}


function detectCustomReviewHook(html) {
  const hasCustomHook = typeof html === "string" && html.includes("GROWNOTIX_REVIEW");
  if (hasCustomHook) {
    return {
      has_custom_hook: true,
      mode: "custom_bridge",
      injected_section: false,
      message: "Custom review box detected and connected to Grownotix (D1 + R2 JSON + email).",
    };
  }
  return {
    has_custom_hook: false,
    mode: "side_drawer",
    injected_section: false,
    message: "No review box found — Grownotix added a bottom-right Review floating button that opens the private review panel.",
  };
}


function injectAutoReviewSection(html) {
  if (!html || typeof html !== "string") return html;
  // Lightweight bottom-right floating Review button + slide-over drawer preview for Admin Panel iframe
  // (No inline review form is injected onto the menu itself.)
  const snippet = `
<!-- Grownotix Floating Review Button Preview -->
<button type="button" id="gx-prev-fab" aria-label="Open Review" style="position:fixed;right:20px;bottom:20px;z-index:2147483000;display:inline-flex;align-items:center;gap:8px;padding:12px 20px;border:none;border-radius:999px;background:#0B192C;color:#F8F9FA;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;font-weight:700;letter-spacing:0.02em;cursor:pointer;box-shadow:0 10px 26px rgba(11,25,44,0.34);">
  <span style="color:#10B981;font-size:16px;line-height:1;">★</span>
  <span>Review</span>
</button>
<div id="gx-prev-overlay" style="position:fixed;inset:0;z-index:2147483001;background:rgba(11,25,44,0.52);display:none;align-items:stretch;justify-content:flex-end;">
  <div style="width:min(380px,100%);height:100%;overflow-y:auto;background:#F8F9FA;color:#0B192C;padding:22px 20px 28px;box-sizing:border-box;box-shadow:-8px 0 32px rgba(11,25,44,0.26);font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
      <div>
        <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;color:#10B981;text-transform:uppercase;">Preview Mode</div>
        <h3 style="margin:2px 0 0;font-size:18px;font-weight:700;color:#0B192C;">Guest Review Panel</h3>
      </div>
      <button type="button" id="gx-prev-close" aria-label="Close" style="border:none;background:transparent;font-size:26px;line-height:1;color:#5f6963;cursor:pointer;padding:2px 8px;">&times;</button>
    </div>
    <p style="margin:0 0 14px;font-size:13px;color:#4A5A6E;line-height:1.5;">On the live QR page, guests only see the <strong>Review</strong> floating button at the bottom-right corner. Tapping it opens this private review panel.</p>
    <div style="padding:14px;border-radius:12px;background:#E6F7F2;border:1px solid #C6EFE0;font-size:12.5px;color:#0B192C;">
      Fields shown live: Your Name, Phone Number, Star Rating (1–5), Comment &amp; Submit button.
    </div>
  </div>
</div>
<script>
(function () {
  var fab = document.getElementById('gx-prev-fab');
  var ov = document.getElementById('gx-prev-overlay');
  var cl = document.getElementById('gx-prev-close');
  if (fab && ov) {
    fab.addEventListener('click', function () { ov.style.display = 'flex'; });
    cl.addEventListener('click', function () { ov.style.display = 'none'; });
    ov.addEventListener('click', function (e) { if (e.target === ov) ov.style.display = 'none'; });
  }
})();
</script>
`;

  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${snippet}\n</body>`);
  }
  return `${html}\n${snippet}`;
}


async function handleGuestQrPage(qrId, env, requestOrigin) {
  if (!isValidQrId(qrId)) {
    return htmlResponse(
      renderStatusPage("Invalid QR Code", "This link is not formatted correctly. Please scan the table QR code again."),
      400
    );
  }

  const row = await env.DB.prepare(
    `SELECT
       q.qr_id, q.active_event_id,
       e.id AS e_id, e.name AS e_name, e.event_date AS e_date,
       e.notes AS e_notes, e.template_id AS e_template_id,
       e.custom_zip_url AS e_custom_zip_url, e.is_active AS e_is_active,
       e.preview_image_r2_path AS e_preview_path, e.preview_image_updated_at AS e_preview_updated_at,
       c.id AS c_id, c.catering_name AS c_name, c.logo_r2_path AS c_logo_r2_path, c.updated_at AS c_updated_at
     FROM qr_codes q
     LEFT JOIN events e ON e.id = q.active_event_id
     LEFT JOIN caterings c ON c.id = e.catering_id
     WHERE q.qr_id = ?`
  )
    .bind(qrId)
    .first();

  if (!row) {
    return htmlResponse(
      renderStatusPage("QR Code Not Found", "This QR code does not match any menu right now. Please contact the event host."),
      404
    );
  }

  if (!row.e_id || Number(row.e_is_active) !== 1) {
    return htmlResponse(
      renderStatusPage(
        "Menu Coming Soon",
        "No active event is currently assigned to this table QR code. Please check back shortly!"
      ),
      200
    );
  }

  const origin = String(requestOrigin || "https://grownotix-api.grownotix.workers.dev").replace(/\/+$/, "");
  const event = {
    id: row.e_id,
    name: row.e_name,
    catering_id: row.c_id || null,
    catering_name: row.c_name || "",
    catering_logo_url: row.c_id && row.c_logo_r2_path
      ? `/api/caterings/${row.c_id}/logo?v=${encodeURIComponent(row.c_updated_at || "")}`
      : "",
    preview_image_url: row.e_preview_path
      ? `${origin}${buildEventPreviewUrl(row.e_id, row.e_preview_updated_at)}`
      : row.c_id && row.c_logo_r2_path
        ? `${origin}/api/caterings/${row.c_id}/logo?v=${encodeURIComponent(row.c_updated_at || "")}`
        : "",
    share_url: `${origin}/qr/${encodeURIComponent(qrId)}`,
    event_date: row.e_date,
    notes: row.e_notes,
    template_id: row.e_template_id,
    custom_zip_url: row.e_custom_zip_url,
  };

  const reviewBundle = await fetchEventReviewBundle(env, event.id);

  // Load menu once so item photos appear in both the default menu AND the review gallery
  const menuRow = await env.DB.prepare("SELECT menu_json FROM menus WHERE event_id = ?")
    .bind(event.id)
    .first();

  let menu = { sections: [] };
  if (menuRow?.menu_json) {
    try {
      const parsed = JSON.parse(menuRow.menu_json);
      if (parsed && Array.isArray(parsed.sections)) menu = parsed;
    } catch {
      menu = { sections: [] };
    }
  }

  // If the event has a custom .zip template stored in R2, render it safely inside a sandboxed full-screen iframe
  if (event.custom_zip_url && env.UPLOADS) {
    const templateRow = await env.DB.prepare(
      `SELECT r2_path FROM custom_templates
       WHERE event_id = ?
       ORDER BY uploaded_at DESC, id DESC
       LIMIT 1`
    )
      .bind(event.id)
      .first();

    const r2Key = templateRow?.r2_path || event.custom_zip_url;
    const obj = await env.UPLOADS.get(r2Key);
    if (obj) {
      const zipBytes = new Uint8Array(await obj.arrayBuffer());
      const validation = inspectZipArchive(zipBytes);
      if (validation.ok) {
        const rawPreviewHtml = await buildSafePreviewHtml(zipBytes, validation.entries);
        if (rawPreviewHtml) {
          const reviewLink = detectCustomReviewHook(rawPreviewHtml);
          // Keep the designer's custom menu clean — do NOT inject an inline review form onto the menu.
          // Live guest reviews open exclusively from the right-side Review button & slide-over panel.
          return htmlResponse(
            renderCustomTemplateGuestPage(qrId, event, rawPreviewHtml, reviewBundle, reviewLink, menu),
            200
          );
        }
      }
    }
  }

  // Otherwise render the default Grownotix mobile-first menu + guest reviews page
  return htmlResponse(renderDefaultGuestMenuPage(qrId, event, menu, reviewBundle), 200);
}


function renderStatusPage(title, message, accentColor = "#0B192C") {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlServer(title)} — Grownotix</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      padding: 24px; background: #F8F9FA; color: #0B192C;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .card { max-width: 420px; width: 100%; background: #fff; border: 1px solid #DDE5EC;
      border-radius: 18px; padding: 36px 28px; text-align: center;
      box-shadow: 0 12px 34px rgba(27, 36, 32, 0.08); }
    .brand { font-size: 12px; font-weight: 800; letter-spacing: 0.18em; color: ${accentColor}; margin-bottom: 18px; }
    h1 { margin: 0 0 10px; font-size: 24px; }
    p { margin: 0; color: #5f6963; line-height: 1.55; font-size: 15px; }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">GROWNOTIX</div>
    <h1>${escapeHtmlServer(title)}</h1>
    <p>${escapeHtmlServer(message)}</p>
  </main>
</body>
</html>`;
}


function getReviewWidgetStyles() {
  return `
    .gx-stars { display: inline-flex; gap: 6px; }
    .gx-star-btn { appearance: none; border: none; background: transparent; font-size: 32px; line-height: 1;
      color: #d6d0c4; cursor: pointer; padding: 2px; transition: transform 0.1s, color 0.15s; }
    .gx-star-btn.active { color: #c88a2e; }
    .gx-star-btn:active { transform: scale(1.12); }
    .gx-review-input { width: 100%; box-sizing: border-box; padding: 12px; border: 1px solid #c8c2b3;
      border-radius: 10px; font-family: inherit; font-size: 15px; resize: vertical; background: #fff; color: #1b2420; }
    .gx-review-input:focus { outline: none; border-color: #06B6D4; box-shadow: 0 0 0 3px rgba(6,182,212,0.18); }
    .gx-submit-btn { width: 100%; appearance: none; border: none; border-radius: 12px; padding: 13px 18px;
      background: #10B981; color: #fff; font-size: 15px; font-weight: 700; cursor: pointer; margin-top: 12px; }
    .gx-submit-btn:hover { background: #059669; }
    .gx-submit-btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .gx-msg { margin-top: 10px; font-size: 13.5px; font-weight: 600; }
    .gx-msg.ok { color: #059669; }
    .gx-msg.err { color: #b42318; }
    .gx-review-summary { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
    .gx-avg { font-size: 34px; font-weight: 800; color: #0B192C; line-height: 1; }
    .gx-gold { color: #c88a2e; letter-spacing: 1px; }
    .gx-muted { color: #5f6963; font-size: 13px; }
    .gx-rev-item { padding: 12px 0; border-top: 1px solid #ebe7de; }
    .gx-rev-item:first-child { border-top: none; padding-top: 0; }
    .gx-rev-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; font-size: 13px; }
    .gx-rev-text { margin: 0; font-size: 14px; color: #1b2420; line-height: 1.45; }
    .gx-dish-strip { display: flex; gap: 10px; overflow-x: auto; padding: 2px 0 12px; margin-bottom: 12px; border-bottom: 1px dashed #dde5ec; }
    .gx-dish-card { flex: 0 0 88px; display: flex; flex-direction: column; align-items: center; gap: 5px; text-align: center; }
    .gx-dish-card img { width: 78px; height: 78px; border-radius: 12px; object-fit: cover; border: 1px solid #dde5ec; background: #f2f5f7; display: block; }
    .gx-dish-card span { font-size: 11px; font-weight: 600; color: #0D1D31; line-height: 1.2; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  `;
}


function getReviewWidgetScript(qrId) {
  return `
  <script>
  (function () {
    const QR_ID = ${safeJsonForScript(qrId)};
    let selectedRating = 0;

    const starBtns = document.querySelectorAll(".gx-star-btn");
    starBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        selectedRating = Number(btn.dataset.value);
        starBtns.forEach(function (b) {
          b.classList.toggle("active", Number(b.dataset.value) <= selectedRating);
        });
      });
    });

    const form = document.getElementById("gx-review-form");
    const nameEl = document.getElementById("gx-name");
    const phoneEl = document.getElementById("gx-phone");
    const commentEl = document.getElementById("gx-comment");
    const submitBtn = document.getElementById("gx-submit-btn");
    const msgEl = document.getElementById("gx-msg");

    if (form) {
      form.addEventListener("submit", async function (e) {
        e.preventDefault();
        msgEl.textContent = "";
        msgEl.className = "gx-msg";
        const customerName = nameEl ? nameEl.value.trim() : "";
        const customerPhone = phoneEl ? phoneEl.value.trim() : "";
        if (selectedRating < 1 || selectedRating > 5) {
          msgEl.textContent = "Please tap a star rating (1 to 5).";
          msgEl.classList.add("err");
          return;
        }
        submitBtn.disabled = true;
        submitBtn.textContent = "Submitting...";
        try {
          const res = await fetch("/api/reviews", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              qr_id: QR_ID,
              customer_name: customerName,
              customer_phone: customerPhone,
              rating: selectedRating,
              comment: commentEl.value.trim()
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Could not submit review.");
          selectedRating = 0;
          if (nameEl) nameEl.value = "";
          if (phoneEl) phoneEl.value = "";
          commentEl.value = "";
          starBtns.forEach(function (b) { b.classList.remove("active"); });
          msgEl.textContent = "Thank you! Your review has been sent privately.";
          msgEl.classList.add("ok");
        } catch (err) {
          msgEl.textContent = err.message || "Could not submit review.";
          msgEl.classList.add("err");
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "Submit Review";
        }
      });
    }

    // Drawer controls (used on custom ZIP template pages)
    const fab = document.getElementById("gx-fab");
    const overlay = document.getElementById("gx-drawer-overlay");
    const closeBtn = document.getElementById("gx-drawer-close");
    if (fab && overlay) {
      fab.addEventListener("click", function () { overlay.classList.add("open"); });
      closeBtn.addEventListener("click", function () { overlay.classList.remove("open"); });
      overlay.addEventListener("click", function (e) {
        if (e.target === overlay) overlay.classList.remove("open");
      });
    }

    // Secure postMessage bridge between sandboxed custom ZIP iframe and Grownotix backend
    // Privacy: never sends other guests' reviews back into the iframe.
    const customFrame = document.getElementById("gx-custom-frame");
    window.addEventListener("message", async function (ev) {
      if (!customFrame || ev.source !== customFrame.contentWindow) return;
      const data = ev.data;
      if (!data || typeof data !== "object") return;

      if (data.type === "GROWNOTIX_REVIEW") {
        const customerName = String(data.customer_name || "").trim().slice(0, 100);
        const customerPhone = String(data.customer_phone || "").trim().slice(0, 32);
        const rating = Number(data.rating);
        const comment = String(data.comment || "").trim().slice(0, 1000);
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
          customFrame.contentWindow.postMessage(
            { type: "GROWNOTIX_REVIEW_RESULT", ok: false, error: "Rating must be a whole number between 1 and 5." },
            "*"
          );
          return;
        }
        try {
          const res = await fetch("/api/reviews", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              qr_id: QR_ID,
              customer_name: customerName,
              customer_phone: customerPhone,
              rating: rating,
              comment: comment
            }),
          });
          const saved = await res.json();
          if (!res.ok) throw new Error(saved.error || "Could not submit review.");
          customFrame.contentWindow.postMessage(
            { type: "GROWNOTIX_REVIEW_RESULT", ok: true },
            "*"
          );
        } catch (err) {
          customFrame.contentWindow.postMessage(
            { type: "GROWNOTIX_REVIEW_RESULT", ok: false, error: err.message || "Could not submit review." },
            "*"
          );
        }
      }
    });
  })();
  </script>`;
}


function renderReviewDishGallery(menu) {
  const sections = Array.isArray(menu?.sections) ? menu.sections : [];
  const itemsWithPhotos = [];
  for (const sec of sections) {
    for (const item of Array.isArray(sec?.items) ? sec.items : []) {
      if (item && item.image_url) {
        itemsWithPhotos.push({ name: item.name || "Dish", image_url: item.image_url });
      }
    }
  }
  if (!itemsWithPhotos.length) return "";
  const cards = itemsWithPhotos
    .slice(0, 24)
    .map(
      (it) =>
        `<div class="gx-dish-card"><img src="${escapeHtmlServer(it.image_url)}" alt="${escapeHtmlServer(it.name)}" loading="lazy" /><span>${escapeHtmlServer(it.name)}</span></div>`
    )
    .join("");
  return `<div class="gx-dish-strip" aria-label="Dishes served">${cards}</div>`;
}


function renderReviewFormMarkup(menu) {
  return `
    ${renderReviewDishGallery(menu)}
    <p class="gx-muted" style="margin:0 0 12px;">Your review is private and sent directly to the catering team.</p>
    <form id="gx-review-form">
      <div style="margin-bottom:10px;">
        <label for="gx-name" style="display:block;font-size:13px;font-weight:600;color:#0B192C;margin-bottom:4px;">Your Name</label>
        <input id="gx-name" type="text" class="gx-review-input" maxlength="100" placeholder="Enter your name" />
      </div>
      <div style="margin-bottom:12px;">
        <label for="gx-phone" style="display:block;font-size:13px;font-weight:600;color:#0B192C;margin-bottom:4px;">Phone Number</label>
        <input id="gx-phone" type="tel" class="gx-review-input" maxlength="32" placeholder="Enter your phone number" />
      </div>
      <div style="margin-bottom:8px;font-size:14px;font-weight:600;">How was the food &amp; service? *</div>
      <div class="gx-stars" role="radiogroup" aria-label="Star rating">
        <button type="button" class="gx-star-btn" data-value="1" aria-label="1 star">★</button>
        <button type="button" class="gx-star-btn" data-value="2" aria-label="2 stars">★</button>
        <button type="button" class="gx-star-btn" data-value="3" aria-label="3 stars">★</button>
        <button type="button" class="gx-star-btn" data-value="4" aria-label="4 stars">★</button>
        <button type="button" class="gx-star-btn" data-value="5" aria-label="5 stars">★</button>
      </div>
      <div style="margin-top:12px;">
        <textarea id="gx-comment" class="gx-review-input" rows="3" maxlength="1000" placeholder="Share a quick comment (optional)..."></textarea>
      </div>
      <button type="submit" id="gx-submit-btn" class="gx-submit-btn">Submit Review</button>
      <div id="gx-msg" class="gx-msg" role="status"></div>
    </form>`;
}


function buildOpenGraphTags(event) {
  const title = event.catering_name
    ? `${event.name} — ${event.catering_name}`
    : `${event.name} — Grownotix`;
  const descParts = [];
  if (event.catering_name) descParts.push(event.catering_name);
  if (event.event_date) descParts.push(event.event_date);
  if (event.notes) descParts.push(String(event.notes).slice(0, 140));
  const description = descParts.length
    ? descParts.join(" · ")
    : "View the live event menu and share your review on Grownotix.";

  const tags = [
    `<meta name="description" content="${escapeHtmlServer(description)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Grownotix" />`,
    `<meta property="og:title" content="${escapeHtmlServer(title)}" />`,
    `<meta property="og:description" content="${escapeHtmlServer(description)}" />`,
    `<meta property="og:url" content="${escapeHtmlServer(event.share_url || "")}" />`,
    `<meta name="twitter:card" content="${event.preview_image_url ? "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${escapeHtmlServer(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlServer(description)}" />`,
  ];
  if (event.preview_image_url) {
    tags.push(`<meta property="og:image" content="${escapeHtmlServer(event.preview_image_url)}" />`);
    tags.push(`<meta property="og:image:alt" content="${escapeHtmlServer(title)}" />`);
    tags.push(`<meta name="twitter:image" content="${escapeHtmlServer(event.preview_image_url)}" />`);
  }
  return tags.join("\n  ");
}


function renderCustomTemplateGuestPage(qrId, event, templateHtml, reviewBundle, reviewLink, menu) {
  const showFloatingFab = !(reviewLink && reviewLink.has_custom_hook);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlServer(event.name)} — Grownotix</title>
  ${buildOpenGraphTags(event)}
  <style>
    html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; background: #fff;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #1b2420; }
    .gx-frame { width: 100%; height: 100%; border: none; display: block; }
    .gx-fab { position: fixed; right: 20px; bottom: 20px; z-index: 30;
      display: inline-flex; align-items: center; gap: 8px;
      padding: 12px 20px; border-radius: 999px; border: none;
      background: #0B192C; color: #F8F9FA; font-size: 14px; font-weight: 700;
      letter-spacing: 0.02em; cursor: pointer;
      box-shadow: 0 10px 26px rgba(11, 25, 44, 0.34); transition: transform 0.15s ease, background 0.15s ease; }
    .gx-fab:hover { transform: translateY(-2px); background: #12263f; }
    .gx-fab-star { color: #10B981; font-size: 16px; line-height: 1; }
    .gx-drawer-overlay { position: fixed; inset: 0; background: rgba(11, 25, 44, 0.56);
      display: none; align-items: stretch; justify-content: flex-end; z-index: 50; }
    .gx-drawer-overlay.open { display: flex; }
    .gx-drawer { width: min(400px, 100%); height: 100%; overflow-y: auto; box-sizing: border-box;
      background: #F8F9FA; border-radius: 18px 0 0 18px; padding: 22px 20px 28px;
      box-shadow: -10px 0 36px rgba(11, 25, 44, 0.28); }
    .gx-drawer-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
    .gx-drawer-title { margin: 0; font-size: 18px; font-weight: 700; color: #0B192C; }
    .gx-close { appearance: none; border: none; background: transparent; font-size: 26px; line-height: 1;
      color: #5f6963; cursor: pointer; padding: 2px 8px; }
    ${getReviewWidgetStyles()}
  </style>
</head>
<body>
  <iframe
    id="gx-custom-frame"
    class="gx-frame"
    title="${escapeHtmlServer(event.name)} Menu"
    sandbox="allow-scripts"
    referrerpolicy="no-referrer"
  ></iframe>

  ${showFloatingFab ? `<button type="button" id="gx-fab" class="gx-fab" aria-label="Open review form">
    <span class="gx-fab-star">★</span>
    <span>Review</span>
  </button>` : ""}

  <div id="gx-drawer-overlay" class="gx-drawer-overlay" role="dialog" aria-modal="true" aria-label="Guest reviews">
    <div class="gx-drawer">
      <div class="gx-drawer-head">
        <div style="display:flex;align-items:center;gap:12px;">
          ${event.catering_logo_url ? `<img src="${escapeHtmlServer(event.catering_logo_url)}" alt="${escapeHtmlServer(event.catering_name)} logo" style="width:42px;height:42px;border-radius:10px;object-fit:cover;border:1px solid #DDE5EC;background:#fff;flex-shrink:0;" />` : ""}
          <div>
            <h2 class="gx-drawer-title">${escapeHtmlServer(event.catering_name || event.name)}</h2>
            <div class="gx-muted">${escapeHtmlServer(event.name)} &middot; Powered by Grownotix</div>
          </div>
        </div>
        <button type="button" id="gx-drawer-close" class="gx-close" aria-label="Close">&times;</button>
      </div>
      ${renderReviewFormMarkup(menu)}
    </div>
  </div>

  <script>
    document.getElementById("gx-custom-frame").srcdoc = ${safeJsonForScript(templateHtml)};
  </script>
  ${getReviewWidgetScript(qrId, reviewBundle)}
</body>
</html>`;
}


function renderDefaultGuestMenuPage(qrId, event, menu, reviewBundle) {
  const sections = Array.isArray(menu?.sections) ? menu.sections : [];
  const sectionsHtml = sections.length
    ? sections
        .map((sec) => {
          const items = Array.isArray(sec.items) ? sec.items : [];
          const itemsHtml = items.length
            ? items
                .map((item) => {
                  const thumb = item.image_url
                    ? `<img class="item-thumb" src="${escapeHtmlServer(item.image_url)}" alt="${escapeHtmlServer(item.name)}" loading="lazy" />`
                    : "";
                  return `
                  <div class="menu-item">
                    <div class="menu-item-flex">
                      ${thumb}
                      <div class="menu-item-body">
                        <div class="menu-item-top">
                          <span class="item-name">${escapeHtmlServer(item.name)}</span>
                        </div>
                        ${item.description ? `<p class="item-desc">${escapeHtmlServer(item.description)}</p>` : ""}
                      </div>
                    </div>
                  </div>`;
                })
                .join("")
            : `<p class="gx-muted" style="margin:6px 0 0;">Items coming soon.</p>`;
          return `
          <section class="menu-section">
            <h2 class="section-title">${escapeHtmlServer(sec.title || "Menu")}</h2>
            ${itemsHtml}
          </section>`;
        })
        .join("")
    : `<section class="menu-section"><p class="gx-muted" style="text-align:center;margin:8px 0;">Menu items are being prepared. Please check back shortly!</p></section>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlServer(event.name)} — Menu | Grownotix</title>
  ${buildOpenGraphTags(event)}
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; background: #F8F9FA; color: #0B192C;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.5; }
    .hero { background: #0B192C; color: #F8F9FA; border-bottom: 3px solid #10B981;
      padding: 36px 20px 44px; text-align: center; }
    .catering-hero-bar { display: inline-flex; align-items: center; justify-content: center; gap: 12px;
      margin-bottom: 16px; padding: 6px 16px 6px 6px; border-radius: 999px;
      background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.2); max-width: 100%; }
    .catering-hero-logo { width: 46px; height: 46px; border-radius: 12px; object-fit: cover;
      background: #fff; border: 1px solid rgba(255,255,255,0.35); flex-shrink: 0; }
    .catering-hero-name { font-size: 16px; font-weight: 800; color: #ffffff; letter-spacing: 0.01em;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .brand { display: inline-block; font-size: 11px; font-weight: 800; letter-spacing: 0.2em;
      color: #10B981; border: 1px solid rgba(16,185,129,0.45); padding: 4px 12px; border-radius: 999px; margin-bottom: 14px; }
    .hero h1 { margin: 0 0 8px; font-size: 28px; font-weight: 800; letter-spacing: -0.02em; }
    .hero-date { margin: 0; font-size: 14px; color: rgba(255,255,255,0.85); }
    .hero-notes { margin: 10px auto 0; max-width: 520px; font-size: 14px; color: rgba(255,255,255,0.78); }
    .wrap { max-width: 640px; margin: -22px auto 0; padding: 0 16px 48px; }
    .menu-section, .reviews-card { background: #fff; border: 1px solid #DDE5EC; border-radius: 16px;
      padding: 20px; margin-bottom: 16px; box-shadow: 0 4px 16px rgba(11,25,44,0.05); }
    .section-title { margin: 0 0 12px; font-size: 19px; font-weight: 700; color: #0B192C;
      padding-bottom: 8px; border-bottom: 2px solid #E6F7F2; }
    .menu-item { padding: 11px 0; border-bottom: 1px dashed #DDE5EC; }
    .menu-item:last-child { border-bottom: none; padding-bottom: 0; }
    .menu-item-flex { display: flex; align-items: center; gap: 12px; }
    .item-thumb { width: 64px; height: 64px; border-radius: 12px; object-fit: cover; border: 1px solid #DDE5EC; background: #F2F5F7; flex-shrink: 0; display: block; }
    .menu-item-body { min-width: 0; flex: 1; }
    .menu-item-top { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
    .item-name { font-weight: 600; font-size: 16px; color: #0B192C; }
    .item-price { font-weight: 700; font-size: 15px; color: #10B981; white-space: nowrap; }
    .item-desc { margin: 4px 0 0; font-size: 13.5px; color: #4A5A6E; }
    .reviews-title { margin: 0 0 14px; font-size: 19px; font-weight: 700; color: #0B192C; }
    .footer { text-align: center; font-size: 12px; color: #7a827d; margin-top: 20px; }
    ${getReviewWidgetStyles()}
  </style>
</head>
<body>
  <header class="hero">
    ${event.catering_name || event.catering_logo_url
      ? `<div class="catering-hero-bar">
           ${event.catering_logo_url ? `<img class="catering-hero-logo" src="${escapeHtmlServer(event.catering_logo_url)}" alt="${escapeHtmlServer(event.catering_name)} logo" />` : ""}
           ${event.catering_name ? `<span class="catering-hero-name">${escapeHtmlServer(event.catering_name)}</span>` : ""}
         </div><br />`
      : `<span class="brand">GROWNOTIX</span>`}
    <h1>${escapeHtmlServer(event.name)}</h1>
    <p class="hero-date">${escapeHtmlServer(formatGuestDate(event.event_date))}</p>
    ${event.notes ? `<p class="hero-notes">${escapeHtmlServer(event.notes)}</p>` : ""}
  </header>

  <main class="wrap">
    ${sectionsHtml}

    <section class="reviews-card" id="reviews">
      <h2 class="reviews-title">Guest Reviews</h2>
      ${renderReviewFormMarkup(menu)}
    </section>

    <p class="footer">${event.catering_name ? `<strong>${escapeHtmlServer(event.catering_name)}</strong> &middot; ` : ""}Powered by <strong>Grownotix</strong> &middot; Dynamic QR Catering</p>
  </main>

  ${getReviewWidgetScript(qrId, reviewBundle)}
</body>
</html>`;
}


async function handleGetCateringLogo(cateringId, env) {
  if (!cateringId || !env.UPLOADS) {
    return new Response("Logo not found", { status: 404 });
  }

  const row = await env.DB.prepare("SELECT logo_r2_path FROM caterings WHERE id = ?")
    .bind(cateringId)
    .first();
  if (!row || !row.logo_r2_path) {
    return new Response("Logo not found", { status: 404 });
  }

  const obj = await env.UPLOADS.get(row.logo_r2_path);
  if (!obj) {
    return new Response("Logo not found", { status: 404 });
  }

  const ext = getExtension(row.logo_r2_path);
  const contentType = MIME_BY_EXT[ext] || "image/png";

  return new Response(obj.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=86400",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}


async function handleGetEventPreviewImage(eventId, env) {
  if (!eventId || !env.UPLOADS) {
    return new Response("Preview image not found", { status: 404 });
  }
  const row = await env.DB.prepare("SELECT preview_image_r2_path FROM events WHERE id = ?")
    .bind(eventId)
    .first();
  if (!row || !row.preview_image_r2_path) {
    return new Response("Preview image not found", { status: 404 });
  }
  const obj = await env.UPLOADS.get(row.preview_image_r2_path);
  if (!obj) {
    return new Response("Preview image not found", { status: 404 });
  }
  const ext = getExtension(row.preview_image_r2_path);
  const contentType = MIME_BY_EXT[ext] || "image/png";
  return new Response(obj.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=86400",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}


async function handleGetMenuItemImage(eventId, fileName, env) {
  if (!eventId || !fileName || fileName.includes("..") || !env.UPLOADS) {
    return new Response("Image not found", { status: 404 });
  }
  const key = `menu-item-images/event-${eventId}/${fileName}`;
  const obj = await env.UPLOADS.get(key);
  if (!obj) return new Response("Image not found", { status: 404 });
  const ext = getExtension(fileName);
  const contentType = MIME_BY_EXT[ext] || "image/jpeg";
  return new Response(obj.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=86400",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

