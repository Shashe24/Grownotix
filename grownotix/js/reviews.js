/**
 * Reviews Viewer module (read-only in Admin Panel Phase 1).
 */

window.ReviewsModule = (function () {
  const eventSelect = document.getElementById("reviews-event-select");
  const ratingFilter = document.getElementById("reviews-rating-filter");
  const refreshBtn = document.getElementById("refresh-reviews-btn");
  const summaryCard = document.getElementById("reviews-summary-card");
  const avgScoreEl = document.getElementById("reviews-avg-score");
  const avgStarsEl = document.getElementById("reviews-avg-stars");
  const totalCountEl = document.getElementById("reviews-total-count");
  const barsEl = document.getElementById("reviews-bars");
  const listContainer = document.getElementById("reviews-list-container");

  if (!eventSelect) return null;

  let currentEventId = null;
  let allReviews = [];

  eventSelect.addEventListener("change", () => {
    const id = eventSelect.value ? Number(eventSelect.value) : null;
    loadReviews(id);
  });

  ratingFilter.addEventListener("change", renderList);
  refreshBtn.addEventListener("click", () => {
    if (currentEventId) loadReviews(currentEventId);
  });

  function selectEvent(eventId) {
    eventSelect.value = String(eventId);
    loadReviews(eventId);
  }

  function renderStars(rating) {
    const rounded = Math.round(Number(rating) || 0);
    return "★".repeat(Math.max(0, Math.min(5, rounded))) + "☆".repeat(Math.max(0, 5 - rounded));
  }

  async function loadReviews(eventId) {
    currentEventId = eventId;
    if (!eventId) {
      allReviews = [];
      refreshBtn.disabled = true;
      summaryCard.classList.add("hidden");
      listContainer.innerHTML = `<div class="empty-state">Select an event above to view its reviews.</div>`;
      return;
    }

    refreshBtn.disabled = false;
    listContainer.innerHTML = `<div class="empty-state">Loading reviews...</div>`;

    try {
      const data = await apiFetch(`/api/reviews/${eventId}`);
      allReviews = Array.isArray(data.reviews) ? data.reviews : [];
      renderSummary(data.summary || { total_reviews: 0, average_rating: 0, rating_counts: {} });
      renderList();
    } catch (err) {
      summaryCard.classList.add("hidden");
      listContainer.innerHTML = `<div class="empty-state">Error loading reviews: ${escapeHtml(err.message)}</div>`;
      showToast(err.message, "error");
    }
  }

  function renderSummary(summary) {
    summaryCard.classList.remove("hidden");
    const total = Number(summary.total_reviews) || 0;
    const avg = Number(summary.average_rating) || 0;
    const counts = summary.rating_counts || {};

    avgScoreEl.textContent = avg.toFixed(1);
    avgStarsEl.textContent = renderStars(avg);
    totalCountEl.textContent = `${total} ${total === 1 ? "review" : "reviews"}`;

    barsEl.innerHTML = [5, 4, 3, 2, 1]
      .map((star) => {
        const count = Number(counts[star]) || 0;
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

  function renderList() {
    const filter = ratingFilter.value;
    const filtered =
      filter === "all"
        ? allReviews
        : allReviews.filter((r) => Number(r.rating) === Number(filter));

    if (filtered.length === 0) {
      listContainer.innerHTML = `
        <div class="empty-state">
          ${allReviews.length === 0
            ? "No reviews submitted for this event yet. Guest review submission will be added in Phase 2."
            : "No reviews match this star rating filter."}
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

  return { selectEvent };
})();
