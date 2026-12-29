/**
 * Admin Reviews Viewer module.
 * Reads ALL reviews directly from permanent Cloudflare R2 JSON files (`reviews/event-*.json`),
 * including archived reviews from deleted events.
 * Features searchable combobox dropdowns for BOTH Catering Name and Event Name/ID.
 */

window.ReviewsModule = (function () {
  const catCombo = document.getElementById("reviews-catering-combo");
  const catInput = document.getElementById("reviews-catering-search");
  const catClear = document.getElementById("reviews-catering-clear");
  const catToggle = document.getElementById("reviews-catering-toggle");
  const catMenu = document.getElementById("reviews-catering-menu");

  const evCombo = document.getElementById("reviews-event-combo");
  const evInput = document.getElementById("reviews-event-search");
  const evClear = document.getElementById("reviews-event-clear");
  const evToggle = document.getElementById("reviews-event-toggle");
  const evMenu = document.getElementById("reviews-event-menu");

  const ratingFilter = document.getElementById("reviews-rating-filter");
  const refreshBtn = document.getElementById("refresh-reviews-btn");
  const summaryCard = document.getElementById("reviews-summary-card");
  const avgScoreEl = document.getElementById("reviews-avg-score");
  const avgStarsEl = document.getElementById("reviews-avg-stars");
  const totalCountEl = document.getElementById("reviews-total-count");
  const barsEl = document.getElementById("reviews-bars");
  const listContainer = document.getElementById("reviews-list-container");

  if (!catInput || !evInput || !listContainer) return null;

  let allReviews = [];
  let r2Events = [];
  let r2Caterings = [];
  let hasLoaded = false;

  // Selected filter values (empty string = All)
  let selectedCateringKey = ""; // e.g. "id:3" or "name:dhanu catering"
  let selectedCateringLabel = "";
  let selectedEventId = "";

  function makeCateringKey(cateringId, cateringName) {
    if (cateringId !== null && cateringId !== undefined && cateringId !== "") {
      return `id:${cateringId}`;
    }
    return `name:${String(cateringName || "").trim().toLowerCase()}`;
  }

  function renderStars(rating) {
    const rounded = Math.round(Number(rating) || 0);
    return "★".repeat(Math.max(0, Math.min(5, rounded))) + "☆".repeat(Math.max(0, 5 - rounded));
  }

  function updateClearButtons() {
    catClear.classList.toggle("hidden", !selectedCateringKey && !catInput.value.trim());
    evClear.classList.toggle("hidden", !selectedEventId && !evInput.value.trim());
  }

  function closeMenu(menuEl, inputEl) {
    menuEl.classList.add("hidden");
    inputEl.setAttribute("aria-expanded", "false");
  }

  function openMenu(menuEl, inputEl) {
    menuEl.classList.remove("hidden");
    inputEl.setAttribute("aria-expanded", "true");
  }

  function buildCateringOptions() {
    const map = new Map();

    // Seed from admin's live caterings list + any catering names present in R2 review files
    for (const c of window.AdminApp?.caterings || []) {
      const key = makeCateringKey(c.id, c.catering_name);
      if (!map.has(key)) {
        map.set(key, { key, name: c.catering_name, reviewCount: 0, eventCount: 0 });
      }
    }
    for (const c of r2Caterings) {
      const key = makeCateringKey(c.catering_id, c.catering_name);
      if (!map.has(key)) {
        map.set(key, { key, name: c.catering_name, reviewCount: 0, eventCount: 0 });
      }
    }

    for (const ev of r2Events) {
      if (!ev.catering_name && !ev.catering_id) continue;
      const key = makeCateringKey(ev.catering_id, ev.catering_name);
      if (!map.has(key)) {
        map.set(key, { key, name: ev.catering_name || `Catering #${ev.catering_id}`, reviewCount: 0, eventCount: 0 });
      }
      const entry = map.get(key);
      entry.eventCount += 1;
      entry.reviewCount += Number(ev.review_count) || 0;
    }

    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  function renderCateringMenu(filterText = "") {
    const q = String(filterText || "").trim().toLowerCase();
    const allOpts = buildCateringOptions();
    const matched = q
      ? allOpts.filter((o) => o.name.toLowerCase().includes(q))
      : allOpts;

    let html = `
      <button type="button" class="combo-option ${!selectedCateringKey ? "active" : ""}" data-cat-key="" data-cat-name="" role="option">
        <span class="combo-option-main">
          <span class="combo-option-title">All Caterings</span>
        </span>
        <span class="combo-option-count">${allReviews.length}</span>
      </button>`;

    if (matched.length === 0) {
      html += `<div class="combo-empty">No matching catering found</div>`;
    } else {
      html += matched
        .map(
          (o) => `
          <button type="button" class="combo-option ${selectedCateringKey === o.key ? "active" : ""}" data-cat-key="${escapeHtml(o.key)}" data-cat-name="${escapeHtml(o.name)}" role="option">
            <span class="combo-option-main">
              <span class="combo-option-title">${escapeHtml(o.name)}</span>
              <span class="combo-option-sub">${o.eventCount} ${o.eventCount === 1 ? "event" : "events"} in R2</span>
            </span>
            <span class="combo-option-count">${o.reviewCount}</span>
          </button>`
        )
        .join("");
    }

    catMenu.innerHTML = html;
    catMenu.querySelectorAll("button[data-cat-key]").forEach((btn) => {
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault(); // Keep focus cleanly while selecting
        selectedCateringKey = btn.dataset.catKey;
        selectedCateringLabel = btn.dataset.catName;
        catInput.value = selectedCateringLabel;

        // If the previously selected event doesn't belong to this catering, reset event filter
        if (selectedCateringKey && selectedEventId) {
          const evObj = r2Events.find((ev) => String(ev.event_id) === selectedEventId);
          if (!evObj || makeCateringKey(evObj.catering_id, evObj.catering_name) !== selectedCateringKey) {
            selectedEventId = "";
            evInput.value = "";
          }
        }

        closeMenu(catMenu, catInput);
        updateClearButtons();
        renderEventMenu("");
        renderFiltered();
      });
    });
  }

  function renderEventMenu(filterText = "") {
    const q = String(filterText || "").trim().toLowerCase();
    const scopedEvents = selectedCateringKey
      ? r2Events.filter((ev) => makeCateringKey(ev.catering_id, ev.catering_name) === selectedCateringKey)
      : r2Events;

    const matched = q
      ? scopedEvents.filter(
          (ev) =>
            String(ev.event_name || "").toLowerCase().includes(q) ||
            String(ev.event_id || "").toLowerCase().includes(q) ||
            String(ev.catering_name || "").toLowerCase().includes(q)
        )
      : scopedEvents;

    const scopedTotalReviews = scopedEvents.reduce((s, e) => s + (Number(e.review_count) || 0), 0);

    let html = `
      <button type="button" class="combo-option ${!selectedEventId ? "active" : ""}" data-ev-id="" data-ev-label="" role="option">
        <span class="combo-option-main">
          <span class="combo-option-title">${selectedCateringKey ? "All Events for Selected Catering" : "All Events (R2)"}</span>
        </span>
        <span class="combo-option-count">${scopedTotalReviews}</span>
      </button>`;

    if (matched.length === 0) {
      html += `<div class="combo-empty">No matching event in R2</div>`;
    } else {
      html += matched
        .map((ev) => {
          const subParts = [];
          if (ev.catering_name) subParts.push(ev.catering_name);
          if (ev.event_date) subParts.push(ev.event_date);
          subParts.push(`ID: ${ev.event_id}`);
          if (ev.event_deleted) subParts.push("Archived");
          const label = `${ev.event_name}${ev.event_deleted ? " (Archived)" : ""}`;
          return `
            <button type="button" class="combo-option ${String(selectedEventId) === String(ev.event_id) ? "active" : ""}" data-ev-id="${escapeHtml(String(ev.event_id))}" data-ev-label="${escapeHtml(label)}" role="option">
              <span class="combo-option-main">
                <span class="combo-option-title">${escapeHtml(ev.event_name)}</span>
                <span class="combo-option-sub">${escapeHtml(subParts.join(" · "))}</span>
              </span>
              <span class="combo-option-count">${Number(ev.review_count) || 0}</span>
            </button>`;
        })
        .join("");
    }

    evMenu.innerHTML = html;
    evMenu.querySelectorAll("button[data-ev-id]").forEach((btn) => {
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        selectedEventId = btn.dataset.evId;
        evInput.value = btn.dataset.evLabel;
        closeMenu(evMenu, evInput);
        updateClearButtons();
        renderFiltered();
      });
    });
  }

  // Catering combobox interactions
  catInput.addEventListener("focus", () => {
    closeMenu(evMenu, evInput);
    renderCateringMenu(selectedCateringKey && catInput.value === selectedCateringLabel ? "" : catInput.value);
    openMenu(catMenu, catInput);
  });
  catInput.addEventListener("input", () => {
    selectedCateringKey = "";
    selectedCateringLabel = "";
    renderCateringMenu(catInput.value);
    openMenu(catMenu, catInput);
    updateClearButtons();
    renderFiltered();
  });
  catToggle.addEventListener("click", () => {
    if (catMenu.classList.contains("hidden")) {
      catInput.focus();
      renderCateringMenu("");
      openMenu(catMenu, catInput);
    } else {
      closeMenu(catMenu, catInput);
    }
  });
  catClear.addEventListener("click", () => {
    selectedCateringKey = "";
    selectedCateringLabel = "";
    catInput.value = "";
    updateClearButtons();
    renderCateringMenu("");
    renderEventMenu(evInput.value);
    renderFiltered();
    catInput.focus();
  });

  // Event combobox interactions
  evInput.addEventListener("focus", () => {
    closeMenu(catMenu, catInput);
    renderEventMenu(selectedEventId ? "" : evInput.value);
    openMenu(evMenu, evInput);
  });
  evInput.addEventListener("input", () => {
    selectedEventId = "";
    renderEventMenu(evInput.value);
    openMenu(evMenu, evInput);
    updateClearButtons();
    renderFiltered();
  });
  evToggle.addEventListener("click", () => {
    if (evMenu.classList.contains("hidden")) {
      evInput.focus();
      renderEventMenu("");
      openMenu(evMenu, evInput);
    } else {
      closeMenu(evMenu, evInput);
    }
  });
  evClear.addEventListener("click", () => {
    selectedEventId = "";
    evInput.value = "";
    updateClearButtons();
    renderEventMenu("");
    renderFiltered();
    evInput.focus();
  });

  // Close menus when clicking outside or pressing Escape
  document.addEventListener("click", (e) => {
    if (catCombo && !catCombo.contains(e.target)) closeMenu(catMenu, catInput);
    if (evCombo && !evCombo.contains(e.target)) closeMenu(evMenu, evInput);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeMenu(catMenu, catInput);
      closeMenu(evMenu, evInput);
    }
  });

  ratingFilter.addEventListener("change", renderFiltered);
  refreshBtn.addEventListener("click", () => loadAll(selectedEventId));

  function applySelectedEvent(eventId) {
    const targetId = eventId ? String(eventId) : "";
    const evObj = targetId ? r2Events.find((e) => String(e.event_id) === targetId) : null;
    if (evObj) {
      selectedEventId = String(evObj.event_id);
      evInput.value = `${evObj.event_name}${evObj.event_deleted ? " (Archived)" : ""}`;
      selectedCateringKey = "";
      selectedCateringLabel = "";
      catInput.value = "";
    } else {
      selectedEventId = "";
      evInput.value = "";
    }
    updateClearButtons();
  }

  async function selectEvent(eventId) {
    if (!hasLoaded) {
      await loadAll(eventId);
      return;
    }
    const targetId = eventId ? String(eventId) : "";
    if (targetId && r2Events.some((e) => String(e.event_id) === targetId)) {
      applySelectedEvent(targetId);
      renderFiltered();
    } else {
      await loadAll(targetId);
    }
  }

  async function loadAll(preferredEventId = undefined) {
    refreshBtn.disabled = true;
    listContainer.innerHTML = `<div class="empty-state">Loading reviews directly from Cloudflare R2...</div>`;

    try {
      const data = await apiFetch("/api/reviews");
      allReviews = Array.isArray(data.reviews) ? data.reviews : [];
      r2Events = Array.isArray(data.events) ? data.events : [];
      r2Caterings = Array.isArray(data.caterings) ? data.caterings : [];
      hasLoaded = true;

      if (preferredEventId !== undefined) {
        applySelectedEvent(preferredEventId);
      } else {
        updateClearButtons();
      }
      renderCateringMenu("");
      renderEventMenu("");
      renderFiltered();
    } catch (err) {
      summaryCard.classList.add("hidden");
      listContainer.innerHTML = `<div class="empty-state">Error loading reviews from R2: ${escapeHtml(err.message)}</div>`;
      showToast(err.message, "error");
    } finally {
      refreshBtn.disabled = false;
    }
  }

  function renderSummary(rows) {
    summaryCard.classList.remove("hidden");
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let sum = 0;
    for (const r of rows) {
      const n = Number(r.rating);
      if (n >= 1 && n <= 5) {
        counts[n] += 1;
        sum += n;
      }
    }
    const total = rows.length;
    const avg = total > 0 ? sum / total : 0;

    avgScoreEl.textContent = avg.toFixed(1);
    avgStarsEl.textContent = renderStars(avg);
    totalCountEl.textContent = `${total} ${total === 1 ? "review" : "reviews"} (from R2)`;

    barsEl.innerHTML = [5, 4, 3, 2, 1]
      .map((star) => {
        const count = counts[star];
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        return `
          <div class="rating-bar-row">
            <span>${star} ★</span>
            <div class="rating-bar-track">
              <div class="rating-bar-fill" style="width: ${pct}%"></div>
            </div>
            <span>${count}</span>
          </div>
        `;
      })
      .join("");
  }

  function renderFiltered() {
    const catQuery = !selectedCateringKey ? catInput.value.trim().toLowerCase() : "";
    const evQuery = !selectedEventId ? evInput.value.trim().toLowerCase() : "";
    const selectedRating = ratingFilter.value;

    const scoped = allReviews.filter((r) => {
      if (selectedCateringKey && makeCateringKey(r.catering_id, r.catering_name) !== selectedCateringKey) {
        return false;
      }
      if (catQuery && !String(r.catering_name || "").toLowerCase().includes(catQuery)) {
        return false;
      }
      if (selectedEventId && String(r.event_id) !== String(selectedEventId)) {
        return false;
      }
      if (
        evQuery &&
        !String(r.event_name || "").toLowerCase().includes(evQuery) &&
        !String(r.event_id || "").toLowerCase().includes(evQuery)
      ) {
        return false;
      }
      return true;
    });

    renderSummary(scoped);

    const filtered =
      selectedRating === "all"
        ? scoped
        : scoped.filter((r) => Number(r.rating) === Number(selectedRating));

    if (filtered.length === 0) {
      listContainer.innerHTML = `
        <div class="empty-state">
          ${allReviews.length === 0
            ? "No review JSON files found in Cloudflare R2 yet."
            : "No reviews match your catering/event search or rating filter."}
        </div>`;
      return;
    }

    listContainer.innerHTML = filtered
      .map(
        (r) => `
        <article class="review-item">
          <div class="review-meta">
            <div>
              <span class="stars-display" aria-label="${Number(r.rating)} out of 5 stars">${renderStars(r.rating)}</span>
              ${r.catering_name ? `<span class="badge badge-info" style="margin-left:8px;">${escapeHtml(r.catering_name)}</span>` : ""}
              <span class="badge ${r.event_deleted ? "badge-inactive" : "badge-active"}" style="margin-left:6px;">
                ${escapeHtml(r.event_name || `Event #${r.event_id}`)}${r.event_deleted ? " · Archived" : ""}
              </span>
              ${r.customer_name ? `<strong style="margin-left:8px;">${escapeHtml(r.customer_name)}</strong>` : ""}
              ${r.customer_phone ? `<span class="help-text" style="margin-left:6px;">${escapeHtml(r.customer_phone)}</span>` : ""}
            </div>
            <span class="review-date">${escapeHtml(formatDateTime(r.created_at))}</span>
          </div>
          <p class="review-comment">
            ${r.comment ? escapeHtml(r.comment) : `<em class="help-text">No written comment left.</em>`}
          </p>
        </article>`
      )
      .join("");
  }

  return { selectEvent, loadAll };
})();
