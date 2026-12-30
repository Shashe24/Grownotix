/**
 * Grownotix API client, configuration, tab switcher, escaping, and toast helpers.
 *
 * DEPLOYMENT NOTE:
 * Replace DEFAULT_API_BASE_URL below with your deployed Grownotix Cloudflare Worker URL,
 * e.g. "https://grownotix-api.your-subdomain.workers.dev"
 * (You can also override it from the login page under "Backend API Settings".)
 */

const DEFAULT_API_BASE_URL = "https://grownotix-api.grownotix.workers.dev";

const STORAGE_KEYS = {
  token: "grownotix_admin_token",
  username: "grownotix_admin_username",
  apiBaseUrl: "grownotix_admin_api_url",
  qrBaseUrl: "grownotix_admin_qr_base_url",
  activeTab: "grownotix_admin_active_tab",
};

function getApiBaseUrl() {
  const saved = localStorage.getItem(STORAGE_KEYS.apiBaseUrl);
  return (saved || DEFAULT_API_BASE_URL).trim().replace(/\/+$/, "");
}

function setApiBaseUrl(url) {
  const clean = String(url || "").trim().replace(/\/+$/, "");
  if (clean) {
    localStorage.setItem(STORAGE_KEYS.apiBaseUrl, clean);
  } else {
    localStorage.removeItem(STORAGE_KEYS.apiBaseUrl);
  }
}

function getQrBaseUrl() {
  const saved = (localStorage.getItem(STORAGE_KEYS.qrBaseUrl) || "").trim().replace(/\/+$/, "");
  // Auto-heal stale base URL if it still points to the static admin host instead of the live API/guest host
  if (saved && saved === window.location.origin.replace(/\/+$/, "")) {
    localStorage.removeItem(STORAGE_KEYS.qrBaseUrl);
    return getApiBaseUrl();
  }
  return (saved || getApiBaseUrl()).trim().replace(/\/+$/, "");
}

function setQrBaseUrl(url) {
  const clean = String(url || "").trim().replace(/\/+$/, "");
  if (clean) {
    localStorage.setItem(STORAGE_KEYS.qrBaseUrl, clean);
  } else {
    localStorage.removeItem(STORAGE_KEYS.qrBaseUrl);
  }
}

function getAuthToken() {
  return localStorage.getItem(STORAGE_KEYS.token) || "";
}

function setAuthSession(token, username) {
  localStorage.setItem(STORAGE_KEYS.token, token);
  localStorage.setItem(STORAGE_KEYS.username, username || "Admin");
}

function clearAuthSession() {
  localStorage.removeItem(STORAGE_KEYS.token);
  localStorage.removeItem(STORAGE_KEYS.username);
  sessionStorage.removeItem(STORAGE_KEYS.activeTab);
}

let gxActiveRequests = 0;

function ensureProgressBar() {
  let bar = document.getElementById("gx-progress-bar");
  if (!bar && document.body) {
    bar = document.createElement("div");
    bar.id = "gx-progress-bar";
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", "Loading data");
    document.body.appendChild(bar);
  }
  return bar;
}

function beginGlobalLoader() {
  gxActiveRequests += 1;
  const bar = ensureProgressBar();
  if (bar) bar.classList.add("active");
}

function endGlobalLoader() {
  gxActiveRequests = Math.max(0, gxActiveRequests - 1);
  if (gxActiveRequests === 0) {
    const bar = document.getElementById("gx-progress-bar");
    if (bar) bar.classList.remove("active");
  }
}

function renderLoaderHtml(message = "Loading...", inline = false) {
  const safeMsg = escapeHtml(message);
  return `<div class="gx-loader${inline ? " gx-loader-inline" : ""}" role="status" aria-live="polite"><span class="gx-spinner" aria-hidden="true"></span><span>${safeMsg}</span></div>`;
}

/**
 * Authenticated fetch wrapper against the Cloudflare Worker API.
 * Automatically adds Bearer token, shows global D1/R2 progress bar,
 * parses JSON responses, and handles 401 expiry.
 */
async function apiFetch(path, options = {}) {
  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  const headers = new Headers(options.headers || {});

  const token = getAuthToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const isFormData = options.body instanceof FormData;
  if (options.body && !isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const method = String(options.method || "GET").toUpperCase();
  const maxAttempts = method === "GET" ? 3 : 1;
  let response;
  beginGlobalLoader();
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        response = await fetch(url, { cache: "no-store", ...options, headers });
        break;
      } catch {
        if (attempt === maxAttempts) {
          throw new Error(
            `Could not reach the API at ${baseUrl}. Check your Worker URL, internet connection, and CORS setting.`
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
      }
    }

    let data = null;
    const contentType = response.headers.get("Content-Type") || "";
    if (contentType.includes("application/json")) {
      try {
        data = await response.json();
      } catch {
        data = null;
      }
    }

    if (response.status === 401 && !options.skipAuthRedirect) {
      clearAuthSession();
      if (!window.location.pathname.endsWith("login.html")) {
        window.location.replace("login.html");
      }
      throw new Error((data && data.error) || "Session expired. Please sign in again.");
    }

    if (!response.ok) {
      throw new Error((data && data.error) || `Request failed (${response.status})`);
    }

    return data;
  } finally {
    endGlobalLoader();
  }
}

/** Escape untrusted text before inserting into HTML strings (prevents XSS). */
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDate(dateStr) {
  if (!dateStr) return "—";
  const safe = String(dateStr).includes("T") ? dateStr : `${dateStr}T00:00:00`;
  const d = new Date(safe);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatDateTime(dateStr) {
  if (!dateStr) return "—";
  const normalized = String(dateStr).includes("T") ? dateStr : `${dateStr.replace(" ", "T")}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3600);
}

/** Shared client-side app state and tab controller */
window.AdminApp = {
  caterings: [],
  events: [],
  qrCodes: [],
  cateringProfile: null,
  activeTab: "catering",

  validTabs: ["catering", "events", "analytics"],

  getSavedTab() {
    const hashTab = window.location.hash.replace(/^#/, "").trim().toLowerCase();
    if (this.validTabs.includes(hashTab)) return hashTab;
    const saved = sessionStorage.getItem(STORAGE_KEYS.activeTab) || "";
    if (this.validTabs.includes(saved)) return saved;
    return "catering";
  },

  switchTab(tabName, options = {}) {
    if (!this.validTabs.includes(tabName)) return;

    this.activeTab = tabName;
    sessionStorage.setItem(STORAGE_KEYS.activeTab, tabName);
    if (window.location.hash !== `#${tabName}`) {
      history.replaceState(null, "", `#${tabName}`);
    }

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const isMatch = btn.dataset.tab === tabName;
      btn.classList.toggle("active", isMatch);
      btn.setAttribute("aria-selected", String(isMatch));
    });
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === `tab-${tabName}`);
    });

    if (tabName === "events" && window.EventsModule && !options.skipRefresh) {
      window.EventsModule.render && window.EventsModule.render();
    }
    if (tabName === "analytics" && window.AnalyticsModule) {
      window.AnalyticsModule.refresh(false);
    }
  },

  syncCateringDropdowns() {
    for (const id of ["events-filter-catering", "qr-filter-catering"]) {
      const filterSelect = document.getElementById(id);
      if (!filterSelect) continue;
      const prev = filterSelect.value;
      filterSelect.innerHTML = `<option value="all">All Caterings</option><option value="none">Unlinked</option>`;
      for (const c of this.caterings) {
        const opt = document.createElement("option");
        opt.value = String(c.id);
        opt.textContent = c.catering_name;
        filterSelect.appendChild(opt);
      }
      if (prev && (prev === "all" || prev === "none" || this.caterings.some((c) => String(c.id) === prev))) {
        filterSelect.value = prev;
      }
    }

    const modalSelect = document.getElementById("event-catering");
    if (modalSelect) {
      const prev = modalSelect.value;
      modalSelect.innerHTML = `<option value="">— No catering linked —</option>`;
      for (const c of this.caterings) {
        const opt = document.createElement("option");
        opt.value = String(c.id);
        opt.textContent = c.catering_name;
        modalSelect.appendChild(opt);
      }
      if (prev && this.caterings.some((c) => String(c.id) === prev)) {
        modalSelect.value = prev;
      }
    }
  },

  syncEventDropdowns() {
    const selects = [
      { id: "menu-event-select", placeholder: "Select an event..." },
      { id: "new-qr-event", placeholder: "— Unassigned —" },
    ];

    for (const cfg of selects) {
      const select = document.getElementById(cfg.id);
      if (!select) continue;
      const prev = select.value;
      select.innerHTML = `<option value="">${escapeHtml(cfg.placeholder)}</option>`;
      for (const ev of this.events) {
        const opt = document.createElement("option");
        opt.value = String(ev.id);
        const statusSuffix = Number(ev.is_active) === 1 ? "" : " (Inactive)";
        opt.textContent = `${ev.name} — ${ev.event_date}${statusSuffix}`;
        select.appendChild(opt);
      }
      if (prev && this.events.some((e) => String(e.id) === prev)) {
        select.value = prev;
      }
    }
  },

  updateSummaryStats() {
    const totalEvents = this.events.length;
    const activeEvents = this.events.filter((e) => Number(e.is_active) === 1).length;
    const assignedQrs = this.events.reduce((sum, e) => sum + (Number(e.qr_count) || 0), 0);
    const totalReviews = this.events.reduce((sum, e) => sum + (Number(e.review_count) || 0), 0);

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    setText("stat-total-events", totalEvents);
    setText("stat-active-events", activeEvents);
    setText("stat-assigned-qrs", assignedQrs);
    setText("stat-total-reviews", totalReviews);
  },
};
