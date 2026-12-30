/**
 * Grownotix Admin Analytics Module (pure SVG charts, zero CDN dependencies).
 * Combines live D1 data (caterings, events, QR codes) + permanent R2 reviews.
 */

window.AnalyticsModule = (function () {
  const refreshBtn = document.getElementById("analytics-refresh-btn");
  const kpiWrap = document.getElementById("analytics-kpis");
  const statusChartEl = document.getElementById("an-status-chart");
  const cateringChartEl = document.getElementById("an-catering-chart");
  const monthlyChartEl = document.getElementById("an-monthly-chart");
  const ratingsChartEl = document.getElementById("an-ratings-chart");
  const topEventsEl = document.getElementById("an-top-events");

  if (!kpiWrap) return null;

  let r2Reviews = [];
  let r2Loaded = false;
  let isFetching = false;

  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => refresh(true));
  }

  function showLoaders() {
    const loader = renderLoaderHtml("Loading analytics...");
    if (statusChartEl) statusChartEl.innerHTML = loader;
    if (cateringChartEl) cateringChartEl.innerHTML = loader;
    if (monthlyChartEl) monthlyChartEl.innerHTML = loader;
    if (ratingsChartEl) ratingsChartEl.innerHTML = loader;
    if (topEventsEl) topEventsEl.innerHTML = loader;
  }

  async function refresh(force = false) {
    if (isFetching) return;
    isFetching = true;
    if (force || !r2Loaded) showLoaders();

    try {
      const tasks = [];
      if (force || !window.AdminApp.caterings.length) {
        tasks.push(
          apiFetch("/api/caterings").then((res) => {
            window.AdminApp.caterings = Array.isArray(res.caterings) ? res.caterings : [];
          })
        );
      }
      if (force || !window.AdminApp.events.length) {
        tasks.push(
          apiFetch("/api/events").then((res) => {
            window.AdminApp.events = Array.isArray(res.events) ? res.events : [];
          })
        );
      }
      if (force || !r2Loaded) {
        tasks.push(
          apiFetch("/api/reviews")
            .then((res) => {
              r2Reviews = Array.isArray(res.reviews) ? res.reviews : [];
              r2Loaded = true;
            })
            .catch(() => {
              r2Reviews = [];
              r2Loaded = true;
            })
        );
      }
      if (tasks.length) await Promise.all(tasks);
      render();
    } catch (err) {
      console.error("Analytics load error:", err);
      showToast(err.message || "Could not load analytics.", "error");
    } finally {
      isFetching = false;
    }
  }

  function render() {
    const caterings = window.AdminApp.caterings || [];
    const events = window.AdminApp.events || [];

    const totalCaterings = caterings.length;
    const totalEvents = events.length;
    const activeEvents = events.filter((e) => Number(e.is_active) === 1).length;
    const inactiveEvents = totalEvents - activeEvents;
    const assignedQrs = events.reduce((acc, e) => acc + (Number(e.qr_count) || (e.event_qr_id ? 1 : 0)), 0);
    const totalReviews = r2Reviews.length;
    const avgRating = totalReviews
      ? r2Reviews.reduce((acc, r) => acc + Number(r.rating || 0), 0) / totalReviews
      : 0;

    // 1. KPI Grid
    kpiWrap.innerHTML = `
      <div class="stat-card an-kpi-card">
        <span class="stat-label">Total Caterings</span>
        <strong class="stat-value">${totalCaterings}</strong>
      </div>
      <div class="stat-card an-kpi-card">
        <span class="stat-label">Total Events</span>
        <strong class="stat-value">${totalEvents}</strong>
      </div>
      <div class="stat-card an-kpi-card an-kpi-emerald">
        <span class="stat-label">Active Events</span>
        <strong class="stat-value">${activeEvents}</strong>
      </div>
      <div class="stat-card an-kpi-card an-kpi-muted">
        <span class="stat-label">Inactive Events</span>
        <strong class="stat-value">${inactiveEvents}</strong>
      </div>
      <div class="stat-card an-kpi-card">
        <span class="stat-label">Assigned QR Codes</span>
        <strong class="stat-value">${assignedQrs}</strong>
      </div>
      <div class="stat-card an-kpi-card an-kpi-cyan">
        <span class="stat-label">Total Reviews</span>
        <strong class="stat-value">${totalReviews}</strong>
        <span class="an-kpi-sub">${totalReviews ? `Avg ${avgRating.toFixed(1)} ★` : "No ratings yet"}</span>
      </div>
    `;

    renderStatusDonut(activeEvents, inactiveEvents, totalEvents);
    renderEventsPerCatering(caterings, events);
    renderMonthlyEvents(events);
    renderRatingBars(r2Reviews);
    renderTopEvents(events);
  }

  function renderStatusDonut(active, inactive, total) {
    if (!statusChartEl) return;
    if (total === 0) {
      statusChartEl.innerHTML = `<div class="empty-state empty-state-compact">No events yet.</div>`;
      return;
    }
    const r = 64;
    const circ = 2 * Math.PI * r;
    const activePct = active / total;
    const activeLen = activePct * circ;
    const inactiveLen = circ - activeLen;
    const activePctRound = Math.round(activePct * 100);
    const inactivePctRound = 100 - activePctRound;

    statusChartEl.innerHTML = `
      <div class="an-donut-wrap">
        <svg viewBox="0 0 160 160" class="an-donut-svg" role="img" aria-label="Active versus inactive events donut chart">
          <circle cx="80" cy="80" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="20"></circle>
          ${inactive > 0 ? `<circle cx="80" cy="80" r="${r}" fill="none" stroke="#94a3b8" stroke-width="20" stroke-dasharray="${inactiveLen.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="${(-activeLen).toFixed(2)}" transform="rotate(-90 80 80)"></circle>` : ""}
          ${active > 0 ? `<circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--color-emerald)" stroke-width="20" stroke-dasharray="${activeLen.toFixed(2)} ${circ.toFixed(2)}" transform="rotate(-90 80 80)"></circle>` : ""}
          <text x="80" y="76" text-anchor="middle" class="an-donut-total">${total}</text>
          <text x="80" y="96" text-anchor="middle" class="an-donut-label">Events</text>
        </svg>
        <div class="an-legend">
          <div class="an-legend-item">
            <span class="an-dot" style="background:var(--color-emerald);"></span>
            <span class="an-legend-name">Active Events</span>
            <strong>${active} (${activePctRound}%)</strong>
          </div>
          <div class="an-legend-item">
            <span class="an-dot" style="background:#94a3b8;"></span>
            <span class="an-legend-name">Inactive Events</span>
            <strong>${inactive} (${inactivePctRound}%)</strong>
          </div>
        </div>
      </div>
    `;
  }

  function renderEventsPerCatering(caterings, events) {
    if (!cateringChartEl) return;
    const map = new Map();
    for (const c of caterings) {
      map.set(c.catering_name, { name: c.catering_name, total: 0, active: 0 });
    }
    for (const ev of events) {
      const key = ev.catering_name || "Unlinked";
      if (!map.has(key)) map.set(key, { name: key, total: 0, active: 0 });
      const entry = map.get(key);
      entry.total += 1;
      if (Number(ev.is_active) === 1) entry.active += 1;
    }
    const rows = [...map.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    if (rows.length === 0) {
      cateringChartEl.innerHTML = `<div class="empty-state empty-state-compact">No caterings yet.</div>`;
      return;
    }
    const maxVal = Math.max(1, ...rows.map((r) => r.total));
    cateringChartEl.innerHTML = `
      <div class="an-hbar-list">
        ${rows
          .map((row) => {
            const pct = (row.total / maxVal) * 100;
            const actPct = row.total ? (row.active / row.total) * 100 : 0;
            return `
              <div class="an-hbar-row" title="${escapeHtml(row.name)}: ${row.total} total (${row.active} active)">
                <div class="an-hbar-meta">
                  <span class="an-hbar-name">${escapeHtml(row.name)}</span>
                  <span class="an-hbar-count"><strong>${row.total}</strong> ${row.total === 1 ? "event" : "events"}</span>
                </div>
                <div class="an-hbar-track">
                  <div class="an-hbar-fill" style="width:${pct.toFixed(1)}%;">
                    <div class="an-hbar-active" style="width:${actPct.toFixed(1)}%;"></div>
                  </div>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
      <div class="an-chart-footnote"><span class="an-dot" style="background:var(--color-emerald);"></span> Active &nbsp;&nbsp;<span class="an-dot" style="background:#cbd5e1;"></span> Inactive</div>
    `;
  }

  function renderMonthlyEvents(events) {
    if (!monthlyChartEl) return;
    const monthCounts = new Map();
    for (const ev of events) {
      const ds = String(ev.event_date || "");
      const m = ds.match(/^(\d{4})-(\d{2})/);
      if (!m) continue;
      const key = `${m[1]}-${m[2]}`;
      monthCounts.set(key, (monthCounts.get(key) || 0) + 1);
    }
    const sorted = [...monthCounts.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-8);
    if (sorted.length === 0) {
      monthlyChartEl.innerHTML = `<div class="empty-state empty-state-compact">No dated events yet.</div>`;
      return;
    }
    const maxVal = Math.max(1, ...sorted.map((x) => x[1]));
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const barW = 42;
    const gap = 22;
    const chartH = 140;
    const padX = 24;
    const padTop = 24;
    const totalW = padX * 2 + sorted.length * barW + (sorted.length - 1) * gap;

    const barsSvg = sorted
      .map(([ym, cnt], idx) => {
        const [yr, mo] = ym.split("-");
        const label = `${monthNames[Number(mo) - 1] || mo} '${yr.slice(2)}`;
        const h = Math.max(6, Math.round((cnt / maxVal) * chartH));
        const x = padX + idx * (barW + gap);
        const y = padTop + chartH - h;
        return `
          <g>
            <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="8" fill="url(#anColGrad)"></rect>
            <text x="${x + barW / 2}" y="${y - 6}" text-anchor="middle" class="an-col-val">${cnt}</text>
            <text x="${x + barW / 2}" y="${padTop + chartH + 20}" text-anchor="middle" class="an-col-lbl">${label}</text>
          </g>
        `;
      })
      .join("");

    monthlyChartEl.innerHTML = `
      <div class="an-col-scroll">
        <svg viewBox="0 0 ${totalW} ${padTop + chartH + 34}" class="an-col-svg" role="img" aria-label="Events by month bar chart">
          <defs>
            <linearGradient id="anColGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--color-emerald)"></stop>
              <stop offset="100%" stop-color="var(--color-navy)"></stop>
            </linearGradient>
          </defs>
          <line x1="${padX - 6}" y1="${padTop + chartH}" x2="${totalW - padX + 6}" y2="${padTop + chartH}" stroke="#e2e8f0" stroke-width="1.5"></line>
          ${barsSvg}
        </svg>
      </div>
    `;
  }

  function renderRatingBars(reviews) {
    if (!ratingsChartEl) return;
    const total = reviews.length;
    if (total === 0) {
      ratingsChartEl.innerHTML = `<div class="empty-state empty-state-compact">No guest reviews yet.</div>`;
      return;
    }
    const rows = [5, 4, 3, 2, 1]
      .map((star) => {
        const cnt = reviews.filter((r) => Math.round(Number(r.rating)) === star).length;
        const pct = Math.round((cnt / total) * 100);
        return `
          <div class="rating-bar-row">
            <span class="rating-bar-label">${star}★</span>
            <div class="rating-bar-track"><div class="rating-bar-fill" style="width:${pct}%;"></div></div>
            <span class="rating-bar-count">${cnt} (${pct}%)</span>
          </div>
        `;
      })
      .join("");
    ratingsChartEl.innerHTML = `<div class="reviews-bars">${rows}</div>`;
  }

  function renderTopEvents(events) {
    if (!topEventsEl) return;
    const sorted = [...events]
      .filter((e) => Number(e.review_count) > 0)
      .sort((a, b) => Number(b.avg_rating || 0) - Number(a.avg_rating || 0) || Number(b.review_count || 0) - Number(a.review_count || 0))
      .slice(0, 6);

    if (sorted.length === 0) {
      topEventsEl.innerHTML = `<div class="empty-state empty-state-compact">No rated events yet.</div>`;
      return;
    }
    topEventsEl.innerHTML = `
      <div class="table-scroll table-modern">
        <table>
          <thead>
            <tr>
              <th>Event</th>
              <th>Catering</th>
              <th>Reviews</th>
              <th>Avg Rating</th>
            </tr>
          </thead>
          <tbody>
            ${sorted
              .map(
                (ev) => `
                <tr>
                  <td><a href="manage-event.html?event_id=${ev.id}" class="an-ev-link">${escapeHtml(ev.name)}</a></td>
                  <td>${escapeHtml(ev.catering_name || "Unlinked")}</td>
                  <td>${Number(ev.review_count)}</td>
                  <td><span class="rating-pill"><span class="rating-star">★</span> ${Number(ev.avg_rating).toFixed(1)}</span></td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  return { refresh, render };
})();
