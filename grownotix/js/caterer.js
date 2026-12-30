/**
 * Grownotix Caterer Portal (caterer.html).
 * Phone + Catering Email login -> strictly read-only view of that catering's
 * details, permanent QR link, events, and guest reviews.
 */

(function () {
  const API_BASE_URL = "https://grownotix-api.grownotix.workers.dev";
  const TOKEN_KEY = "grownotix_caterer_token";

  const loginView = document.getElementById("caterer-login-view");
  const dashView = document.getElementById("caterer-dashboard-view");
  const loginForm = document.getElementById("caterer-login-form");
  const phoneInput = document.getElementById("caterer-phone");
  const emailInput = document.getElementById("caterer-email");
  const loginBtn = document.getElementById("caterer-login-btn");
  const loginError = document.getElementById("caterer-login-error");
  const logoutBtn = document.getElementById("cat-logout-btn");

  const eventFilter = document.getElementById("cat-reviews-event-filter");
  const ratingFilter = document.getElementById("cat-reviews-rating-filter");

  let dashboardData = null;

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function stars(n) {
    const r = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
    return "★".repeat(r) + "☆".repeat(5 - r);
  }

  function fmtDate(str) {
    if (!str) return "—";
    const safe = String(str).includes("T") ? str : `${str}T00:00:00`;
    const d = new Date(safe);
    return Number.isNaN(d.getTime())
      ? String(str)
      : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  function fmtDateTime(str) {
    if (!str) return "—";
    const norm = String(str).includes("T") ? str : `${str.replace(" ", "T")}Z`;
    const d = new Date(norm);
    return Number.isNaN(d.getTime())
      ? String(str)
      : d.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function showToast(msg, type = "info") {
    const c = document.getElementById("toast-container");
    if (!c) return;
    const el = document.createElement("div");
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    c.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  function getToken() {
    return localStorage.getItem(TOKEN_KEY) || "";
  }

  function clearToken() {
    localStorage.removeItem(TOKEN_KEY);
  }

  let catActiveRequests = 0;

  function setTopLoader(active) {
    let bar = document.getElementById("gx-progress-bar");
    if (!bar && document.body) {
      bar = document.createElement("div");
      bar.id = "gx-progress-bar";
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-label", "Loading data");
      document.body.appendChild(bar);
    }
    if (!bar) return;
    catActiveRequests = Math.max(0, catActiveRequests + (active ? 1 : -1));
    bar.classList.toggle("active", catActiveRequests > 0);
  }

  function loaderMarkup(msg) {
    return `<div class="gx-loader" role="status" aria-live="polite"><span class="gx-spinner" aria-hidden="true"></span><span>${esc(msg)}</span></div>`;
  }

  async function apiCall(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const token = getToken();
    if (token && !headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    if (options.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    setTopLoader(true);
    try {
      const res = await fetch(`${API_BASE_URL}${path}`, { cache: "no-store", ...options, headers });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 && !options.skipLogout) {
        clearToken();
        showLogin();
        throw new Error(data.error || "Session expired. Please sign in again.");
      }
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      return data;
    } finally {
      setTopLoader(false);
    }
  }

  function showLogin() {
    loginView.classList.remove("hidden");
    dashView.classList.add("hidden");
  }

  function showDashboard() {
    loginView.classList.add("hidden");
    dashView.classList.remove("hidden");
  }

  function renderDashboard(data) {
    dashboardData = data;
    const cat = data.catering || {};
    const events = Array.isArray(data.events) ? data.events : [];
    const summary = data.summary || {};

    // Topbar logo & name
    document.getElementById("cat-header-name").textContent = cat.catering_name || "Your Catering";
    const logoImg = document.getElementById("cat-logo-img");
    const mono = document.getElementById("cat-logo-monogram");
    if (cat.logo_url) {
      logoImg.src = /^https?:\/\//i.test(cat.logo_url) ? cat.logo_url : `${API_BASE_URL}${cat.logo_url}`;
      logoImg.classList.remove("hidden");
      mono.classList.add("hidden");
    } else {
      logoImg.classList.add("hidden");
      mono.textContent = String(cat.catering_name || "G").trim().charAt(0).toUpperCase() || "G";
      mono.classList.remove("hidden");
    }

    // Stats
    const activeOnlineCount = events.filter((ev) => Number(ev.is_active) === 1 && ev.qr_id).length;
    document.getElementById("stat-cat-events").textContent = String(summary.total_events || 0);
    document.getElementById("stat-cat-reviews").textContent = String(summary.total_reviews || 0);
    document.getElementById("stat-cat-avg").textContent =
      Number(summary.total_reviews) > 0 ? `${Number(summary.average_rating).toFixed(1)} ★` : "—";
    document.getElementById("stat-cat-live").textContent = String(activeOnlineCount);

    const onlineBadge = document.getElementById("cat-online-badge");
    if (onlineBadge) {
      onlineBadge.textContent =
        activeOnlineCount === 1 ? "1 event online" : `${activeOnlineCount} events online`;
    }

    // Details
    document.getElementById("info-cat-name").textContent = cat.catering_name || "—";
    document.getElementById("info-cat-phone").textContent = cat.catering_phone || "—";
    document.getElementById("info-cat-email").textContent = cat.catering_email || "—";
    document.getElementById("info-owner-name").textContent = cat.owner_name || "—";
    const ownerPhoneRow = document.getElementById("info-owner-phone-row");
    if (cat.owner_phone) {
      document.getElementById("info-owner-phone").textContent = cat.owner_phone;
      ownerPhoneRow.classList.remove("hidden");
    } else {
      ownerPhoneRow.classList.add("hidden");
    }

    // Events table
    const evContainer = document.getElementById("cat-events-container");
    if (events.length === 0) {
      evContainer.innerHTML = `<div class="empty-state">No events linked to your catering yet.</div>`;
    } else {
      evContainer.innerHTML = `
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Date</th>
                <th>Status</th>
                <th>Event QR Link</th>
                <th>Reviews</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${events
                .map((ev) => {
                  const statusBadge = ev.is_deleted
                    ? `<span class="badge badge-inactive">Archived</span>`
                    : Number(ev.is_active) === 1
                      ? `<span class="badge badge-active">Online</span>`
                      : `<span class="badge badge-inactive">Inactive</span>`;
                  const qrUrl = !ev.is_deleted && ev.qr_id ? `${API_BASE_URL}/qr/${encodeURIComponent(ev.qr_id)}` : "";
                  const qrCell = ev.is_deleted
                    ? `<span class="help-text">Deleted event</span>`
                    : ev.qr_id
                      ? `<div class="row-gap-sm wrap">
                           <a class="btn btn-secondary btn-xs btn-link" href="${esc(qrUrl)}" target="_blank" rel="noopener">Open Live ↗</a>
                           <button type="button" class="btn btn-ghost btn-xs" data-copy-url="${esc(qrUrl)}">Copy</button>
                         </div>`
                      : `<span class="help-text">No QR yet</span>`;
                  const revText =
                    Number(ev.review_count) > 0
                      ? `${Number(ev.avg_rating).toFixed(1)} ★ (${ev.review_count})`
                      : "0 reviews";
                  return `
                    <tr>
                      <td><strong>${esc(ev.name)}</strong></td>
                      <td>${esc(fmtDate(ev.event_date))}</td>
                      <td>${statusBadge}</td>
                      <td>${qrCell}</td>
                      <td>${esc(revText)}</td>
                      <td><button type="button" class="btn btn-secondary btn-xs" data-view-rev="${ev.id}">Reviews</button></td>
                    </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>`;
      evContainer.querySelectorAll("button[data-copy-url]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const url = btn.dataset.copyUrl;
          try {
            await navigator.clipboard.writeText(url);
            showToast("Event QR link copied!", "success");
          } catch {
            window.prompt("Copy this event QR link:", url);
          }
        });
      });
      evContainer.querySelectorAll("button[data-view-rev]").forEach((btn) => {
        btn.addEventListener("click", () => {
          eventFilter.value = btn.dataset.viewRev;
          renderReviews();
          document.getElementById("cat-reviews-section").scrollIntoView({ behavior: "smooth" });
        });
      });
    }

    // Populate review event filter
    const prevEv = eventFilter.value || "all";
    eventFilter.innerHTML = `<option value="all">All Events</option>`;
    for (const ev of events) {
      const opt = document.createElement("option");
      opt.value = String(ev.id);
      opt.textContent = `${ev.name} (${ev.event_date})${ev.is_deleted ? " — Archived" : ""}`;
      eventFilter.appendChild(opt);
    }
    if (prevEv !== "all" && events.some((e) => String(e.id) === prevEv)) {
      eventFilter.value = prevEv;
    }

    renderReviews();
    showDashboard();
  }

  function renderReviews() {
    if (!dashboardData) return;
    const allReviews = Array.isArray(dashboardData.reviews) ? dashboardData.reviews : [];
    const evVal = eventFilter.value;
    const rateVal = ratingFilter.value;

    const byEvent =
      evVal === "all" ? allReviews : allReviews.filter((r) => String(r.event_id) === evVal);

    // Summary reflects selected event scope
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let sum = 0;
    for (const r of byEvent) {
      const n = Number(r.rating);
      if (n >= 1 && n <= 5) {
        counts[n] += 1;
        sum += n;
      }
    }
    const total = byEvent.length;
    const avg = total > 0 ? sum / total : 0;

    document.getElementById("cat-avg-score").textContent = avg.toFixed(1);
    document.getElementById("cat-avg-stars").textContent = stars(avg);
    document.getElementById("cat-avg-count").textContent = `${total} ${total === 1 ? "review" : "reviews"}`;

    document.getElementById("cat-rating-bars").innerHTML = [5, 4, 3, 2, 1]
      .map((s) => {
        const c = counts[s];
        const pct = total > 0 ? Math.round((c / total) * 100) : 0;
        return `
          <div class="rating-bar-row">
            <span>${s} ★</span>
            <div class="rating-bar-track"><div class="rating-bar-fill" style="width:${pct}%"></div></div>
            <span>${c}</span>
          </div>`;
      })
      .join("");

    const filtered =
      rateVal === "all" ? byEvent : byEvent.filter((r) => Number(r.rating) === Number(rateVal));

    const listEl = document.getElementById("cat-reviews-list");
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state">${byEvent.length === 0 ? "No reviews submitted yet." : "No reviews match this star rating."}</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        (r) => `
        <article class="review-item">
          <div class="review-meta">
            <div>
              <span class="stars-display">${stars(r.rating)}</span>
              <span class="badge badge-info" style="margin-left:8px;">${esc(r.event_name)}${r.event_deleted ? " · Archived" : ""}</span>
              ${r.customer_name ? `<strong style="margin-left:8px;">${esc(r.customer_name)}</strong>` : ""}
              ${r.customer_phone ? `<span class="help-text" style="margin-left:6px;">${esc(r.customer_phone)}</span>` : ""}
            </div>
            <span class="help-text">${esc(fmtDateTime(r.created_at))}</span>
          </div>
          <p class="review-comment">${r.comment ? esc(r.comment) : `<em class="help-text">No written comment.</em>`}</p>
        </article>`
      )
      .join("");
  }

  async function loadDashboard() {
    const evBox = document.getElementById("cat-events-container");
    const rvBox = document.getElementById("cat-reviews-list");
    if (evBox) evBox.innerHTML = loaderMarkup("Loading events...");
    if (rvBox) rvBox.innerHTML = loaderMarkup("Loading reviews from R2...");
    try {
      const data = await apiCall("/api/caterer/dashboard");
      renderDashboard(data);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    loginError.classList.add("hidden");
    loginError.textContent = "";

    const phone = phoneInput.value.trim();
    const email = emailInput.value.trim().toLowerCase();
    if (!phone || !email) {
      loginError.textContent = "Please enter both your phone number and catering email.";
      loginError.classList.remove("hidden");
      return;
    }

    loginBtn.disabled = true;
    loginBtn.textContent = "Signing in...";
    try {
      const res = await apiCall("/api/caterer/login", {
        method: "POST",
        body: JSON.stringify({ phone, email }),
        skipLogout: true,
      });
      localStorage.setItem(TOKEN_KEY, res.token);
      await loadDashboard();
    } catch (err) {
      loginError.textContent = err.message || "Could not sign in.";
      loginError.classList.remove("hidden");
    } finally {
      loginBtn.disabled = false;
      loginBtn.textContent = "View My Catering & Reviews";
    }
  });

  logoutBtn.addEventListener("click", () => {
    clearToken();
    dashboardData = null;
    loginForm.reset();
    showLogin();
  });

  eventFilter.addEventListener("change", renderReviews);
  ratingFilter.addEventListener("change", renderReviews);

  // Boot
  if (getToken()) {
    loadDashboard();
  } else {
    showLogin();
  }
})();
