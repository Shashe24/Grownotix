/**
 * Grownotix Dynamic QR Admin Panel — Phase 1 Cloudflare Worker API
 * Single-worker router with:
 * - Strict origin-only CORS (env.ALLOWED_ORIGIN)
 * - Salted PBKDF2-SHA256 password verification
 * - Stateless HMAC-SHA256 JWT authentication (env.AUTH_SECRET)
 * - Event CRUD, Menu JSON persistence, Dynamic QR management, Reviews viewer
 * - Secure .zip custom template upload validation (R2 storage + D1 metadata + safe preview)
 */

const TOKEN_TTL_SECONDS = 60 * 60 * 12; // 12 hours
const PBKDF2_ITERATIONS = 100000; // Cloudflare Workers Web Crypto max
const MAX_MENU_BYTES = 100 * 1024; // 100 KB
const MAX_ZIP_BYTES = 15 * 1024 * 1024; // 15 MB compressed upload limit
const MAX_ZIP_UNCOMPRESSED_BYTES = 30 * 1024 * 1024; // 30 MB zip-bomb guard
const MAX_ZIP_ENTRIES = 250;
const MAX_PREVIEW_ASSET_BYTES = 2 * 1024 * 1024; // 2 MB per inlined preview asset
const MAX_PREVIEW_HTML_BYTES = 1024 * 1024; // 1 MB HTML preview limit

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
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".eot": "application/vnd.ms-fontobject",
  ".otf": "font/otf",
};

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });
const lenientDecoder = new TextDecoder("utf-8");

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method.toUpperCase();

    // Public guest-facing webpage (HTML) — delegated to grownotix-guest Worker via Service Binding
    const guestPageMatch = path.match(/^\/qr\/([^/]+)$/);
    if (method === "GET" && guestPageMatch) {
      try {
        if (env.GUEST) {
          const h = new Headers(request.headers);
          h.set("X-Original-Origin", url.origin);
          return await env.GUEST.fetch(new Request(request.url, { method: "GET", headers: h }));
        }
        const qrId = decodeURIComponent(guestPageMatch[1]);
        return await handleGuestQrPage(qrId, env, url.origin);
      } catch (err) {
        console.error("Unhandled guest QR page error:", err);
        return htmlResponse(renderStatusPage("Something Went Wrong", "Please ask the catering team for assistance.", "#b42318"), 500);
      }
    }

    // Public catering logo image — delegated to grownotix-guest Worker
    const cateringLogoPublicMatch = path.match(/^\/api\/caterings\/(\d+)\/logo$/);
    if (method === "GET" && cateringLogoPublicMatch) {
      try {
        if (env.GUEST) return await env.GUEST.fetch(request);
        const cateringId = parsePositiveInt(cateringLogoPublicMatch[1]);
        return await handleGetCateringLogo(cateringId, env);
      } catch (err) {
        console.error("Unhandled catering logo fetch error:", err);
        return new Response("Not found", { status: 404 });
      }
    }

    // Public event OG preview image — delegated to grownotix-guest Worker
    const eventPreviewPublicMatch = path.match(/^\/api\/events\/(\d+)\/preview-image$/);
    if (method === "GET" && eventPreviewPublicMatch) {
      try {
        if (env.GUEST) return await env.GUEST.fetch(request);
        const eventId = parsePositiveInt(eventPreviewPublicMatch[1]);
        return await handleGetEventPreviewImage(eventId, env);
      } catch (err) {
        console.error("Unhandled event preview image fetch error:", err);
        return new Response("Not found", { status: 404 });
      }
    }

    // Public menu item image serve — delegated to grownotix-guest Worker
    const menuItemImgPublicMatch = path.match(/^\/api\/menu-item-images\/(\d+)\/([a-zA-Z0-9._-]+)$/);
    if (method === "GET" && menuItemImgPublicMatch) {
      try {
        if (env.GUEST) return await env.GUEST.fetch(request);
        const evId = parsePositiveInt(menuItemImgPublicMatch[1]);
        const fileName = menuItemImgPublicMatch[2];
        return await handleGetMenuItemImage(evId, fileName, env);
      } catch (err) {
        console.error("Unhandled menu item image fetch error:", err);
        return new Response("Not found", { status: 404 });
      }
    }

    // Public guest review routes accept same-origin requests from /qr/:qr_id too
    const isPublicGuestReviewRoute =
      (method === "POST" && path === "/api/reviews") ||
      (method === "GET" && /^\/api\/qr\/[^/]+\/reviews$/.test(path)) ||
      (method === "OPTIONS" && (path === "/api/reviews" || /^\/api\/qr\/[^/]+\/reviews$/.test(path)));

    const cors = resolveCors(request, env, { allowSameOrigin: isPublicGuestReviewRoute, requestOriginUrl: url.origin });

    // Handle CORS preflight requests
    if (request.method === "OPTIONS") {
      if (!cors.allowed) {
        return new Response("CORS origin not allowed", { status: 403 });
      }
      return new Response(null, { status: 204, headers: cors.headers });
    }

    // Reject browser requests from unauthorized origins before touching routes
    if (cors.originPresent && !cors.allowed) {
      return jsonResponse({ error: "Origin not allowed by CORS policy." }, 403, cors.headers);
    }

    try {
      // Friendly root info endpoint (instead of auth error when opened directly)
      if (method === "GET" && path === "/") {
        return jsonResponse(
          {
            ok: true,
            service: "grownotix-api",
            phase: 2,
            admin_panel: "https://grownotix-admin.grownotix.workers.dev/login.html",
            health: "/api/health",
            guest_qr_format: "/qr/{qr_id}",
          },
          200,
          cors.headers
        );
      }

      // Health check endpoint (useful for verifying deployment)
      if (method === "GET" && path === "/api/health") {
        return jsonResponse({ ok: true, service: "grownotix-api", phase: 2 }, 200, cors.headers);
      }

      // Public route: Admin Login
      if (method === "POST" && path === "/api/admin/login") {
        return await handleAdminLogin(request, env, cors.headers);
      }

      // Public route: Catering Owner Portal Login (Phone + Catering Email)
      if (method === "POST" && path === "/api/caterer/login") {
        return await handleCatererLogin(request, env, cors.headers);
      }

      // Catering Owner Portal (strictly read-only, scoped to single catering_id)
      if (method === "GET" && path === "/api/caterer/dashboard") {
        const catererAuth = await requireCatererAuth(request, env);
        if (catererAuth.error) {
          return jsonResponse({ error: catererAuth.error }, catererAuth.status, cors.headers);
        }
        return await handleCatererDashboard(catererAuth.caterer.catering_id, env, cors.headers);
      }

      // Public route: Guest review submission (resolves event from qr_id server-side)
      if (method === "POST" && path === "/api/reviews") {
        return await handleCreateGuestReview(request, env, ctx, cors.headers);
      }

      // Public route: Public reviews list for the active event behind a qr_id
      const qrReviewsMatch = path.match(/^\/api\/qr\/([^/]+)\/reviews$/);
      if (method === "GET" && qrReviewsMatch) {
        const qrId = decodeURIComponent(qrReviewsMatch[1]);
        return await handleGetPublicQrReviews(qrId, env, cors.headers);
      }

      // Public route: Dynamic QR lookup (used by admin preview and integrations)
      const qrLookupMatch = path.match(/^\/api\/qr\/([^/]+)$/);
      if (method === "GET" && qrLookupMatch && qrLookupMatch[1] !== "next-number") {
        const qrId = decodeURIComponent(qrLookupMatch[1]);
        return await handleGetQrById(qrId, env, cors.headers);
      }

      // All routes below require valid Admin Bearer token
      const auth = await requireAdminAuth(request, env);
      if (auth.error) {
        return jsonResponse({ error: auth.error }, auth.status, cors.headers);
      }

      // Session verification helper
      if (method === "GET" && path === "/api/admin/me") {
        return jsonResponse({ admin: { id: auth.admin.sub, username: auth.admin.username } }, 200, cors.headers);
      }

      // --- CATERINGS CRUD (1 catering -> many events) ---
      if (path === "/api/caterings") {
        if (method === "GET") {
          return await handleListCaterings(env, cors.headers);
        }
        if (method === "POST") {
          return await handleCreateCatering(request, env, cors.headers);
        }
      }

      const cateringIdMatch = path.match(/^\/api\/caterings\/(\d+)$/);
      if (cateringIdMatch) {
        const cateringId = parsePositiveInt(cateringIdMatch[1]);
        if (method === "PUT") {
          return await handleUpdateCatering(cateringId, request, env, cors.headers);
        }
        if (method === "DELETE") {
          return await handleDeleteCatering(cateringId, env, cors.headers);
        }
      }

      // 1-click switch: keep the catering's SAME permanent QR code, change which event is live behind it
      const cateringActiveMatch = path.match(/^\/api\/caterings\/(\d+)\/set-active-event$/);
      if (method === "POST" && cateringActiveMatch) {
        const cateringId = parsePositiveInt(cateringActiveMatch[1]);
        return await handleSetCateringActiveEvent(cateringId, request, env, cors.headers);
      }

      // Helper to forward verified admin media/ZIP requests to private grownotix-uploads Worker
      const forwardToUploads = async () => {
        const h = new Headers(request.headers);
        h.set("X-Internal-Gateway", "grownotix-api");
        return await env.UPLOADS_WORKER.fetch(new Request(request, { headers: h }));
      };

      // Catering logo upload / delete (delegated to grownotix-uploads Worker)
      const cateringLogoMatch = path.match(/^\/api\/caterings\/(\d+)\/logo$/);
      if (cateringLogoMatch) {
        if (env.UPLOADS_WORKER && (method === "POST" || method === "DELETE")) {
          return await forwardToUploads();
        }
        const cateringId = parsePositiveInt(cateringLogoMatch[1]);
        if (method === "POST") {
          return await handleUploadCateringLogo(cateringId, request, env, cors.headers);
        }
        if (method === "DELETE") {
          return await handleDeleteCateringLogo(cateringId, env, cors.headers);
        }
      }

      // Legacy alias kept for backwards compatibility
      if (path === "/api/catering-profile") {
        if (method === "GET") {
          return await handleGetCateringProfile(env, cors.headers);
        }
        if (method === "POST" || method === "PUT") {
          return await handleCreateCatering(request, env, cors.headers);
        }
      }

      // --- EVENTS CRUD ---
      if (method === "GET" && path === "/api/events") {
        return await handleListEvents(env, cors.headers);
      }
      if (method === "POST" && path === "/api/events") {
        return await handleCreateEvent(request, env, cors.headers);
      }

      const eventIdMatch = path.match(/^\/api\/events\/(\d+)$/);
      if (eventIdMatch) {
        const eventId = parsePositiveInt(eventIdMatch[1]);
        if (method === "GET") {
          return await handleGetEvent(eventId, env, cors.headers);
        }
        if (method === "PUT") {
          return await handleUpdateEvent(eventId, request, env, cors.headers);
        }
        if (method === "DELETE") {
          return await handleDeleteEvent(eventId, env, cors.headers);
        }
      }

      // Event OG Preview Image upload / delete (delegated to grownotix-uploads Worker)
      const eventPreviewAdminMatch = path.match(/^\/api\/events\/(\d+)\/preview-image$/);
      if (eventPreviewAdminMatch) {
        if (env.UPLOADS_WORKER && (method === "POST" || method === "DELETE")) {
          return await forwardToUploads();
        }
        const eventId = parsePositiveInt(eventPreviewAdminMatch[1]);
        if (method === "POST") {
          return await handleUploadEventPreviewImage(eventId, request, env, cors.headers);
        }
        if (method === "DELETE") {
          return await handleDeleteEventPreviewImage(eventId, env, cors.headers);
        }
      }

      // Menu Item Image upload (delegated to grownotix-uploads Worker)
      const menuItemImgUploadMatch = path.match(/^\/api\/events\/(\d+)\/menu-item-image$/);
      if (method === "POST" && menuItemImgUploadMatch) {
        if (env.UPLOADS_WORKER) return await forwardToUploads();
        const eventId = parsePositiveInt(menuItemImgUploadMatch[1]);
        return await handleUploadMenuItemImage(eventId, request, env, cors.headers);
      }

      // --- MENU BUILDER ---
      const menuMatch = path.match(/^\/api\/events\/(\d+)\/menu$/);
      if (menuMatch) {
        const eventId = parsePositiveInt(menuMatch[1]);
        if (method === "GET") {
          return await handleGetMenu(eventId, env, cors.headers);
        }
        if (method === "POST") {
          return await handleSaveMenu(eventId, request, env, cors.headers);
        }
      }

      // --- CUSTOM TEMPLATE ZIP UPLOAD & SAFE PREVIEW (delegated to grownotix-uploads Worker) ---
      const uploadZipMatch = path.match(/^\/api\/events\/(\d+)\/upload-zip$/);
      if (method === "POST" && uploadZipMatch) {
        if (env.UPLOADS_WORKER) return await forwardToUploads();
        const eventId = parsePositiveInt(uploadZipMatch[1]);
        return await handleUploadZip(eventId, request, env, cors.headers);
      }

      const templateInfoMatch = path.match(/^\/api\/events\/(\d+)\/custom-template$/);
      if (templateInfoMatch) {
        if (env.UPLOADS_WORKER && (method === "GET" || method === "DELETE")) {
          return await forwardToUploads();
        }
        const eventId = parsePositiveInt(templateInfoMatch[1]);
        if (method === "GET") {
          return await handleGetCustomTemplatePreview(eventId, env, cors.headers);
        }
        if (method === "DELETE") {
          return await handleDeleteCustomTemplate(eventId, env, cors.headers);
        }
      }

      // --- QR MANAGEMENT ---
      if (method === "GET" && path === "/api/qr") {
        return await handleListQrCodes(env, cors.headers);
      }
      if (method === "GET" && path === "/api/qr/next-number") {
        let cateringId = parsePositiveInt(url.searchParams.get("catering_id"));
        const forQrId = sanitizeString(url.searchParams.get("qr_id") || "", 48);
        if (!cateringId && forQrId && isValidQrId(forQrId)) {
          const qrRow = await env.DB.prepare(
            `SELECT COALESCE(q.catering_id, e.catering_id) AS catering_id
             FROM qr_codes q
             LEFT JOIN events e ON e.id = q.active_event_id
             WHERE q.qr_id = ?`
          )
            .bind(forQrId)
            .first();
          cateringId = qrRow?.catering_id ? Number(qrRow.catering_id) : null;
        }
        const nextNum = await generateNextQrNumber(env, cateringId || null);
        return jsonResponse({ next_number: nextNum, catering_id: cateringId || null }, 200, cors.headers);
      }
      if (method === "POST" && path === "/api/qr/assign") {
        return await handleAssignQr(request, env, cors.headers);
      }
      if (method === "PUT" && path === "/api/qr/design") {
        return await handleSaveQrDesign(request, env, cors.headers);
      }
      const qrDesignMatch = path.match(/^\/api\/qr\/([^/]+)\/design$/);
      if (method === "PUT" && qrDesignMatch) {
        const qrId = decodeURIComponent(qrDesignMatch[1]);
        return await handleSaveSingleQrDesign(qrId, request, env, cors.headers);
      }
      const qrNumberMatch = path.match(/^\/api\/qr\/([^/]+)\/number$/);
      if (method === "PUT" && qrNumberMatch) {
        const qrId = decodeURIComponent(qrNumberMatch[1]);
        return await handleSetQrNumber(qrId, request, env, cors.headers);
      }
      const qrLogoToggleMatch = path.match(/^\/api\/qr\/([^/]+)\/logo$/);
      if (method === "PUT" && qrLogoToggleMatch) {
        const qrId = decodeURIComponent(qrLogoToggleMatch[1]);
        return await handleSetQrLogo(qrId, request, env, cors.headers);
      }
      if (method === "DELETE" && qrLookupMatch) {
        const qrId = decodeURIComponent(qrLookupMatch[1]);
        return await handleDeleteQr(qrId, env, cors.headers);
      }

      // --- REVIEWS VIEWER (reads directly from R2 reviews/ bucket, including archived deleted events) ---
      if (method === "GET" && path === "/api/reviews") {
        return await handleListAllReviewsFromR2(env, cors.headers);
      }
      const reviewsMatch = path.match(/^\/api\/reviews\/(\d+)$/);
      if (method === "GET" && reviewsMatch) {
        const eventId = parsePositiveInt(reviewsMatch[1]);
        return await handleGetReviews(eventId, env, cors.headers);
      }

      return jsonResponse({ error: "Endpoint not found." }, 404, cors.headers);
    } catch (err) {
      console.error("Unhandled Worker error:", err);
      return jsonResponse({ error: "Internal server error." }, 500, cors.headers);
    }
  },
};

/* ============================================================================
 * CORS & RESPONSE HELPERS
 * ============================================================================ */

function resolveCors(request, env, options = {}) {
  const origin = request.headers.get("Origin");
  const rawAllowed = String(env.ALLOWED_ORIGIN || "");
  const allowedList = rawAllowed
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  if (!origin) {
    return { originPresent: false, allowed: true, headers: { "X-Content-Type-Options": "nosniff" } };
  }

  const normalizedOrigin = origin.trim().replace(/\/+$/, "");
  const isSameOrigin =
    Boolean(options.allowSameOrigin) &&
    Boolean(options.requestOriginUrl) &&
    normalizedOrigin === options.requestOriginUrl;
  const allowed = isSameOrigin || allowedList.includes(normalizedOrigin);

  if (!allowed) {
    return {
      originPresent: true,
      allowed: false,
      headers: {
        Vary: "Origin",
        "X-Content-Type-Options": "nosniff",
      },
    };
  }

  return {
    originPresent: true,
    allowed: true,
    headers: {
      "Access-Control-Allow-Origin": normalizedOrigin,
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
      "X-Content-Type-Options": "nosniff",
    },
  };
}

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

async function readJsonBody(request) {
  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return { error: "Content-Type must be application/json." };
  }
  try {
    const data = await request.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { error: "Request body must be a JSON object." };
    }
    return { data };
  } catch {
    return { error: "Invalid JSON body." };
  }
}

function parsePositiveInt(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function sanitizeString(value, maxLen = 500) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

/* ============================================================================
 * AUTHENTICATION & PASSWORD HASHING (Web Crypto PBKDF2 + HS256 JWT)
 * ============================================================================ */

async function handleAdminLogin(request, env, corsHeaders) {
  if (!env.AUTH_SECRET || String(env.AUTH_SECRET).length < 16) {
    return jsonResponse(
      { error: "Server auth secret is not configured. Set AUTH_SECRET via wrangler secret put AUTH_SECRET." },
      500,
      corsHeaders
    );
  }

  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const username = sanitizeString(parsed.data.username, 64);
  const password = typeof parsed.data.password === "string" ? parsed.data.password : "";

  if (!username || !password) {
    return jsonResponse({ error: "Username and password are required." }, 400, corsHeaders);
  }

  const admin = await env.DB.prepare(
    "SELECT id, username, password_hash FROM admins WHERE username = ? LIMIT 1"
  )
    .bind(username)
    .first();

  if (!admin) {
    // Perform a dummy PBKDF2 check so timing is similar for nonexistent users
    await verifyPassword(password, `pbkdf2$${PBKDF2_ITERATIONS}$${"0".repeat(32)}$${"0".repeat(64)}`);
    return jsonResponse({ error: "Invalid username or password." }, 401, corsHeaders);
  }

  const isValid = await verifyPassword(password, admin.password_hash);
  if (!isValid) {
    return jsonResponse({ error: "Invalid username or password." }, 401, corsHeaders);
  }

  const now = Math.floor(Date.now() / 1000);
  const exp = now + TOKEN_TTL_SECONDS;
  const token = await signJwt({ sub: admin.id, username: admin.username, iat: now, exp }, env.AUTH_SECRET);

  return jsonResponse(
    {
      token,
      expires_at: exp,
      admin: { id: admin.id, username: admin.username },
    },
    200,
    corsHeaders
  );
}

async function requireAdminAuth(request, env) {
  if (!env.AUTH_SECRET || String(env.AUTH_SECRET).length < 16) {
    return { status: 500, error: "Server AUTH_SECRET is not configured." };
  }

  const authHeader = request.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return { status: 401, error: "Missing or invalid Authorization header." };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return { status: 401, error: "Authentication token is empty." };
  }

  const payload = await verifyJwt(token, env.AUTH_SECRET);
  if (!payload || payload.role === "caterer" || typeof payload.username !== "string") {
    return { status: 401, error: "Invalid or expired authentication token." };
  }

  return { admin: payload };
}

async function requireCatererAuth(request, env) {
  if (!env.AUTH_SECRET || String(env.AUTH_SECRET).length < 16) {
    return { status: 500, error: "Server AUTH_SECRET is not configured." };
  }

  const authHeader = request.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return { status: 401, error: "Missing or invalid Authorization header." };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return { status: 401, error: "Authentication token is empty." };
  }

  const payload = await verifyJwt(token, env.AUTH_SECRET);
  if (!payload || payload.role !== "caterer" || !parsePositiveInt(payload.catering_id)) {
    return { status: 401, error: "Invalid or expired catering session." };
  }

  return { caterer: payload };
}

async function verifyPassword(password, storedHash) {
  if (typeof storedHash !== "string") return false;
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;

  const iterations = Number(parts[1]);
  const saltHex = parts[2];
  const expectedHashHex = parts[3];

  if (!Number.isInteger(iterations) || iterations < 10000 || iterations > PBKDF2_ITERATIONS) {
    return false;
  }

  const salt = hexToBytes(saltHex);
  const expectedHash = hexToBytes(expectedHashHex);
  if (!salt || !expectedHash || salt.length < 8 || expectedHash.length !== 32) {
    return false;
  }

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const derivedBits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    keyMaterial,
    256
  );

  return timingSafeEqual(new Uint8Array(derivedBits), expectedHash);
}

async function signJwt(payload, secret) {
  const headerB64 = base64UrlEncode(textEncoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payloadB64 = base64UrlEncode(textEncoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerB64}.${payloadB64}`;

  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, textEncoder.encode(signingInput));
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

async function verifyJwt(token, secret) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  const sigBytes = base64UrlDecode(sigB64);
  if (!sigBytes) return null;

  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const isValid = await crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes,
    textEncoder.encode(`${headerB64}.${payloadB64}`)
  );
  if (!isValid) return null;

  const headerRaw = base64UrlDecode(headerB64);
  const payloadRaw = base64UrlDecode(payloadB64);
  if (!headerRaw || !payloadRaw) return null;

  try {
    const header = JSON.parse(textDecoder.decode(headerRaw));
    if (header.alg !== "HS256" || header.typ !== "JWT") return null;

    const payload = JSON.parse(textDecoder.decode(payloadRaw));
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || payload.exp <= now) return null;
    if (payload.role === "caterer") {
      if (!parsePositiveInt(payload.catering_id)) return null;
      return payload;
    }
    if (!payload.sub || typeof payload.username !== "string") return null;
    return payload;
  } catch {
    return null;
  }
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64UrlEncode(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]+$/.test(str)) return null;
  try {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/* ============================================================================
 * EVENTS CRUD
 * ============================================================================ */

function isValidIsoDate(dateStr) {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
}

function buildEventPreviewUrl(eventId, updatedAt) {
  return `/api/events/${eventId}/preview-image?v=${encodeURIComponent(updatedAt || "")}`;
}

async function handleListEvents(env, corsHeaders) {
  const { results } = await env.DB.prepare(
    `SELECT
       e.id, e.catering_id, c.catering_name,
       (SELECT q.qr_id FROM qr_codes q WHERE q.active_event_id = e.id ORDER BY q.created_at ASC, q.qr_id ASC LIMIT 1) AS event_qr_id,
       (SELECT q.qr_number FROM qr_codes q WHERE q.active_event_id = e.id ORDER BY q.created_at ASC, q.qr_id ASC LIMIT 1) AS event_qr_number,
       e.name, e.event_date, e.notes, e.template_id, e.custom_zip_url, e.is_active,
       e.preview_image_r2_path, e.preview_image_updated_at,
       (SELECT COUNT(*) FROM qr_codes q WHERE q.active_event_id = e.id) AS qr_count,
       (SELECT COUNT(*) FROM reviews r WHERE r.event_id = e.id) AS review_count,
       (SELECT ROUND(AVG(r.rating), 2) FROM reviews r WHERE r.event_id = e.id) AS avg_rating,
       (SELECT uploaded_at FROM custom_templates ct WHERE ct.event_id = e.id ORDER BY ct.uploaded_at DESC, ct.id DESC LIMIT 1) AS custom_template_uploaded_at
     FROM events e
     LEFT JOIN caterings c ON c.id = e.catering_id
     ORDER BY e.event_date DESC, e.id DESC`
  ).all();

  const events = (results || []).map((ev) => ({
    ...ev,
    preview_image_url: ev.preview_image_r2_path
      ? buildEventPreviewUrl(ev.id, ev.preview_image_updated_at)
      : "",
  }));

  return jsonResponse({ events }, 200, corsHeaders);
}

async function handleGetEvent(eventId, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);

  const row = await env.DB.prepare(
    `SELECT
       e.id, e.catering_id, c.catering_name, c.logo_r2_path AS catering_logo_r2_path, c.updated_at AS catering_updated_at,
       (SELECT q.qr_id FROM qr_codes q WHERE q.active_event_id = e.id ORDER BY q.created_at ASC, q.qr_id ASC LIMIT 1) AS event_qr_id,
       (SELECT q.qr_number FROM qr_codes q WHERE q.active_event_id = e.id ORDER BY q.created_at ASC, q.qr_id ASC LIMIT 1) AS event_qr_number,
       e.name, e.event_date, e.notes, e.template_id, e.custom_zip_url, e.is_active,
       e.preview_image_r2_path, e.preview_image_updated_at,
       (SELECT COUNT(*) FROM qr_codes q WHERE q.active_event_id = e.id) AS qr_count,
       (SELECT COUNT(*) FROM reviews r WHERE r.event_id = e.id) AS review_count,
       (SELECT ROUND(AVG(r.rating), 2) FROM reviews r WHERE r.event_id = e.id) AS avg_rating,
       (SELECT uploaded_at FROM custom_templates ct WHERE ct.event_id = e.id ORDER BY ct.uploaded_at DESC, ct.id DESC LIMIT 1) AS custom_template_uploaded_at
     FROM events e
     LEFT JOIN caterings c ON c.id = e.catering_id
     WHERE e.id = ?`
  )
    .bind(eventId)
    .first();

  if (!row) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);

  return jsonResponse(
    {
      event: {
        ...row,
        preview_image_url: row.preview_image_r2_path
          ? buildEventPreviewUrl(row.id, row.preview_image_updated_at)
          : "",
      },
    },
    200,
    corsHeaders
  );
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

async function resolveOptionalCateringId(raw, env) {
  if (raw === undefined || raw === null || raw === "") return { ok: true, cateringId: null };
  const id = parsePositiveInt(raw);
  if (!id) return { ok: false, error: "Invalid catering_id." };
  const exists = await env.DB.prepare("SELECT id FROM caterings WHERE id = ?").bind(id).first();
  if (!exists) return { ok: false, error: "Selected catering not found." };
  return { ok: true, cateringId: id };
}

async function generateTimestampEventId(env) {
  // Format current time in IST (UTC+5:30) as numeric YYMMDDHHMMSS (e.g. 261229220528)
  // Well within JS MAX_SAFE_INTEGER and SQLite 64-bit INTEGER PRIMARY KEY, and collision-safe.
  const istMs = Date.now() + 330 * 60 * 1000;
  const d = new Date(istMs);
  const pad = (n) => String(n).padStart(2, "0");
  const baseStr =
    pad(d.getUTCFullYear() % 100) +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds());
  let candidate = Number(baseStr);

  for (let i = 0; i < 20; i++) {
    const exists = await env.DB.prepare("SELECT id FROM events WHERE id = ?")
      .bind(candidate)
      .first();
    if (!exists) return candidate;
    candidate += 1;
  }
  return candidate;
}

async function handleCreateEvent(request, env, corsHeaders) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const name = sanitizeString(parsed.data.name, 120);
  const eventDate = sanitizeString(parsed.data.event_date, 20);
  const notes = sanitizeString(parsed.data.notes ?? "", 2000);
  const templateId = sanitizeString(parsed.data.template_id ?? "default", 64) || "default";
  const isActive = parsed.data.is_active === false || parsed.data.is_active === 0 ? 0 : 1;

  if (!name) return jsonResponse({ error: "Event name is required." }, 400, corsHeaders);
  if (!isValidIsoDate(eventDate)) {
    return jsonResponse({ error: "event_date must be in YYYY-MM-DD format." }, 400, corsHeaders);
  }

  const catCheck = await resolveOptionalCateringId(parsed.data.catering_id, env);
  if (!catCheck.ok) return jsonResponse({ error: catCheck.error }, 400, corsHeaders);

  const newEventId = await generateTimestampEventId(env);

  await env.DB.prepare(
    `INSERT INTO events (id, catering_id, name, event_date, notes, template_id, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(newEventId, catCheck.cateringId, name, eventDate, notes, templateId, isActive)
    .run();

  // Every event automatically gets its OWN separate QR code & live link (locked to its catering)
  const eventQrId = generateQrId();
  const nextQrNumber = await generateNextQrNumber(env, catCheck.cateringId);
  await env.DB.prepare(
    "INSERT INTO qr_codes (qr_id, catering_id, active_event_id, qr_number) VALUES (?, ?, ?, ?)"
  )
    .bind(eventQrId, catCheck.cateringId, newEventId, nextQrNumber)
    .run();

  const created = await env.DB.prepare(
    `SELECT e.id, e.catering_id, c.catering_name, e.name, e.event_date, e.notes, e.template_id, e.custom_zip_url, e.is_active,
            ? AS event_qr_id
     FROM events e
     LEFT JOIN caterings c ON c.id = e.catering_id
     WHERE e.id = ?`
  )
    .bind(eventQrId, newEventId)
    .first();

  return jsonResponse({ event: created }, 201, corsHeaders);
}

async function handleUpdateEvent(eventId, request, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);

  const existing = await env.DB.prepare(
    "SELECT id, catering_id, name, event_date, notes, template_id, custom_zip_url, is_active FROM events WHERE id = ?"
  )
    .bind(eventId)
    .first();
  if (!existing) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);

  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const name = parsed.data.name !== undefined ? sanitizeString(parsed.data.name, 120) : existing.name;
  const eventDate =
    parsed.data.event_date !== undefined ? sanitizeString(parsed.data.event_date, 20) : existing.event_date;
  const notes = parsed.data.notes !== undefined ? sanitizeString(parsed.data.notes, 2000) : existing.notes;
  const templateId =
    parsed.data.template_id !== undefined
      ? sanitizeString(parsed.data.template_id, 64) || "default"
      : existing.template_id;
  const isActive =
    parsed.data.is_active !== undefined
      ? parsed.data.is_active === false || parsed.data.is_active === 0
        ? 0
        : 1
      : existing.is_active;

  let cateringId = existing.catering_id;
  if (parsed.data.catering_id !== undefined) {
    const catCheck = await resolveOptionalCateringId(parsed.data.catering_id, env);
    if (!catCheck.ok) return jsonResponse({ error: catCheck.error }, 400, corsHeaders);
    cateringId = catCheck.cateringId;
  }

  if (!name) return jsonResponse({ error: "Event name cannot be empty." }, 400, corsHeaders);
  if (!isValidIsoDate(eventDate)) {
    return jsonResponse({ error: "event_date must be in YYYY-MM-DD format." }, 400, corsHeaders);
  }

  await env.DB.prepare(
    `UPDATE events
     SET catering_id = ?, name = ?, event_date = ?, notes = ?, template_id = ?, is_active = ?
     WHERE id = ?`
  )
    .bind(cateringId, name, eventDate, notes, templateId, isActive, eventId)
    .run();

  const updated = await env.DB.prepare(
    `SELECT e.id, e.catering_id, c.catering_name, e.name, e.event_date, e.notes, e.template_id, e.custom_zip_url, e.is_active
     FROM events e
     LEFT JOIN caterings c ON c.id = e.catering_id
     WHERE e.id = ?`
  )
    .bind(eventId)
    .first();

  return jsonResponse({ event: updated }, 200, corsHeaders);
}

async function handleDeleteEvent(eventId, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);

  const existing = await env.DB.prepare("SELECT id, preview_image_r2_path FROM events WHERE id = ?").bind(eventId).first();
  if (!existing) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);

  // Clean up R2 files for this event's custom templates and OG preview image ONLY.
  // Reviews JSON in R2 is kept PERMANENTLY as an archive even after the event is deleted.
  const { results: templates } = await env.DB.prepare(
    "SELECT r2_path FROM custom_templates WHERE event_id = ?"
  )
    .bind(eventId)
    .all();

  if (env.UPLOADS) {
    if (existing.preview_image_r2_path) {
      try {
        await env.UPLOADS.delete(existing.preview_image_r2_path);
      } catch (err) {
        console.error("Failed to delete event preview image from R2:", err);
      }
    }
    try {
      const listed = await env.UPLOADS.list({ prefix: `menu-item-images/event-${eventId}/` });
      for (const obj of listed.objects || []) {
        await env.UPLOADS.delete(obj.key);
      }
    } catch (err) {
      console.error("Failed to clean up menu item images from R2:", err);
    }
    if (Array.isArray(templates)) {
      for (const row of templates) {
        if (row.r2_path) {
          try {
            await env.UPLOADS.delete(row.r2_path);
          } catch (err) {
            console.error("Failed to delete R2 object:", row.r2_path, err);
          }
        }
      }
    }

    // Ensure the latest reviews snapshot is archived permanently in R2 before removing D1 rows
    try {
      const payload = await buildEventReviewsPayloadFromD1(env, eventId);
      if (payload && payload.reviews.length > 0) {
        payload.event_deleted = true;
        payload.event_deleted_at = new Date().toISOString();
        await env.UPLOADS.put(getEventReviewsR2Key(eventId), JSON.stringify(payload, null, 2), {
          httpMetadata: { contentType: "application/json; charset=utf-8" },
        });
      }
    } catch (err) {
      console.error("Failed to archive event reviews JSON to R2 before delete:", err);
    }
  }

  // Unassign any QR codes referencing this event (keeps physical QR codes alive for reuse!)
  await env.DB.batch([
    env.DB.prepare("UPDATE qr_codes SET active_event_id = NULL WHERE active_event_id = ?").bind(eventId),
    env.DB.prepare("DELETE FROM menus WHERE event_id = ?").bind(eventId),
    env.DB.prepare("DELETE FROM reviews WHERE event_id = ?").bind(eventId),
    env.DB.prepare("DELETE FROM custom_templates WHERE event_id = ?").bind(eventId),
    env.DB.prepare("DELETE FROM events WHERE id = ?").bind(eventId),
  ]);

  return jsonResponse({ deleted: true, id: eventId }, 200, corsHeaders);
}

/* ============================================================================
 * MENU BUILDER
 * ============================================================================ */

async function handleGetMenu(eventId, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);

  const event = await env.DB.prepare(
    "SELECT id, name, event_date, custom_zip_url FROM events WHERE id = ?"
  )
    .bind(eventId)
    .first();
  if (!event) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);

  const row = await env.DB.prepare(
    "SELECT id, event_id, menu_json FROM menus WHERE event_id = ?"
  )
    .bind(eventId)
    .first();

  let menu = { sections: [] };
  if (row && row.menu_json) {
    try {
      const parsed = JSON.parse(row.menu_json);
      if (parsed && Array.isArray(parsed.sections)) {
        menu = parsed;
      }
    } catch {
      menu = { sections: [] };
    }
  }

  return jsonResponse({ event, menu }, 200, corsHeaders);
}

async function handleSaveMenu(eventId, request, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);

  const event = await env.DB.prepare("SELECT id FROM events WHERE id = ?").bind(eventId).first();
  if (!event) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);

  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const rawMenu = parsed.data.menu || parsed.data;
  if (!rawMenu || !Array.isArray(rawMenu.sections)) {
    return jsonResponse({ error: "Menu payload must include a 'sections' array." }, 400, corsHeaders);
  }
  if (rawMenu.sections.length > 50) {
    return jsonResponse({ error: "A menu cannot contain more than 50 sections." }, 400, corsHeaders);
  }

  const normalizedSections = [];
  for (let i = 0; i < rawMenu.sections.length; i++) {
    const sec = rawMenu.sections[i];
    if (!sec || typeof sec !== "object") {
      return jsonResponse({ error: `Section #${i + 1} is invalid.` }, 400, corsHeaders);
    }
    const title = sanitizeString(sec.title ?? sec.name, 100);
    if (!title) {
      return jsonResponse({ error: `Section #${i + 1} requires a title.` }, 400, corsHeaders);
    }

    const rawItems = Array.isArray(sec.items) ? sec.items : [];
    if (rawItems.length > 100) {
      return jsonResponse({ error: `Section "${title}" cannot exceed 100 items.` }, 400, corsHeaders);
    }

    const normalizedItems = [];
    for (let j = 0; j < rawItems.length; j++) {
      const item = rawItems[j];
      if (!item || typeof item !== "object") {
        return jsonResponse({ error: `Item #${j + 1} in "${title}" is invalid.` }, 400, corsHeaders);
      }
      const name = sanitizeString(item.name, 120);
      if (!name) {
        return jsonResponse({ error: `Item #${j + 1} in "${title}" requires a name.` }, 400, corsHeaders);
      }
      const description = sanitizeString(item.description ?? "", 500);
      let price = "";
      if (item.price !== undefined && item.price !== null && String(item.price).trim() !== "") {
        const numericPrice = Number(item.price);
        if (!Number.isFinite(numericPrice) || numericPrice < 0 || numericPrice > 1000000) {
          return jsonResponse({ error: `Invalid price for item "${name}".` }, 400, corsHeaders);
        }
        price = Math.round(numericPrice * 100) / 100;
      }
      const imageUrl = sanitizeString(item.image_url ?? "", 300);
      const imageR2Path = sanitizeString(item.image_r2_path ?? "", 300);
      const safeImageUrl =
        imageUrl && (/^\/api\/menu-item-images\/\d+\/[a-zA-Z0-9._-]+$/.test(imageUrl) || /^https?:\/\//i.test(imageUrl))
          ? imageUrl
          : "";
      const safeImageR2 =
        imageR2Path && /^menu-item-images\/event-\d+\/[a-zA-Z0-9._-]+$/.test(imageR2Path)
          ? imageR2Path
          : "";
      normalizedItems.push({
        name,
        description,
        price,
        ...(safeImageUrl ? { image_url: safeImageUrl } : {}),
        ...(safeImageR2 ? { image_r2_path: safeImageR2 } : {}),
      });
    }

    normalizedSections.push({ title, items: normalizedItems });
  }

  const menuJson = JSON.stringify({ sections: normalizedSections });
  if (textEncoder.encode(menuJson).length > MAX_MENU_BYTES) {
    return jsonResponse({ error: "Menu JSON exceeds the 100 KB limit." }, 413, corsHeaders);
  }

  await env.DB.prepare(
    `INSERT INTO menus (event_id, menu_json)
     VALUES (?, ?)
     ON CONFLICT(event_id) DO UPDATE SET menu_json = excluded.menu_json`
  )
    .bind(eventId, menuJson)
    .run();

  return jsonResponse({ saved: true, event_id: eventId, menu: { sections: normalizedSections } }, 200, corsHeaders);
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

/* ============================================================================
 * QR CODE MANAGEMENT
 * ============================================================================ */

function isValidQrId(qrId) {
  return typeof qrId === "string" && /^[a-zA-Z0-9_-]{3,48}$/.test(qrId);
}

function generateQrId() {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789"; // avoids confusing 0/O/1/l/I
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = "qr-";
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

const DEFAULT_QR_DESIGN = {
  bodyShape: "square",
  eyeFrameShape: "square",
  eyeBallShape: "square",
  colorId: "grownotix",
  showFrame: false,
};

async function readQrDesignSetting(env) {
  try {
    const row = await env.DB.prepare("SELECT value_json FROM app_settings WHERE key = 'qr_design'").first();
    if (!row || !row.value_json) return { ...DEFAULT_QR_DESIGN };
    const parsed = JSON.parse(row.value_json);
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_QR_DESIGN };
    return {
      bodyShape: sanitizeString(parsed.bodyShape || DEFAULT_QR_DESIGN.bodyShape, 40) || DEFAULT_QR_DESIGN.bodyShape,
      eyeFrameShape: sanitizeString(parsed.eyeFrameShape || DEFAULT_QR_DESIGN.eyeFrameShape, 40) || DEFAULT_QR_DESIGN.eyeFrameShape,
      eyeBallShape: sanitizeString(parsed.eyeBallShape || DEFAULT_QR_DESIGN.eyeBallShape, 40) || DEFAULT_QR_DESIGN.eyeBallShape,
      colorId: sanitizeString(parsed.colorId || DEFAULT_QR_DESIGN.colorId, 40) || DEFAULT_QR_DESIGN.colorId,
      showFrame: Boolean(parsed.showFrame),
    };
  } catch {
    return { ...DEFAULT_QR_DESIGN };
  }
}

async function handleSaveQrDesign(request, env, corsHeaders) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const safeDesign = {
    bodyShape: sanitizeString(parsed.data.bodyShape || DEFAULT_QR_DESIGN.bodyShape, 40) || DEFAULT_QR_DESIGN.bodyShape,
    eyeFrameShape: sanitizeString(parsed.data.eyeFrameShape || DEFAULT_QR_DESIGN.eyeFrameShape, 40) || DEFAULT_QR_DESIGN.eyeFrameShape,
    eyeBallShape: sanitizeString(parsed.data.eyeBallShape || DEFAULT_QR_DESIGN.eyeBallShape, 40) || DEFAULT_QR_DESIGN.eyeBallShape,
    colorId: sanitizeString(parsed.data.colorId || DEFAULT_QR_DESIGN.colorId, 40) || DEFAULT_QR_DESIGN.colorId,
    showFrame: Boolean(parsed.data.showFrame),
  };

  await env.DB.prepare(
    `INSERT INTO app_settings (key, value_json, updated_at)
     VALUES ('qr_design', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
  )
    .bind(JSON.stringify(safeDesign))
    .run();

  return jsonResponse({ saved: true, qr_design: safeDesign }, 200, corsHeaders);
}

async function handleSetQrLogo(qrId, request, env, corsHeaders) {
  if (!isValidQrId(qrId)) {
    return jsonResponse({ error: "Invalid qr_id format." }, 400, corsHeaders);
  }
  const existing = await env.DB.prepare("SELECT qr_id FROM qr_codes WHERE qr_id = ?").bind(qrId).first();
  if (!existing) {
    return jsonResponse({ error: "QR code not found." }, 404, corsHeaders);
  }

  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const showLogo = parsed.data.show_logo ? 1 : 0;
  await env.DB.prepare("UPDATE qr_codes SET show_logo = ? WHERE qr_id = ?")
    .bind(showLogo, qrId)
    .run();

  return jsonResponse({ saved: true, qr_id: qrId, show_logo: showLogo }, 200, corsHeaders);
}

function sanitizeQrDesignObject(raw) {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_QR_DESIGN };
  return {
    bodyShape: sanitizeString(raw.bodyShape || DEFAULT_QR_DESIGN.bodyShape, 40) || DEFAULT_QR_DESIGN.bodyShape,
    eyeFrameShape: sanitizeString(raw.eyeFrameShape || DEFAULT_QR_DESIGN.eyeFrameShape, 40) || DEFAULT_QR_DESIGN.eyeFrameShape,
    eyeBallShape: sanitizeString(raw.eyeBallShape || DEFAULT_QR_DESIGN.eyeBallShape, 40) || DEFAULT_QR_DESIGN.eyeBallShape,
    colorId: sanitizeString(raw.colorId || DEFAULT_QR_DESIGN.colorId, 40) || DEFAULT_QR_DESIGN.colorId,
    showFrame: Boolean(raw.showFrame),
  };
}

function parseQrDesignJson(designJson, fallback) {
  if (!designJson) return { ...(fallback || DEFAULT_QR_DESIGN) };
  try {
    return sanitizeQrDesignObject(JSON.parse(designJson));
  } catch {
    return { ...(fallback || DEFAULT_QR_DESIGN) };
  }
}

function normalizeQrNumber(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  const s = String(raw).trim();
  if (!s) return { ok: true, value: null };
  if (/^\d{1}$/.test(s)) return { ok: true, value: `0${s}` };
  if (/^\d{2}$/.test(s)) return { ok: true, value: s };
  return { ok: false, error: "QR number must be exactly two digits (00–99)." };
}

async function generateNextQrNumber(env, cateringId = null) {
  let results;
  if (cateringId !== null && cateringId !== undefined) {
    ({ results } = await env.DB.prepare(
      `SELECT q.qr_number
       FROM qr_codes q
       LEFT JOIN events e ON e.id = q.active_event_id
       WHERE q.qr_number IS NOT NULL AND q.qr_number != ''
         AND COALESCE(q.catering_id, e.catering_id) = ?`
    )
      .bind(Number(cateringId))
      .all());
  } else {
    ({ results } = await env.DB.prepare(
      `SELECT q.qr_number
       FROM qr_codes q
       LEFT JOIN events e ON e.id = q.active_event_id
       WHERE q.qr_number IS NOT NULL AND q.qr_number != ''
         AND COALESCE(q.catering_id, e.catering_id) IS NULL`
    ).all());
  }
  const used = new Set((results || []).map((r) => String(r.qr_number).trim()));
  for (let n = 1; n <= 99; n++) {
    const candidate = String(n).padStart(2, "0");
    if (!used.has(candidate)) return candidate;
  }
  if (!used.has("00")) return "00";
  return "01";
}

async function findDuplicateQrNumberInCatering(env, cateringId, qrNumber, excludeQrId = "") {
  if (!qrNumber) return null;
  if (cateringId !== null && cateringId !== undefined) {
    return await env.DB.prepare(
      `SELECT q.qr_id, e.name AS event_name
       FROM qr_codes q
       LEFT JOIN events e ON e.id = q.active_event_id
       WHERE q.qr_number = ?
         AND q.qr_id != ?
         AND COALESCE(q.catering_id, e.catering_id) = ?
       LIMIT 1`
    )
      .bind(qrNumber, excludeQrId || "", Number(cateringId))
      .first();
  }
  return await env.DB.prepare(
    `SELECT q.qr_id, e.name AS event_name
     FROM qr_codes q
     LEFT JOIN events e ON e.id = q.active_event_id
     WHERE q.qr_number = ?
       AND q.qr_id != ?
       AND COALESCE(q.catering_id, e.catering_id) IS NULL
     LIMIT 1`
  )
    .bind(qrNumber, excludeQrId || "")
    .first();
}

async function handleSetQrNumber(qrId, request, env, corsHeaders) {
  if (!isValidQrId(qrId)) {
    return jsonResponse({ error: "Invalid qr_id format." }, 400, corsHeaders);
  }
  const existing = await env.DB.prepare(
    `SELECT q.qr_id, COALESCE(q.catering_id, e.catering_id) AS catering_id
     FROM qr_codes q
     LEFT JOIN events e ON e.id = q.active_event_id
     WHERE q.qr_id = ?`
  )
    .bind(qrId)
    .first();
  if (!existing) {
    return jsonResponse({ error: "QR code not found." }, 404, corsHeaders);
  }
  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const cateringId = existing.catering_id ? Number(existing.catering_id) : null;
  let nextNum = null;
  if (parsed.data.auto) {
    nextNum = await generateNextQrNumber(env, cateringId);
  } else {
    const checked = normalizeQrNumber(parsed.data.qr_number);
    if (!checked.ok) return jsonResponse({ error: checked.error }, 400, corsHeaders);
    nextNum = checked.value;
    if (nextNum) {
      const dup = await findDuplicateQrNumberInCatering(env, cateringId, nextNum, qrId);
      if (dup) {
        return jsonResponse(
          { error: `QR number "${nextNum}" is already used in this catering${dup.event_name ? ` (${dup.event_name})` : ""}.` },
          409,
          corsHeaders
        );
      }
    }
  }

  await env.DB.prepare("UPDATE qr_codes SET qr_number = ? WHERE qr_id = ?")
    .bind(nextNum, qrId)
    .run();

  return jsonResponse({ saved: true, qr_id: qrId, qr_number: nextNum }, 200, corsHeaders);
}

async function handleSaveSingleQrDesign(qrId, request, env, corsHeaders) {
  if (!isValidQrId(qrId)) {
    return jsonResponse({ error: "Invalid qr_id format." }, 400, corsHeaders);
  }
  const existing = await env.DB.prepare(
    `SELECT q.qr_id, q.qr_number, COALESCE(q.catering_id, e.catering_id) AS catering_id
     FROM qr_codes q
     LEFT JOIN events e ON e.id = q.active_event_id
     WHERE q.qr_id = ?`
  )
    .bind(qrId)
    .first();
  if (!existing) {
    return jsonResponse({ error: "QR code not found." }, 404, corsHeaders);
  }
  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const cateringId = existing.catering_id ? Number(existing.catering_id) : null;
  const safeDesign = sanitizeQrDesignObject(parsed.data);
  let qrNumber = existing.qr_number || null;
  if (parsed.data.qr_number !== undefined) {
    const checked = normalizeQrNumber(parsed.data.qr_number);
    if (!checked.ok) return jsonResponse({ error: checked.error }, 400, corsHeaders);
    qrNumber = checked.value;
    if (qrNumber) {
      const dup = await findDuplicateQrNumberInCatering(env, cateringId, qrNumber, qrId);
      if (dup) {
        return jsonResponse(
          { error: `QR number "${qrNumber}" is already used in this catering${dup.event_name ? ` (${dup.event_name})` : ""}.` },
          409,
          corsHeaders
        );
      }
    }
  }

  await env.DB.prepare("UPDATE qr_codes SET design_json = ?, qr_number = ? WHERE qr_id = ?")
    .bind(JSON.stringify(safeDesign), qrNumber, qrId)
    .run();

  return jsonResponse({ saved: true, qr_id: qrId, design: safeDesign, qr_number: qrNumber }, 200, corsHeaders);
}

async function handleListQrCodes(env, corsHeaders) {
  const { results } = await env.DB.prepare(
    `SELECT
       q.qr_id, q.active_event_id, q.qr_number, COALESCE(q.show_logo, 0) AS show_logo, q.design_json, q.created_at,
       e.name AS event_name, e.event_date AS event_date, e.is_active AS event_is_active,
       COALESCE(q.catering_id, e.catering_id) AS catering_id,
       ec.catering_name AS catering_name,
       ec.logo_r2_path AS catering_logo_r2_path, ec.updated_at AS catering_updated_at
     FROM qr_codes q
     LEFT JOIN events e ON e.id = q.active_event_id
     LEFT JOIN caterings ec ON ec.id = COALESCE(q.catering_id, e.catering_id)
     ORDER BY q.created_at DESC, q.qr_id ASC`
  ).all();

  const defaultDesign = { ...DEFAULT_QR_DESIGN };
  const qrCodes = (results || []).map((row) => {
    const { design_json, ...rest } = row;
    return {
      ...rest,
      design: parseQrDesignJson(design_json, defaultDesign),
    };
  });

  return jsonResponse({ qr_codes: qrCodes, qr_design: defaultDesign }, 200, corsHeaders);
}

async function handleGetQrById(qrId, env, corsHeaders) {
  if (!isValidQrId(qrId)) {
    return jsonResponse({ error: "Invalid qr_id format." }, 400, corsHeaders);
  }

  const row = await env.DB.prepare(
    `SELECT
       q.qr_id, q.active_event_id, q.qr_number, q.created_at,
       e.id AS e_id, e.name AS e_name, e.event_date AS e_date,
       e.notes AS e_notes, e.template_id AS e_template_id, e.is_active AS e_is_active
     FROM qr_codes q
     LEFT JOIN events e ON e.id = q.active_event_id
     WHERE q.qr_id = ?`
  )
    .bind(qrId)
    .first();

  if (!row) {
    return jsonResponse({ error: "QR code not found." }, 404, corsHeaders);
  }

  return jsonResponse(
    {
      qr_id: row.qr_id,
      active_event_id: row.active_event_id,
      qr_number: row.qr_number || null,
      created_at: row.created_at,
      event: row.e_id
        ? {
            id: row.e_id,
            name: row.e_name,
            event_date: row.e_date,
            notes: row.e_notes,
            template_id: row.e_template_id,
            is_active: row.e_is_active,
          }
        : null,
    },
    200,
    corsHeaders
  );
}

async function handleAssignQr(request, env, corsHeaders) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  let qrId = parsed.data.qr_id !== undefined ? sanitizeString(parsed.data.qr_id, 48) : "";
  const isNewGenerated = !qrId;

  if (isNewGenerated) {
    qrId = generateQrId();
  } else if (!isValidQrId(qrId)) {
    return jsonResponse(
      { error: "qr_id must be 3-48 characters using only letters, numbers, hyphens, or underscores." },
      400,
      corsHeaders
    );
  }

  // Look up existing QR's locked catering company (persists even after unassigning)
  const existingQr = isNewGenerated
    ? null
    : await env.DB.prepare(
        `SELECT q.qr_id, COALESCE(q.catering_id, e.catering_id) AS catering_id,
                c.catering_name AS catering_name
         FROM qr_codes q
         LEFT JOIN events e ON e.id = q.active_event_id
         LEFT JOIN caterings c ON c.id = COALESCE(q.catering_id, e.catering_id)
         WHERE q.qr_id = ?`
      )
        .bind(qrId)
        .first();

  let lockedCateringId = existingQr && existingQr.catering_id ? Number(existingQr.catering_id) : null;
  const lockedCateringName = existingQr?.catering_name || "this catering company";

  let activeEventId = null;
  if (
    parsed.data.active_event_id !== undefined &&
    parsed.data.active_event_id !== null &&
    parsed.data.active_event_id !== ""
  ) {
    activeEventId = parsePositiveInt(parsed.data.active_event_id);
    if (!activeEventId) {
      return jsonResponse({ error: "active_event_id must be a positive integer or null." }, 400, corsHeaders);
    }
    const targetEvent = await env.DB.prepare(
      `SELECT e.id, e.name, e.catering_id, c.catering_name
       FROM events e
       LEFT JOIN caterings c ON c.id = e.catering_id
       WHERE e.id = ?`
    )
      .bind(activeEventId)
      .first();
    if (!targetEvent) {
      return jsonResponse({ error: "Assigned event not found." }, 404, corsHeaders);
    }

    const eventCateringId = targetEvent.catering_id ? Number(targetEvent.catering_id) : null;

    if (lockedCateringId !== null) {
      if (eventCateringId !== lockedCateringId) {
        return jsonResponse(
          {
            error: `This QR code belongs to ${lockedCateringName}. You can only assign events from ${lockedCateringName}.`,
          },
          403,
          corsHeaders
        );
      }
    } else if (eventCateringId !== null) {
      // Unlinked QR gets locked to the first catering event assigned to it
      lockedCateringId = eventCateringId;
    }
  }

  let explicitQrNumber = undefined;
  if (parsed.data.qr_number !== undefined) {
    const checked = normalizeQrNumber(parsed.data.qr_number);
    if (!checked.ok) return jsonResponse({ error: checked.error }, 400, corsHeaders);
    explicitQrNumber = checked.value;
    if (explicitQrNumber) {
      const dup = await findDuplicateQrNumberInCatering(env, lockedCateringId, explicitQrNumber, qrId);
      if (dup) {
        return jsonResponse(
          { error: `QR number "${explicitQrNumber}" is already used in this catering${dup.event_name ? ` (${dup.event_name})` : ""}.` },
          409,
          corsHeaders
        );
      }
    }
  }
  const assignedNumber =
    explicitQrNumber !== undefined
      ? explicitQrNumber
      : isNewGenerated
        ? await generateNextQrNumber(env, lockedCateringId)
        : null;

  await env.DB.prepare(
    `INSERT INTO qr_codes (qr_id, catering_id, active_event_id, qr_number)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(qr_id) DO UPDATE SET
       active_event_id = excluded.active_event_id,
       catering_id = COALESCE(qr_codes.catering_id, excluded.catering_id),
       qr_number = COALESCE(excluded.qr_number, qr_codes.qr_number)`
  )
    .bind(qrId, lockedCateringId, activeEventId, assignedNumber)
    .run();

  const saved = await env.DB.prepare(
    `SELECT
       q.qr_id, q.active_event_id, q.qr_number, q.created_at,
       COALESCE(q.catering_id, e.catering_id) AS catering_id,
       ec.catering_name AS catering_name,
       e.name AS event_name, e.event_date AS event_date, e.is_active AS event_is_active
     FROM qr_codes q
     LEFT JOIN events e ON e.id = q.active_event_id
     LEFT JOIN caterings ec ON ec.id = COALESCE(q.catering_id, e.catering_id)
     WHERE q.qr_id = ?`
  )
    .bind(qrId)
    .first();

  return jsonResponse({ qr_code: saved }, isNewGenerated ? 201 : 200, corsHeaders);
}

async function handleDeleteQr(qrId, env, corsHeaders) {
  if (!isValidQrId(qrId)) {
    return jsonResponse({ error: "Invalid qr_id format." }, 400, corsHeaders);
  }
  const existing = await env.DB.prepare("SELECT qr_id FROM qr_codes WHERE qr_id = ?").bind(qrId).first();
  if (!existing) return jsonResponse({ error: "QR code not found." }, 404, corsHeaders);

  await env.DB.prepare("DELETE FROM qr_codes WHERE qr_id = ?").bind(qrId).run();
  return jsonResponse({ deleted: true, qr_id: qrId }, 200, corsHeaders);
}

/* ============================================================================
 * REVIEWS VIEWER (READ-ONLY IN PHASE 1)
 * ============================================================================ */

function getEventReviewsR2Key(eventId) {
  return `reviews/event-${eventId}.json`;
}

async function buildEventReviewsPayloadFromD1(env, eventId) {
  const event = await env.DB.prepare(
    `SELECT e.id, e.name, e.event_date, e.catering_id, c.catering_name
     FROM events e
     LEFT JOIN caterings c ON c.id = e.catering_id
     WHERE e.id = ?`
  )
    .bind(eventId)
    .first();

  if (!event) return null;

  const { results } = await env.DB.prepare(
    `SELECT id, event_id, customer_name, customer_phone, rating, comment, created_at
     FROM reviews
     WHERE event_id = ?
     ORDER BY created_at DESC, id DESC`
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

  const total = reviews.length;
  const average = total > 0 ? Math.round((sum / total) * 100) / 100 : 0;

  return {
    event_id: event.id,
    event_name: event.name,
    event_date: event.event_date,
    catering_id: event.catering_id || null,
    catering_name: event.catering_name || null,
    updated_at: new Date().toISOString(),
    summary: {
      total_reviews: total,
      average_rating: average,
      rating_counts: counts,
    },
    reviews,
  };
}

async function syncEventReviewsToR2(env, eventId) {
  const payload = await buildEventReviewsPayloadFromD1(env, eventId);
  if (!payload) return null;

  const r2Path = getEventReviewsR2Key(eventId);
  if (env.UPLOADS) {
    await env.UPLOADS.put(r2Path, JSON.stringify(payload, null, 2), {
      httpMetadata: {
        contentType: "application/json; charset=utf-8",
        cacheControl: "no-store",
      },
    });
  }

  return { r2_path: r2Path, payload };
}

async function readEventReviewsFromR2(env, eventId) {
  const r2Path = getEventReviewsR2Key(eventId);

  if (env.UPLOADS) {
    try {
      const obj = await env.UPLOADS.get(r2Path);
      if (obj) {
        const parsed = await obj.json();
        if (parsed && Array.isArray(parsed.reviews) && parsed.summary) {
          return { r2_path: r2Path, payload: parsed, source: "r2_json" };
        }
      }
    } catch (err) {
      console.error("Failed reading reviews JSON from R2:", r2Path, err);
    }
  }

  // Auto-create the JSON file in R2 from D1 if missing (backfills legacy events cleanly)
  const synced = await syncEventReviewsToR2(env, eventId);
  if (!synced) return null;
  return { r2_path: synced.r2_path, payload: synced.payload, source: "r2_json" };
}

async function handleListAllReviewsFromR2(env, corsHeaders) {
  const { results: activeEventRows } = await env.DB.prepare(
    "SELECT id FROM events"
  ).all();
  const activeEventIds = new Set((activeEventRows || []).map((r) => Number(r.id)));

  const events = [];
  const allReviews = [];
  const cateringsMap = new Map();
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  let totalFiles = 0;

  if (env.UPLOADS && typeof env.UPLOADS.list === "function") {
    let cursor = undefined;
    for (let page = 0; page < 20; page++) {
      const listed = await env.UPLOADS.list({
        prefix: "reviews/",
        ...(cursor ? { cursor } : {}),
      });
      const objects = Array.isArray(listed?.objects) ? listed.objects : [];
      for (const objMeta of objects) {
        const key = String(objMeta?.key || "");
        const idMatch = key.match(/^reviews\/event-(\d+)\.json$/);
        if (!idMatch) continue;
        const fileEventId = Number(idMatch[1]);
        if (!Number.isFinite(fileEventId)) continue;

        try {
          const obj = await env.UPLOADS.get(key);
          if (!obj) continue;
          const payload = await obj.json();
          if (!payload || !Array.isArray(payload.reviews)) continue;

          totalFiles += 1;
          const isDeleted = Boolean(payload.event_deleted) || !activeEventIds.has(fileEventId);
          const evName = payload.event_name || `Event #${fileEventId}`;
          const evDate = payload.event_date || "";
          const catId = payload.catering_id || null;
          const catName = payload.catering_name || "";

          if (catName) {
            const catKey = catId ? String(catId) : catName.toLowerCase();
            if (!cateringsMap.has(catKey)) {
              cateringsMap.set(catKey, { catering_id: catId, catering_name: catName });
            }
          }

          events.push({
            event_id: fileEventId,
            event_name: evName,
            event_date: evDate,
            catering_id: catId,
            catering_name: catName,
            event_deleted: isDeleted,
            review_count: payload.reviews.length,
            reviews_r2_path: key,
          });

          for (const r of payload.reviews) {
            const rating = Number(r.rating);
            if (rating >= 1 && rating <= 5) {
              counts[rating] += 1;
              sum += rating;
            }
            allReviews.push({
              id: r.id,
              event_id: fileEventId,
              event_name: evName,
              event_date: evDate,
              event_deleted: isDeleted,
              catering_id: catId,
              catering_name: catName,
              customer_name: r.customer_name || "",
              customer_phone: r.customer_phone || "",
              rating: r.rating,
              comment: r.comment || "",
              created_at: r.created_at,
              reviews_r2_path: key,
            });
          }
        } catch (err) {
          console.error("Failed reading R2 reviews file:", key, err);
        }
      }
      if (!listed?.truncated || !listed?.cursor) break;
      cursor = listed.cursor;
    }
  }

  events.sort((a, b) => {
    const dateCmp = String(b.event_date || "").localeCompare(String(a.event_date || ""));
    return dateCmp !== 0 ? dateCmp : Number(b.event_id || 0) - Number(a.event_id || 0);
  });

  allReviews.sort((a, b) => {
    const dateCmp = String(b.created_at || "").localeCompare(String(a.created_at || ""));
    return dateCmp !== 0 ? dateCmp : Number(b.id || 0) - Number(a.id || 0);
  });

  const totalReviews = allReviews.length;
  const averageRating = totalReviews > 0 ? Math.round((sum / totalReviews) * 100) / 100 : 0;

  return jsonResponse(
    {
      reviews_source: "r2_json",
      summary: {
        total_files: totalFiles,
        total_reviews: totalReviews,
        average_rating: averageRating,
        rating_counts: counts,
      },
      caterings: [...cateringsMap.values()],
      events,
      reviews: allReviews,
    },
    200,
    corsHeaders
  );
}

async function handleGetReviews(eventId, env, corsHeaders) {
  if (!eventId) return jsonResponse({ error: "Invalid event ID." }, 400, corsHeaders);

  const event = await env.DB.prepare(
    `SELECT e.id, e.name, e.event_date, e.catering_id, c.catering_name
     FROM events e
     LEFT JOIN caterings c ON c.id = e.catering_id
     WHERE e.id = ?`
  )
    .bind(eventId)
    .first();

  // Read directly from R2 (works even if the event has been deleted from D1!)
  const stored = await readEventReviewsFromR2(env, eventId);
  if (!event && !stored) {
    return jsonResponse({ error: "Event not found." }, 404, corsHeaders);
  }

  const payload = stored?.payload || {
    summary: { total_reviews: 0, average_rating: 0, rating_counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
    reviews: [],
  };

  const eventOut = event || {
    id: eventId,
    name: payload.event_name || `Event #${eventId}`,
    event_date: payload.event_date || "",
    catering_id: payload.catering_id || null,
    catering_name: payload.catering_name || "",
    event_deleted: true,
  };

  return jsonResponse(
    {
      event: eventOut,
      reviews_source: "r2_json",
      reviews_r2_path: stored?.r2_path || getEventReviewsR2Key(eventId),
      summary: payload.summary,
      reviews: payload.reviews,
    },
    200,
    corsHeaders
  );
}

/* ============================================================================
 * CUSTOM DESIGN .ZIP UPLOAD, SECURITY VALIDATION & SAFE SANDBOX PREVIEW
 * ============================================================================ */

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

function getExtension(filename) {
  const base = filename.split("/").pop() || "";
  const idx = base.lastIndexOf(".");
  if (idx === -1) return "";
  return base.slice(idx).toLowerCase();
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

/* ============================================================================
 * PHASE 2: PUBLIC GUEST MENU WEBSITE (/qr/:qr_id) & REVIEW SUBMISSION API
 * ============================================================================ */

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

async function handleGetPublicQrReviews(qrId, env, corsHeaders) {
  if (!isValidQrId(qrId)) {
    return jsonResponse({ error: "Invalid qr_id format." }, 400, corsHeaders);
  }

  const row = await env.DB.prepare(
    `SELECT q.qr_id, e.id AS event_id, e.name AS event_name, e.is_active AS event_is_active
     FROM qr_codes q
     LEFT JOIN events e ON e.id = q.active_event_id
     WHERE q.qr_id = ?`
  )
    .bind(qrId)
    .first();

  if (!row) return jsonResponse({ error: "QR code not found." }, 404, corsHeaders);
  if (!row.event_id || Number(row.event_is_active) !== 1) {
    return jsonResponse({ error: "No active event is currently assigned to this QR code." }, 404, corsHeaders);
  }

  // Privacy: guests must NEVER see other customers' reviews, names, or phone numbers
  return jsonResponse(
    {
      qr_id: row.qr_id,
      event_id: row.event_id,
      event_name: row.event_name,
      private: true,
      reviews: [],
      message: "Guest reviews are private to the event organizer.",
    },
    200,
    corsHeaders
  );
}

async function handleCreateGuestReview(request, env, ctx, corsHeaders) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const qrId = sanitizeString(parsed.data.qr_id, 48);
  if (!isValidQrId(qrId)) {
    return jsonResponse({ error: "Valid qr_id is required." }, 400, corsHeaders);
  }

  const customerName = sanitizeString(parsed.data.customer_name ?? "", 100);
  const customerPhone = sanitizeString(parsed.data.customer_phone ?? "", 32);

  const rating = Number(parsed.data.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return jsonResponse({ error: "Rating must be a whole number between 1 and 5." }, 400, corsHeaders);
  }

  const comment = sanitizeString(parsed.data.comment ?? "", 1000);

  // Resolve active event + linked catering email strictly server-side from qr_id
  const row = await env.DB.prepare(
    `SELECT
       q.qr_id,
       e.id AS event_id, e.name AS event_name, e.event_date AS event_date, e.is_active AS event_is_active,
       c.catering_name AS catering_name, c.catering_email AS catering_email
     FROM qr_codes q
     LEFT JOIN events e ON e.id = q.active_event_id
     LEFT JOIN caterings c ON c.id = e.catering_id
     WHERE q.qr_id = ?`
  )
    .bind(qrId)
    .first();

  if (!row) return jsonResponse({ error: "QR code not found." }, 404, corsHeaders);
  if (!row.event_id || Number(row.event_is_active) !== 1) {
    return jsonResponse({ error: "This event is not currently accepting reviews." }, 409, corsHeaders);
  }

  const insertInfo = await env.DB.prepare(
    "INSERT INTO reviews (event_id, customer_name, customer_phone, rating, comment) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(row.event_id, customerName, customerPhone, rating, comment)
    .run();

  const created = await env.DB.prepare(
    "SELECT id, event_id, customer_name, customer_phone, rating, comment, created_at FROM reviews WHERE id = ?"
  )
    .bind(insertInfo.meta.last_row_id)
    .first();

  // Save updated event reviews JSON (with customer name & phone) directly into Cloudflare R2
  const synced = await syncEventReviewsToR2(env, row.event_id);
  const bundle = synced?.payload
    ? { summary: synced.payload.summary, reviews: synced.payload.reviews }
    : await fetchEventReviewBundle(env, row.event_id);

  // Send review alert email from grownotix@gmail.com to the event's catering Gmail ID (non-blocking)
  const emailConfigured = Boolean(env.GMAIL_SCRIPT_URL && env.EMAIL_SECRET && row.catering_email);
  if (emailConfigured) {
    const emailTask = sendReviewEmailViaGmailScript(env, {
      to: row.catering_email,
      catering_name: row.catering_name || "Your Catering",
      event_name: row.event_name,
      event_date: row.event_date,
      qr_id: row.qr_id,
      customer_name: customerName,
      customer_phone: customerPhone,
      rating,
      comment,
      created_at: created?.created_at || new Date().toISOString(),
      average_rating: bundle.summary.average_rating,
      total_reviews: bundle.summary.total_reviews,
    }).catch((err) => {
      console.error("Review email notification failed:", err);
    });

    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(emailTask);
    } else {
      await emailTask;
    }
  }

  // Privacy: never return other guests' reviews, names, or phone numbers to the submitting customer
  return jsonResponse(
    {
      saved: true,
      reviews_r2_path: synced?.r2_path || getEventReviewsR2Key(row.event_id),
      review: {
        id: created?.id,
        rating,
        created_at: created?.created_at,
      },
    },
    201,
    corsHeaders
  );
}

async function sendReviewEmailViaGmailScript(env, payload) {
  const starsText = "★".repeat(payload.rating) + "☆".repeat(5 - payload.rating);
  const subject = `New ${payload.rating}★ Review — ${payload.event_name} (${payload.catering_name})`;

  const textBody = [
    `Hello ${payload.catering_name},`,
    "",
    "You received a new guest review on Grownotix!",
    "",
    `Catering: ${payload.catering_name}`,
    `Catering Email: ${payload.to}`,
    `Event: ${payload.event_name}`,
    `Event Date: ${payload.event_date}`,
    `QR Code: ${payload.qr_id}`,
    "",
    `Rating: ${starsText} (${payload.rating}/5)`,
    `Customer Name: ${payload.customer_name || "(Not provided)"}`,
    `Customer Phone: ${payload.customer_phone || "(Not provided)"}`,
    `Review Description: ${payload.comment || "(No written comment)"}`,
    `Submitted At: ${payload.created_at} UTC`,
    "",
    `Updated Event Average: ${Number(payload.average_rating).toFixed(2)} / 5 (${payload.total_reviews} total reviews)`,
    "",
    "— Grownotix Dynamic QR Catering (grownotix@gmail.com)",
  ].join("\n");

  const htmlBody = `
  <div style="font-family:Inter,-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:540px;margin:0 auto;border:1px solid #DDE5EC;border-radius:14px;overflow:hidden;background:#FFFFFF;color:#0B192C;">
    <div style="background:#0B192C;color:#F8F9FA;padding:20px 24px;border-bottom:3px solid #10B981;">
      <div style="font-family:Montserrat,Arial,sans-serif;font-size:18px;font-weight:700;letter-spacing:-0.02em;"><span style="color:#F8F9FA;">Grow</span><span style="color:#10B981;">notix</span></div>
      <div style="font-family:Montserrat,Arial,sans-serif;font-size:9.5px;font-weight:500;letter-spacing:0.14em;color:#F8F9FA;opacity:0.8;margin-top:2px;">EVENTS &bull; MENU &bull; REVIEWS</div>
      <h2 style="margin:12px 0 0;font-size:20px;color:#F8F9FA;">New Guest Review Received</h2>
    </div>
    <div style="padding:22px 24px;">
      <p style="margin:0 0 14px;font-size:14px;">Hello <strong>${escapeHtmlServer(payload.catering_name)}</strong>,</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;">
        <tr><td style="padding:6px 0;color:#4A5A6E;width:140px;">Event</td><td style="padding:6px 0;"><strong>${escapeHtmlServer(payload.event_name)}</strong></td></tr>
        <tr><td style="padding:6px 0;color:#4A5A6E;">Event Date</td><td style="padding:6px 0;">${escapeHtmlServer(payload.event_date)}</td></tr>
        <tr><td style="padding:6px 0;color:#4A5A6E;">Catering Email</td><td style="padding:6px 0;">${escapeHtmlServer(payload.to)}</td></tr>
        <tr><td style="padding:6px 0;color:#4A5A6E;">Customer Name</td><td style="padding:6px 0;"><strong>${escapeHtmlServer(payload.customer_name || "—")}</strong></td></tr>
        <tr><td style="padding:6px 0;color:#4A5A6E;">Customer Phone</td><td style="padding:6px 0;">${escapeHtmlServer(payload.customer_phone || "—")}</td></tr>
        <tr><td style="padding:6px 0;color:#4A5A6E;">Rating</td><td style="padding:6px 0;color:#F59E0B;font-size:18px;font-weight:700;">${starsText} <span style="color:#0B192C;font-size:14px;">(${payload.rating}/5)</span></td></tr>
      </table>
      <div style="background:#E6F7F2;border:1px solid #C6EFE0;border-radius:10px;padding:14px;margin-bottom:16px;">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#0B192C;margin-bottom:6px;">Review Description</div>
        <div style="font-size:14.5px;line-height:1.5;">${payload.comment ? escapeHtmlServer(payload.comment) : "<em style='color:#4A5A6E;'>No written comment left.</em>"}</div>
      </div>
      <div style="font-size:13px;color:#4A5A6E;">
        Updated Average: <strong style="color:#10B981;">${Number(payload.average_rating).toFixed(2)} / 5</strong> across <strong>${payload.total_reviews}</strong> reviews &middot; QR: <code>${escapeHtmlServer(payload.qr_id)}</code>
      </div>
    </div>
    <div style="background:#F8F9FA;padding:12px 24px;border-top:1px solid #DDE5EC;font-size:12px;color:#4A5A6E;">
      Sent automatically by Grownotix (grownotix@gmail.com)
    </div>
  </div>`;

  const res = await fetch(String(env.GMAIL_SCRIPT_URL), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      secret: String(env.EMAIL_SECRET),
      to: payload.to,
      subject,
      textBody,
      htmlBody,
    }),
  });

  if (!res.ok) {
    throw new Error(`Gmail bridge returned HTTP ${res.status}`);
  }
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

/* ============================================================================
 * CATERINGS CRUD (ONE CATERING -> MANY EVENTS)
 * ============================================================================ */

function isValidEmail(email) {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160;
}

function isValidPhone(phone) {
  if (typeof phone !== "string") return false;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 && /^[0-9+\-\s()]+$/.test(phone);
}

function parseCateringFields(data) {
  const cateringName = sanitizeString(data.catering_name, 140);
  const cateringPhone = sanitizeString(data.catering_phone, 32);
  const ownerName = sanitizeString(data.owner_name, 120);
  const ownerPhone = sanitizeString(data.owner_phone ?? "", 32);
  const cateringEmail = sanitizeString(data.catering_email, 160).toLowerCase();

  if (!cateringName) return { error: "Catering name is required." };
  if (!isValidPhone(cateringPhone)) {
    return { error: "Enter a valid catering phone number (7–15 digits)." };
  }
  if (!ownerName) return { error: "Owner name is required." };
  if (ownerPhone && !isValidPhone(ownerPhone)) {
    return { error: "Enter a valid owner phone number (7–15 digits) or leave blank." };
  }
  if (!isValidEmail(cateringEmail)) {
    return { error: "Enter a valid catering email / Gmail ID." };
  }

  return { cateringName, cateringPhone, ownerName, ownerPhone, cateringEmail };
}

async function handleGetCateringProfile(env, corsHeaders) {
  const profile = await env.DB.prepare(
    `SELECT id, catering_name, catering_phone, owner_name, owner_phone, catering_email, updated_at
     FROM caterings
     ORDER BY id DESC
     LIMIT 1`
  ).first();

  return jsonResponse({ profile: profile || null }, 200, corsHeaders);
}

function attachCateringLogoUrl(row) {
  if (!row) return null;
  return {
    ...row,
    logo_url: row.logo_r2_path
      ? `/api/caterings/${row.id}/logo?v=${encodeURIComponent(row.updated_at || "")}`
      : null,
  };
}

async function handleListCaterings(env, corsHeaders) {
  const { results } = await env.DB.prepare(
    `SELECT
       c.id, c.catering_name, c.catering_phone, c.owner_name, c.owner_phone, c.catering_email,
       c.logo_r2_path, c.qr_id, q.active_event_id, ae.name AS active_event_name,
       c.created_at, c.updated_at,
       (SELECT COUNT(*) FROM events e WHERE e.catering_id = c.id) AS event_count
     FROM caterings c
     LEFT JOIN qr_codes q ON q.qr_id = c.qr_id
     LEFT JOIN events ae ON ae.id = q.active_event_id
     ORDER BY COALESCE(c.updated_at, c.created_at) DESC, c.id DESC`
  ).all();

  return jsonResponse({ caterings: (results || []).map(attachCateringLogoUrl) }, 200, corsHeaders);
}

async function handleCreateCatering(request, env, corsHeaders) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const fields = parseCateringFields(parsed.data);
  if (fields.error) return jsonResponse({ error: fields.error }, 400, corsHeaders);

  // Each event under this catering gets its own separate QR code & link (no shared catering QR)
  const info = await env.DB.prepare(
    `INSERT INTO caterings (catering_name, catering_phone, owner_name, owner_phone, catering_email, qr_id)
     VALUES (?, ?, ?, ?, ?, NULL)`
  )
    .bind(fields.cateringName, fields.cateringPhone, fields.ownerName, fields.ownerPhone, fields.cateringEmail)
    .run();

  const saved = await env.DB.prepare(
    `SELECT c.id, c.catering_name, c.catering_phone, c.owner_name, c.owner_phone, c.catering_email,
            c.logo_r2_path, c.qr_id, NULL AS active_event_id, NULL AS active_event_name,
            c.created_at, c.updated_at, 0 AS event_count
     FROM caterings c
     WHERE c.id = ?`
  )
    .bind(info.meta.last_row_id)
    .first();

  const shaped = attachCateringLogoUrl(saved);
  return jsonResponse({ saved: true, catering: shaped, profile: shaped }, 201, corsHeaders);
}

async function handleUpdateCatering(cateringId, request, env, corsHeaders) {
  if (!cateringId) return jsonResponse({ error: "Invalid catering ID." }, 400, corsHeaders);

  const existing = await env.DB.prepare("SELECT id FROM caterings WHERE id = ?").bind(cateringId).first();
  if (!existing) return jsonResponse({ error: "Catering not found." }, 404, corsHeaders);

  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const fields = parseCateringFields(parsed.data);
  if (fields.error) return jsonResponse({ error: fields.error }, 400, corsHeaders);

  await env.DB.prepare(
    `UPDATE caterings
     SET catering_name = ?, catering_phone = ?, owner_name = ?, owner_phone = ?, catering_email = ?, updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(fields.cateringName, fields.cateringPhone, fields.ownerName, fields.ownerPhone, fields.cateringEmail, cateringId)
    .run();

  const saved = await env.DB.prepare(
    `SELECT c.id, c.catering_name, c.catering_phone, c.owner_name, c.owner_phone, c.catering_email,
            c.logo_r2_path, c.qr_id, q.active_event_id, ae.name AS active_event_name,
            c.created_at, c.updated_at,
            (SELECT COUNT(*) FROM events e WHERE e.catering_id = c.id) AS event_count
     FROM caterings c
     LEFT JOIN qr_codes q ON q.qr_id = c.qr_id
     LEFT JOIN events ae ON ae.id = q.active_event_id
     WHERE c.id = ?`
  )
    .bind(cateringId)
    .first();

  return jsonResponse({ saved: true, catering: attachCateringLogoUrl(saved) }, 200, corsHeaders);
}

async function handleSetCateringActiveEvent(cateringId, request, env, corsHeaders) {
  if (!cateringId) return jsonResponse({ error: "Invalid catering ID." }, 400, corsHeaders);

  const catering = await env.DB.prepare("SELECT id, catering_name, qr_id FROM caterings WHERE id = ?")
    .bind(cateringId)
    .first();
  if (!catering) return jsonResponse({ error: "Catering not found." }, 404, corsHeaders);

  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  let eventId = null;
  if (parsed.data.event_id !== undefined && parsed.data.event_id !== null && parsed.data.event_id !== "") {
    eventId = parsePositiveInt(parsed.data.event_id);
    if (!eventId) return jsonResponse({ error: "Invalid event_id." }, 400, corsHeaders);
    const ev = await env.DB.prepare("SELECT id, catering_id FROM events WHERE id = ?").bind(eventId).first();
    if (!ev) return jsonResponse({ error: "Event not found." }, 404, corsHeaders);
    if (Number(ev.catering_id) !== Number(cateringId)) {
      return jsonResponse(
        {
          error: `You can only assign events belonging to ${catering.catering_name}.`,
        },
        403,
        corsHeaders
      );
    }
  }

  let qrId = catering.qr_id;
  if (!qrId) {
    qrId = generateQrId();
    await env.DB.prepare("INSERT INTO qr_codes (qr_id, catering_id, active_event_id) VALUES (?, ?, ?)")
      .bind(qrId, cateringId, eventId)
      .run();
    await env.DB.prepare("UPDATE caterings SET qr_id = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(qrId, cateringId)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO qr_codes (qr_id, catering_id, active_event_id)
       VALUES (?, ?, ?)
       ON CONFLICT(qr_id) DO UPDATE SET
         active_event_id = excluded.active_event_id,
         catering_id = COALESCE(qr_codes.catering_id, excluded.catering_id)`
    )
      .bind(qrId, cateringId, eventId)
      .run();
  }

  const updated = await env.DB.prepare(
    `SELECT c.id, c.catering_name, c.qr_id, q.active_event_id, ae.name AS active_event_name
     FROM caterings c
     LEFT JOIN qr_codes q ON q.qr_id = c.qr_id
     LEFT JOIN events ae ON ae.id = q.active_event_id
     WHERE c.id = ?`
  )
    .bind(cateringId)
    .first();

  return jsonResponse({ saved: true, catering: updated }, 200, corsHeaders);
}

async function handleDeleteCatering(cateringId, env, corsHeaders) {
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
    }
  }

  await env.DB.batch([
    env.DB.prepare("UPDATE events SET catering_id = NULL WHERE catering_id = ?").bind(cateringId),
    env.DB.prepare("DELETE FROM caterings WHERE id = ?").bind(cateringId),
  ]);

  return jsonResponse({ deleted: true, id: cateringId }, 200, corsHeaders);
}

/* ============================================================================
 * CATERING LOGO UPLOAD / SERVE / DELETE (EXACTLY 1080 x 1080 PX)
 * ============================================================================ */

const MAX_LOGO_BYTES = 5 * 1024 * 1024; // 5 MB
const REQUIRED_LOGO_DIM = 1080;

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

/* ============================================================================
 * CATERING OWNER PORTAL (READ-ONLY: PHONE + EMAIL LOGIN)
 * ============================================================================ */

function normalizePhoneDigits(phone) {
  return String(phone || "").replace(/\D/g, "");
}

function phonesMatch(inputDigits, storedRaw) {
  const storedDigits = normalizePhoneDigits(storedRaw);
  if (!inputDigits || !storedDigits) return false;
  if (inputDigits === storedDigits) return true;
  // Allow matching +91 98765 43210 against 9876543210 (last 10 digits)
  if (inputDigits.length >= 10 && storedDigits.length >= 10) {
    return inputDigits.slice(-10) === storedDigits.slice(-10);
  }
  return false;
}

async function handleCatererLogin(request, env, corsHeaders) {
  if (!env.AUTH_SECRET || String(env.AUTH_SECRET).length < 16) {
    return jsonResponse({ error: "Server AUTH_SECRET is not configured." }, 500, corsHeaders);
  }

  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, corsHeaders);

  const rawPhone = sanitizeString(parsed.data.phone, 32);
  const email = sanitizeString(parsed.data.email, 160).toLowerCase();
  const phoneDigits = normalizePhoneDigits(rawPhone);

  if (!phoneDigits || phoneDigits.length < 7) {
    return jsonResponse({ error: "Please enter a valid phone number." }, 400, corsHeaders);
  }
  if (!isValidEmail(email)) {
    return jsonResponse({ error: "Please enter a valid catering email address." }, 400, corsHeaders);
  }

  const { results } = await env.DB.prepare(
    `SELECT id, catering_name, catering_phone, owner_name, owner_phone, catering_email,
            logo_r2_path, qr_id, updated_at
     FROM caterings
     WHERE LOWER(catering_email) = ?`
  )
    .bind(email)
    .all();

  const matched = (results || []).find(
    (row) => phonesMatch(phoneDigits, row.catering_phone) || phonesMatch(phoneDigits, row.owner_phone)
  );

  if (!matched) {
    return jsonResponse(
      { error: "No catering found matching that phone number and email address." },
      401,
      corsHeaders
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const exp = now + TOKEN_TTL_SECONDS;
  const token = await signJwt(
    {
      role: "caterer",
      sub: `caterer-${matched.id}`,
      catering_id: matched.id,
      catering_name: matched.catering_name,
      iat: now,
      exp,
    },
    env.AUTH_SECRET
  );

  return jsonResponse(
    {
      token,
      expires_at: exp,
      catering: attachCateringLogoUrl(matched),
    },
    200,
    corsHeaders
  );
}

async function handleCatererDashboard(cateringId, env, corsHeaders) {
  const cateringRow = await env.DB.prepare(
    `SELECT
       c.id, c.catering_name, c.catering_phone, c.owner_name, c.owner_phone, c.catering_email,
       c.logo_r2_path, c.qr_id, q.active_event_id, ae.name AS active_event_name,
       c.updated_at
     FROM caterings c
     LEFT JOIN qr_codes q ON q.qr_id = c.qr_id
     LEFT JOIN events ae ON ae.id = q.active_event_id
     WHERE c.id = ?`
  )
    .bind(cateringId)
    .first();

  if (!cateringRow) {
    return jsonResponse({ error: "Catering account not found." }, 404, corsHeaders);
  }

  const { results: rawEvents } = await env.DB.prepare(
    `SELECT
       e.id, e.name, e.event_date, e.notes, e.is_active,
       (SELECT q.qr_id FROM qr_codes q WHERE q.active_event_id = e.id ORDER BY q.created_at ASC, q.qr_id ASC LIMIT 1) AS qr_id
     FROM events e
     WHERE e.catering_id = ?
     ORDER BY e.event_date DESC, e.id DESC`
  )
    .bind(cateringId)
    .all();

  // Read every active event's reviews directly from its JSON file in Cloudflare R2
  const events = [];
  const seenEventIds = new Set();
  const allReviewRows = [];
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;

  for (const ev of rawEvents || []) {
    seenEventIds.add(Number(ev.id));
    const stored = await readEventReviewsFromR2(env, ev.id);
    const payload = stored?.payload || {
      summary: { total_reviews: 0, average_rating: 0, rating_counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
      reviews: [],
    };
    const evReviews = Array.isArray(payload.reviews) ? payload.reviews : [];
    const evTotal = Number(payload.summary?.total_reviews) || evReviews.length;
    const evAvg = evTotal > 0 ? Number(payload.summary?.average_rating) || 0 : 0;

    events.push({
      ...ev,
      is_deleted: false,
      review_count: evTotal,
      avg_rating: evAvg > 0 ? evAvg : null,
      reviews_r2_path: stored?.r2_path || getEventReviewsR2Key(ev.id),
    });

    for (const r of evReviews) {
      const rating = Number(r.rating);
      if (rating >= 1 && rating <= 5) {
        counts[rating] += 1;
        sum += rating;
      }
      allReviewRows.push({
        id: r.id,
        event_id: ev.id,
        event_name: ev.name,
        event_date: ev.event_date,
        event_deleted: false,
        customer_name: r.customer_name || "",
        customer_phone: r.customer_phone || "",
        rating: r.rating,
        comment: r.comment || "",
        created_at: r.created_at,
      });
    }
  }

  // Also include permanently archived reviews from deleted events stored in R2
  let archivedEventsCount = 0;
  if (env.UPLOADS && typeof env.UPLOADS.list === "function") {
    try {
      let cursor = undefined;
      for (let page = 0; page < 20; page++) {
        const listed = await env.UPLOADS.list({
          prefix: "reviews/",
          ...(cursor ? { cursor } : {}),
        });
        const objects = Array.isArray(listed?.objects) ? listed.objects : [];
        for (const objMeta of objects) {
          const key = String(objMeta?.key || "");
          if (!/^reviews\/event-\d+\.json$/.test(key)) continue;
          const idMatch = key.match(/^reviews\/event-(\d+)\.json$/);
          const fileEventId = idMatch ? Number(idMatch[1]) : NaN;
          if (!Number.isFinite(fileEventId) || seenEventIds.has(fileEventId)) continue;

          try {
            const obj = await env.UPLOADS.get(key);
            if (!obj) continue;
            const payload = await obj.json();
            if (!payload || Number(payload.catering_id) !== Number(cateringId)) continue;

            const evReviews = Array.isArray(payload.reviews) ? payload.reviews : [];
            if (evReviews.length === 0) continue;

            const evTotal = Number(payload.summary?.total_reviews) || evReviews.length;
            const evAvg = evTotal > 0 ? Number(payload.summary?.average_rating) || 0 : 0;
            const evName = payload.event_name || `Event #${fileEventId}`;
            const evDate = payload.event_date || "";

            seenEventIds.add(fileEventId);
            archivedEventsCount += 1;

            events.push({
              id: fileEventId,
              name: evName,
              event_date: evDate,
              notes: "",
              is_active: 0,
              is_deleted: true,
              qr_id: null,
              review_count: evTotal,
              avg_rating: evAvg > 0 ? evAvg : null,
              reviews_r2_path: key,
            });

            for (const r of evReviews) {
              const rating = Number(r.rating);
              if (rating >= 1 && rating <= 5) {
                counts[rating] += 1;
                sum += rating;
              }
              allReviewRows.push({
                id: r.id,
                event_id: fileEventId,
                event_name: evName,
                event_date: evDate,
                event_deleted: true,
                customer_name: r.customer_name || "",
                customer_phone: r.customer_phone || "",
                rating: r.rating,
                comment: r.comment || "",
                created_at: r.created_at,
              });
            }
          } catch (err) {
            console.error("Failed reading archived R2 review JSON:", key, err);
          }
        }
        if (!listed?.truncated || !listed?.cursor) break;
        cursor = listed.cursor;
      }
    } catch (err) {
      console.error("Failed listing R2 reviews/ for caterer dashboard:", err);
    }
  }

  events.sort((a, b) => {
    const dateCmp = String(b.event_date || "").localeCompare(String(a.event_date || ""));
    return dateCmp !== 0 ? dateCmp : Number(b.id || 0) - Number(a.id || 0);
  });

  allReviewRows.sort((a, b) => {
    const dateCmp = String(b.created_at || "").localeCompare(String(a.created_at || ""));
    return dateCmp !== 0 ? dateCmp : Number(b.id || 0) - Number(a.id || 0);
  });

  const totalReviews = allReviewRows.length;
  const averageRating = totalReviews > 0 ? Math.round((sum / totalReviews) * 100) / 100 : 0;

  return jsonResponse(
    {
      catering: attachCateringLogoUrl(cateringRow),
      reviews_source: "r2_json",
      summary: {
        total_events: events.length - archivedEventsCount,
        archived_events: archivedEventsCount,
        total_reviews: totalReviews,
        average_rating: averageRating,
        rating_counts: counts,
      },
      events,
      reviews: allReviewRows.slice(0, 300),
    },
    200,
    corsHeaders
  );
}
