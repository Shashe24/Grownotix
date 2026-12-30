/**
 * Grownotix Worker #4 — grownotix-uploads (PRIVATE — Service Binding only)
 * Heavy media & archive processing isolated from core API and live guest menus:
 * - Custom .zip template upload / validation / unpacking / preview
 * - Catering logo upload / delete (R2 catering-logos/)
 * - Event OG preview image upload / delete (R2 event-previews/)
 * - Menu item dish photo upload (R2 menu-item-images/)
 * Admin JWT verification is performed by grownotix-api before calling this Worker.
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
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method.toUpperCase();

    // Only allow internal Service Binding calls carrying verified admin marker
    const allowedOrigin = env.ALLOWED_ORIGIN || "https://grownotix-admin.grownotix.workers.dev";
    const corsHeaders = {
      "Access-Control-Allow-Origin": allowedOrigin,
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };

    if (request.headers.get("X-Internal-Gateway") !== "grownotix-api") {
      return jsonResponse({ error: "Forbidden: direct access disabled." }, 403, corsHeaders);
    }

    try {
      const zipMatch = path.match(/^\/api\/events\/(\d+)\/upload-zip$/);
      if (method === "POST" && zipMatch) {
        return await handleUploadZip(parsePositiveInt(zipMatch[1]), request, env, corsHeaders);
      }

      const tplMatch = path.match(/^\/api\/events\/(\d+)\/custom-template$/);
      if (tplMatch) {
        const id = parsePositiveInt(tplMatch[1]);
        if (method === "GET") return await handleGetCustomTemplatePreview(id, env, corsHeaders);
        if (method === "DELETE") return await handleDeleteCustomTemplate(id, env, corsHeaders);
      }

      const logoMatch = path.match(/^\/api\/caterings\/(\d+)\/logo$/);
      if (logoMatch) {
        const id = parsePositiveInt(logoMatch[1]);
        if (method === "POST") return await handleUploadCateringLogo(id, request, env, corsHeaders);
        if (method === "DELETE") return await handleDeleteCateringLogo(id, env, corsHeaders);
      }

      const ogMatch = path.match(/^\/api\/events\/(\d+)\/preview-image$/);
      if (ogMatch) {
        const id = parsePositiveInt(ogMatch[1]);
        if (method === "POST") return await handleUploadEventPreviewImage(id, request, env, corsHeaders);
        if (method === "DELETE") return await handleDeleteEventPreviewImage(id, env, corsHeaders);
      }

      const dishMatch = path.match(/^\/api\/events\/(\d+)\/menu-item-image$/);
      if (method === "POST" && dishMatch) {
        return await handleUploadMenuItemImage(parsePositiveInt(dishMatch[1]), request, env, corsHeaders);
      }

      return jsonResponse({ error: "Not found on grownotix-uploads" }, 404, corsHeaders);
    } catch (err) {
      console.error("grownotix-uploads error:", err);
      return jsonResponse({ error: "Upload processing error." }, 500, corsHeaders);
    }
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


function parsePositiveInt(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}


function sanitizeString(value, maxLen = 500) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}


function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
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


function detectImageMeta(bytes) {
  if (bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at offsets 16 and 20 (big-endian uint32)
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png", width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }

  // JPEG: FF D8 FF ... scan for SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = view.getUint16(i + 2, false);
      if (segLen < 2 || i + 2 + segLen > bytes.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        const height = view.getUint16(i + 5, false);
        const width = view.getUint16(i + 7, false);
        return { mime: "image/jpeg", ext: "jpg", width, height };
      }
      i += 2 + segLen;
    }
    return null;
  }

  // WebP: RIFF....WEBP (VP8X / VP8L / VP8 )
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const chunkType = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunkType === "VP8X") {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { mime: "image/webp", ext: "webp", width, height };
    }
    if (chunkType === "VP8L" && bytes[20] === 0x2f) {
      const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >>> 14) & 0x3fff) + 1;
      return { mime: "image/webp", ext: "webp", width, height };
    }
    if (chunkType === "VP8 " && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = view.getUint16(26, true) & 0x3fff;
      const height = view.getUint16(28, true) & 0x3fff;
      return { mime: "image/webp", ext: "webp", width, height };
    }
  }

  return null;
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


async function handleUploadZip(eventId, request, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);
  if (!env.UPLOADS) {
    return jsonResponse({ error: "R2 storage binding (UPLOADS) is not configured." }, 500, corsHeaders);
  }

  const event = await env.DB.prepare("SELECT id FROM events WHERE id = ?").bind(eventId).first();
  if (!event) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return jsonResponse({ error: "Upload must be sent as multipart/form-data with a 'file' field." }, 400, corsHeaders);
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: "Invalid multipart form data." }, 400, corsHeaders);
  }

  const file = formData.get("file");
  if (!file || typeof file === "string") {
    return jsonResponse({ error: "Missing .zip file in form field 'file'." }, 400, corsHeaders);
  }

  const originalName = String(file.name || "template.zip").toLowerCase();
  if (!originalName.endsWith(".zip")) {
    return jsonResponse({ error: "Only .zip files are allowed." }, 400, corsHeaders);
  }
  if (file.size === 0) {
    return jsonResponse({ error: "Uploaded .zip file is empty." }, 400, corsHeaders);
  }
  if (file.size > MAX_ZIP_BYTES) {
    return jsonResponse({ error: "File exceeds maximum allowed size of 15 MB." }, 413, corsHeaders);
  }

  const zipBytes = new Uint8Array(await file.arrayBuffer());
  const validation = inspectZipArchive(zipBytes);
  if (!validation.ok) {
    return jsonResponse({ error: `ZIP validation failed: ${validation.error}` }, 400, corsHeaders);
  }

  // Capture any previous ZIPs so replacing cleans up old R2 files & D1 rows cleanly
  const prevTemplatesRes = await env.DB.prepare(
    "SELECT r2_path FROM custom_templates WHERE event_id = ?"
  )
    .bind(eventId)
    .all();
  const prevEventRow = await env.DB.prepare("SELECT custom_zip_url FROM events WHERE id = ?")
    .bind(eventId)
    .first();
  const oldKeys = new Set();
  for (const row of prevTemplatesRes.results || []) {
    if (row.r2_path) oldKeys.add(row.r2_path);
  }
  if (prevEventRow?.custom_zip_url) oldKeys.add(prevEventRow.custom_zip_url);

  // Generate safe R2 storage key (never trust client filename)
  const randBytes = new Uint8Array(6);
  crypto.getRandomValues(randBytes);
  const randHex = Array.from(randBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const r2Path = `custom-templates/event-${eventId}/${Date.now()}-${randHex}.zip`;

  await env.UPLOADS.put(r2Path, zipBytes, {
    httpMetadata: {
      contentType: "application/zip",
      contentDisposition: 'attachment; filename="custom-template.zip"',
    },
    customMetadata: {
      eventId: String(eventId),
      fileCount: String(validation.files.length),
    },
  });

  // Replace previous metadata rows & update event atomically
  await env.DB.batch([
    env.DB.prepare("DELETE FROM custom_templates WHERE event_id = ?").bind(eventId),
    env.DB.prepare("INSERT INTO custom_templates (event_id, r2_path) VALUES (?, ?)").bind(eventId, r2Path),
    env.DB.prepare("UPDATE events SET custom_zip_url = ?, template_id = 'custom' WHERE id = ?").bind(r2Path, eventId),
  ]);

  const savedRow = await env.DB.prepare(
    `SELECT id, event_id, r2_path, uploaded_at
     FROM custom_templates
     WHERE event_id = ?
     ORDER BY id DESC
     LIMIT 1`
  )
    .bind(eventId)
    .first();

  // Delete previous R2 objects only AFTER new ZIP is safely saved everywhere
  oldKeys.delete(r2Path);
  for (const key of oldKeys) {
    try {
      await env.UPLOADS.delete(key);
    } catch (err) {
      console.error("Failed to delete previous R2 object:", key, err);
    }
  }

  const rawPreviewHtml = await buildSafePreviewHtml(zipBytes, validation.entries);
  const reviewLink = detectCustomReviewHook(rawPreviewHtml);
  const previewHtml =
    rawPreviewHtml && !reviewLink.has_custom_hook
      ? injectAutoReviewSection(rawPreviewHtml)
      : rawPreviewHtml;

  return jsonResponse(
    {
      uploaded: true,
      template: savedRow || {
        id: null,
        event_id: eventId,
        r2_path: r2Path,
        uploaded_at: new Date().toISOString(),
      },
      files: validation.files,
      has_html: Boolean(previewHtml),
      review_link: reviewLink,
      preview_html: previewHtml,
    },
    201,
    corsHeaders
  );
}


async function handleDeleteCustomTemplate(eventId, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);

  const event = await env.DB.prepare("SELECT id, custom_zip_url FROM events WHERE id = ?")
    .bind(eventId)
    .first();
  if (!event) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);

  const { results: templates } = await env.DB.prepare(
    "SELECT r2_path FROM custom_templates WHERE event_id = ?"
  )
    .bind(eventId)
    .all();

  const keysToDelete = new Set();
  for (const row of templates || []) {
    if (row.r2_path) keysToDelete.add(row.r2_path);
  }
  if (event.custom_zip_url) keysToDelete.add(event.custom_zip_url);

  const deletedKeys = [];
  if (env.UPLOADS) {
    for (const key of keysToDelete) {
      try {
        await env.UPLOADS.delete(key);
        deletedKeys.push(key);
      } catch (err) {
        console.error("Failed to delete R2 object:", key, err);
        return jsonResponse({ error: "Failed to delete ZIP file from R2 storage." }, 500, corsHeaders);
      }
    }
  }

  // Remove metadata from D1 and reset event back to default built-in menu template
  await env.DB.batch([
    env.DB.prepare("DELETE FROM custom_templates WHERE event_id = ?").bind(eventId),
    env.DB.prepare("UPDATE events SET custom_zip_url = NULL, template_id = 'default' WHERE id = ?").bind(eventId),
  ]);

  return jsonResponse(
    {
      deleted: true,
      event_id: eventId,
      deleted_r2_objects: deletedKeys,
    },
    200,
    corsHeaders
  );
}


async function handleGetCustomTemplatePreview(eventId, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);

  const event = await env.DB.prepare("SELECT id, custom_zip_url FROM events WHERE id = ?")
    .bind(eventId)
    .first();
  if (!event) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);

  const template = await env.DB.prepare(
    `SELECT id, event_id, r2_path, uploaded_at
     FROM custom_templates
     WHERE event_id = ?
     ORDER BY uploaded_at DESC, id DESC
     LIMIT 1`
  )
    .bind(eventId)
    .first();

  if (!template) {
    return jsonResponse({ template: null, files: [], has_html: false, preview_html: "" }, 200, corsHeaders);
  }

  if (!env.UPLOADS) {
    return jsonResponse({ template, files: [], has_html: false, preview_html: "" }, 200, corsHeaders);
  }

  const obj = await env.UPLOADS.get(template.r2_path);
  if (!obj) {
    return jsonResponse({ template, files: [], has_html: false, preview_html: "", warning: "Archive missing in R2." }, 200, corsHeaders);
  }

  const zipBytes = new Uint8Array(await obj.arrayBuffer());
  const validation = inspectZipArchive(zipBytes);
  if (!validation.ok) {
    return jsonResponse({ error: `Stored archive failed validation: ${validation.error}` }, 400, corsHeaders);
  }

  const rawPreviewHtml = await buildSafePreviewHtml(zipBytes, validation.entries);
  const reviewLink = detectCustomReviewHook(rawPreviewHtml);
  const previewHtml =
    rawPreviewHtml && !reviewLink.has_custom_hook
      ? injectAutoReviewSection(rawPreviewHtml)
      : rawPreviewHtml;

  return jsonResponse(
    {
      template,
      files: validation.files,
      has_html: Boolean(previewHtml),
      review_link: reviewLink,
      preview_html: previewHtml,
    },
    200,
    corsHeaders
  );
}


async function handleUploadCateringLogo(cateringId, request, env, corsHeaders) {
  if (!cateringId) return jsonResponse({ error: "Invalid catering ID." }, 400, corsHeaders);
  if (!env.UPLOADS) {
    return jsonResponse({ error: "R2 storage binding (UPLOADS) is not configured." }, 500, corsHeaders);
  }

  const existing = await env.DB.prepare("SELECT id, logo_r2_path FROM caterings WHERE id = ?")
    .bind(cateringId)
    .first();
  if (!existing) return jsonResponse({ error: "Catering not found." }, 404, corsHeaders);

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return jsonResponse({ error: "Upload must be sent as multipart/form-data with a 'file' field." }, 400, corsHeaders);
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: "Invalid multipart form data." }, 400, corsHeaders);
  }

  const file = formData.get("file");
  if (!file || typeof file === "string") {
    return jsonResponse({ error: "Missing image file in form field 'file'." }, 400, corsHeaders);
  }
  if (file.size === 0) {
    return jsonResponse({ error: "Logo file is empty." }, 400, corsHeaders);
  }
  if (file.size > MAX_LOGO_BYTES) {
    return jsonResponse({ error: "Logo exceeds maximum allowed size of 5 MB." }, 413, corsHeaders);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const meta = detectImageMeta(bytes);
  if (!meta) {
    return jsonResponse(
      { error: "Only valid PNG, JPG, or WebP images are allowed for the catering logo." },
      400,
      corsHeaders
    );
  }

  if (meta.width !== REQUIRED_LOGO_DIM || meta.height !== REQUIRED_LOGO_DIM) {
    return jsonResponse(
      {
        error: `Logo must be exactly 1080 × 1080 pixels (uploaded image is ${meta.width} × ${meta.height} px).`,
      },
      400,
      corsHeaders
    );
  }

  const randBytes = new Uint8Array(6);
  crypto.getRandomValues(randBytes);
  const randHex = Array.from(randBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const r2Path = `catering-logos/catering-${cateringId}/${Date.now()}-${randHex}.${meta.ext}`;

  await env.UPLOADS.put(r2Path, bytes, {
    httpMetadata: {
      contentType: meta.mime,
    },
    customMetadata: {
      cateringId: String(cateringId),
      width: String(meta.width),
      height: String(meta.height),
    },
  });

  await env.DB.prepare(
    "UPDATE caterings SET logo_r2_path = ?, updated_at = datetime('now') WHERE id = ?"
  )
    .bind(r2Path, cateringId)
    .run();

  if (existing.logo_r2_path && existing.logo_r2_path !== r2Path) {
    try {
      await env.UPLOADS.delete(existing.logo_r2_path);
    } catch (err) {
      console.error("Failed to delete previous logo from R2:", existing.logo_r2_path, err);
    }
  }

  const updated = await env.DB.prepare(
    `SELECT c.id, c.catering_name, c.logo_r2_path, c.updated_at
     FROM caterings c
     WHERE c.id = ?`
  )
    .bind(cateringId)
    .first();

  return jsonResponse(
    {
      uploaded: true,
      logo_r2_path: r2Path,
      logo_url: `/api/caterings/${cateringId}/logo?v=${encodeURIComponent(updated?.updated_at || "")}`,
      width: meta.width,
      height: meta.height,
    },
    201,
    corsHeaders
  );
}


async function handleDeleteCateringLogo(cateringId, env, corsHeaders) {
  if (!cateringId) return jsonResponse({ error: "Invalid catering ID." }, 400, corsHeaders);

  const existing = await env.DB.prepare("SELECT id, logo_r2_path FROM caterings WHERE id = ?")
    .bind(cateringId)
    .first();
  if (!existing) return jsonResponse({ error: "Catering not found." }, 404, corsHeaders);

  if (existing.logo_r2_path && env.UPLOADS) {
    try {
      await env.UPLOADS.delete(existing.logo_r2_path);
    } catch (err) {
      console.error("Failed to delete catering logo from R2:", existing.logo_r2_path, err);
      return jsonResponse({ error: "Failed to delete logo from R2 storage." }, 500, corsHeaders);
    }
  }

  await env.DB.prepare(
    "UPDATE caterings SET logo_r2_path = NULL, updated_at = datetime('now') WHERE id = ?"
  )
    .bind(cateringId)
    .run();

  return jsonResponse({ deleted: true, id: cateringId }, 200, corsHeaders);
}


async function handleUploadEventPreviewImage(eventId, request, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);
  if (!env.UPLOADS) {
    return jsonResponse({ error: "R2 storage binding (UPLOADS) is not configured." }, 500, corsHeaders);
  }
  const existing = await env.DB.prepare(
    "SELECT id, preview_image_r2_path FROM events WHERE id = ?"
  )
    .bind(eventId)
    .first();
  if (!existing) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return jsonResponse({ error: "Upload must be sent as multipart/form-data with a 'file' field." }, 400, corsHeaders);
  }
  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: "Invalid multipart form data." }, 400, corsHeaders);
  }
  const file = formData.get("file");
  if (!file || typeof file === "string") {
    return jsonResponse({ error: "Missing image file in form field 'file'." }, 400, corsHeaders);
  }
  if (file.size === 0) {
    return jsonResponse({ error: "Preview image file is empty." }, 400, corsHeaders);
  }
  if (file.size > MAX_LOGO_BYTES) {
    return jsonResponse({ error: "Preview image exceeds maximum allowed size of 5 MB." }, 413, corsHeaders);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const meta = detectImageMeta(bytes);
  if (!meta) {
    return jsonResponse(
      { error: "Only valid PNG, JPG, or WebP images are allowed for the preview image." },
      400,
      corsHeaders
    );
  }

  const randBytes = new Uint8Array(6);
  crypto.getRandomValues(randBytes);
  const randHex = Array.from(randBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const r2Path = `event-previews/event-${eventId}/${Date.now()}-${randHex}.${meta.ext}`;
  const updatedAt = new Date().toISOString();

  await env.UPLOADS.put(r2Path, bytes, {
    httpMetadata: { contentType: meta.mime },
    customMetadata: {
      eventId: String(eventId),
      width: String(meta.width),
      height: String(meta.height),
    },
  });

  await env.DB.prepare(
    "UPDATE events SET preview_image_r2_path = ?, preview_image_updated_at = ? WHERE id = ?"
  )
    .bind(r2Path, updatedAt, eventId)
    .run();

  if (existing.preview_image_r2_path && existing.preview_image_r2_path !== r2Path) {
    try {
      await env.UPLOADS.delete(existing.preview_image_r2_path);
    } catch (err) {
      console.error("Failed to delete previous event preview image from R2:", err);
    }
  }

  return jsonResponse(
    {
      uploaded: true,
      preview_image_r2_path: r2Path,
      preview_image_updated_at: updatedAt,
      preview_image_url: buildEventPreviewUrl(eventId, updatedAt),
      width: meta.width,
      height: meta.height,
    },
    201,
    corsHeaders
  );
}


async function handleDeleteEventPreviewImage(eventId, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);
  const existing = await env.DB.prepare(
    "SELECT id, preview_image_r2_path FROM events WHERE id = ?"
  )
    .bind(eventId)
    .first();
  if (!existing) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);

  if (existing.preview_image_r2_path && env.UPLOADS) {
    try {
      await env.UPLOADS.delete(existing.preview_image_r2_path);
    } catch (err) {
      console.error("Failed to delete event preview image from R2:", err);
    }
  }
  await env.DB.prepare(
    "UPDATE events SET preview_image_r2_path = NULL, preview_image_updated_at = NULL WHERE id = ?"
  )
    .bind(eventId)
    .run();

  return jsonResponse({ deleted: true, id: eventId }, 200, corsHeaders);
}


async function handleUploadMenuItemImage(eventId, request, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);
  if (!env.UPLOADS) {
    return jsonResponse({ error: "R2 storage binding (UPLOADS) is not configured." }, 500, corsHeaders);
  }
  const existing = await env.DB.prepare("SELECT id FROM events WHERE id = ?").bind(eventId).first();
  if (!existing) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return jsonResponse({ error: "Upload must be sent as multipart/form-data with a 'file' field." }, 400, corsHeaders);
  }
  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: "Invalid multipart form data." }, 400, corsHeaders);
  }
  const file = formData.get("file");
  if (!file || typeof file === "string") {
    return jsonResponse({ error: "Missing image file in form field 'file'." }, 400, corsHeaders);
  }
  if (file.size === 0) return jsonResponse({ error: "Image file is empty." }, 400, corsHeaders);
  if (file.size > MAX_LOGO_BYTES) {
    return jsonResponse({ error: "Image exceeds maximum allowed size of 5 MB." }, 413, corsHeaders);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const meta = detectImageMeta(bytes);
  if (!meta) {
    return jsonResponse({ error: "Only valid PNG, JPG, or WebP images are allowed." }, 400, corsHeaders);
  }
  const randBytes = new Uint8Array(6);
  crypto.getRandomValues(randBytes);
  const randHex = Array.from(randBytes).map((b) => b.toString(16).padStart(2, "0")).join("");
  const fileName = `${Date.now()}-${randHex}.${meta.ext}`;
  const r2Path = `menu-item-images/event-${eventId}/${fileName}`;

  await env.UPLOADS.put(r2Path, bytes, {
    httpMetadata: { contentType: meta.mime },
    customMetadata: { eventId: String(eventId), width: String(meta.width), height: String(meta.height) },
  });

  return jsonResponse(
    {
      uploaded: true,
      image_r2_path: r2Path,
      image_url: `/api/menu-item-images/${eventId}/${fileName}`,
      width: meta.width,
      height: meta.height,
    },
    201,
    corsHeaders
  );
}

