/**
 * Events CRUD module for the Admin Dashboard.
 */

window.EventsModule = (function () {
  const listContainer = document.getElementById("events-list-container");
  const searchInput = document.getElementById("events-search");
  const cateringFilter = document.getElementById("events-filter-catering");
  const statusFilter = document.getElementById("events-filter-status");
  const newBtn = document.getElementById("new-event-btn");

  const modal = document.getElementById("event-modal");
  const modalTitle = document.getElementById("event-modal-title");
  const modalClose = document.getElementById("event-modal-close");
  const cancelBtn = document.getElementById("event-cancel-btn");
  const form = document.getElementById("event-form");
  const idInput = document.getElementById("event-form-id");
  const cateringInput = document.getElementById("event-catering");
  const nameInput = document.getElementById("event-name");
  const dateInput = document.getElementById("event-date");
  const notesInput = document.getElementById("event-notes");
  const activeInput = document.getElementById("event-active");
  const saveBtn = document.getElementById("event-save-btn");

  if (!listContainer) return null;

  newBtn.addEventListener("click", () => openModal(null));
  modalClose.addEventListener("click", closeModal);
  cancelBtn.addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  searchInput.addEventListener("input", render);
  if (cateringFilter) cateringFilter.addEventListener("change", render);
  statusFilter.addEventListener("change", render);
  form.addEventListener("submit", handleSave);

  function filterByCatering(cateringIdStr) {
    if (cateringFilter) cateringFilter.value = cateringIdStr || "all";
    render();
  }

  async function loadEvents() {
    listContainer.innerHTML = `<div class="empty-state">Loading events...</div>`;
    try {
      const data = await apiFetch("/api/events");
      window.AdminApp.events = Array.isArray(data.events) ? data.events : [];
      window.AdminApp.syncEventDropdowns();
      window.AdminApp.updateSummaryStats();
      render();
      if (window.QrModule) window.QrModule.render();
    } catch (err) {
      listContainer.innerHTML = `<div class="empty-state">Error loading events: ${escapeHtml(err.message)}</div>`;
      showToast(err.message, "error");
    }
  }

  function render() {
    const query = searchInput.value.trim().toLowerCase();
    const filter = statusFilter.value;
    const catFilter = cateringFilter ? cateringFilter.value : "all";

    const filtered = window.AdminApp.events.filter((ev) => {
      if (filter === "active" && Number(ev.is_active) !== 1) return false;
      if (filter === "inactive" && Number(ev.is_active) === 1) return false;
      if (catFilter === "none" && ev.catering_id) return false;
      if (catFilter !== "all" && catFilter !== "none" && String(ev.catering_id) !== catFilter) return false;
      if (!query) return true;
      return (
        String(ev.name || "").toLowerCase().includes(query) ||
        String(ev.catering_name || "").toLowerCase().includes(query) ||
        String(ev.event_date || "").toLowerCase().includes(query) ||
        String(ev.notes || "").toLowerCase().includes(query)
      );
    });

    if (filtered.length === 0) {
      listContainer.innerHTML = `
        <div class="empty-state">
          ${window.AdminApp.events.length === 0
            ? 'No events yet. Click <strong>+ New Event</strong> to create your first catering event.'
            : "No events match your current search or filter."}
        </div>`;
      return;
    }

    const rowsHtml = filtered
      .map((ev) => {
        const isActive = Number(ev.is_active) === 1;
        const badgeClass = isActive ? "badge-active badge-dot" : "badge-inactive badge-dot";
        const badgeLabel = isActive ? "Active" : "Inactive";
        const ratingHtml =
          Number(ev.review_count) > 0
            ? `<span class="rating-pill"><span class="rating-star">★</span> ${Number(ev.avg_rating).toFixed(1)} <span class="rating-count">(${ev.review_count})</span></span>`
            : `<span class="help-text">—</span>`;

        const cateringBadge = ev.catering_name
          ? `<span class="badge badge-info">${escapeHtml(ev.catering_name)}</span>`
          : `<span class="badge badge-muted">Unlinked</span>`;
        const qrUrl = ev.event_qr_id
          ? `${getQrBaseUrl()}/qr/${encodeURIComponent(ev.event_qr_id)}`
          : "";
        const qrActionCell = ev.event_qr_id
          ? `<div class="qr-cell-stack">
               <code>${escapeHtml(ev.event_qr_id)}</code>
               <a class="qr-live-link" href="${escapeHtml(qrUrl)}" target="_blank" rel="noopener">Open Live ↗</a>
             </div>`
          : `<button type="button" class="btn btn-secondary btn-xs" data-action="gen-qr" data-id="${ev.id}">+ Create QR</button>`;

        return `
          <tr>
            <td>
              <div class="event-title-cell">${escapeHtml(ev.name)}</div>
              <div class="event-notes-snippet">ID: <code>${escapeHtml(ev.id)}</code>${ev.notes ? ` &middot; ${escapeHtml(ev.notes)}` : ""}</div>
            </td>
            <td>${cateringBadge}</td>
            <td class="date-cell">${escapeHtml(formatDate(ev.event_date))}</td>
            <td><span class="badge ${badgeClass}">${badgeLabel}</span></td>
            <td>${qrActionCell}</td>
            <td>${ratingHtml}</td>
            <td class="td-actions">
              <div class="action-menu">
                <button
                  type="button"
                  class="action-kebab-btn"
                  data-event-kebab="${ev.id}"
                  aria-haspopup="menu"
                  aria-expanded="false"
                  aria-label="Actions for ${escapeHtml(ev.name)}"
                >&#8942;</button>
                <div class="action-menu-dropdown" role="menu">
                  <button type="button" class="action-menu-item" role="menuitem" data-action="menu" data-id="${ev.id}">Menu</button>
                  <button type="button" class="action-menu-item" role="menuitem" data-action="reviews" data-id="${ev.id}">Reviews</button>
                  <button type="button" class="action-menu-item" role="menuitem" data-action="edit" data-id="${ev.id}">Edit</button>
                  <button type="button" class="action-menu-item" role="menuitem" data-action="toggle" data-id="${ev.id}">${isActive ? "Deactivate" : "Activate"}</button>
                  <div class="action-menu-divider"></div>
                  <button type="button" class="action-menu-item action-menu-danger" role="menuitem" data-action="delete" data-id="${ev.id}">Delete</button>
                </div>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    listContainer.innerHTML = `
      <div class="table-scroll table-modern">
        <table>
          <thead>
            <tr>
              <th>Event / Venue</th>
              <th>Catering</th>
              <th>Date</th>
              <th>Status</th>
              <th>QR Code</th>
              <th>Reviews</th>
              <th class="th-actions">Actions</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    function closeMenus() {
      document.querySelectorAll(".action-menu-dropdown.open").forEach((m) => m.classList.remove("open"));
      document.querySelectorAll(".action-kebab-btn[aria-expanded='true']").forEach((b) => b.setAttribute("aria-expanded", "false"));
    }

    function openMenu(btn, dropdown) {
      const wasOpen = dropdown.classList.contains("open");
      closeMenus();
      if (wasOpen) return;

      const rect = btn.getBoundingClientRect();
      dropdown.classList.add("open");
      btn.setAttribute("aria-expanded", "true");

      const menuWidth = 156;
      const menuHeight = dropdown.offsetHeight || 200;
      const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
      const openAbove = rect.bottom + menuHeight + 8 > window.innerHeight && rect.top > menuHeight + 8;
      const top = openAbove ? rect.top - menuHeight - 6 : rect.bottom + 6;
      dropdown.style.left = `${left}px`;
      dropdown.style.top = `${top}px`;
    }

    listContainer.querySelectorAll("button[data-event-kebab]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const dropdown = btn.nextElementSibling;
        if (dropdown) openMenu(btn, dropdown);
      });
    });

    listContainer.querySelectorAll("button[data-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeMenus();
        handleRowAction(btn.dataset.action, Number(btn.dataset.id));
      });
    });
  }

  function openModal(eventObj) {
    if (eventObj) {
      modalTitle.textContent = "Edit Event";
      idInput.value = String(eventObj.id);
      if (cateringInput) cateringInput.value = eventObj.catering_id ? String(eventObj.catering_id) : "";
      nameInput.value = eventObj.name || "";
      dateInput.value = eventObj.event_date || "";
      notesInput.value = eventObj.notes || "";
      activeInput.checked = Number(eventObj.is_active) === 1;
    } else {
      modalTitle.textContent = "New Event";
      idInput.value = "";
      if (cateringInput) {
        const activeFilterVal = cateringFilter ? cateringFilter.value : "all";
        cateringInput.value =
          activeFilterVal !== "all" && activeFilterVal !== "none"
            ? activeFilterVal
            : window.AdminApp.caterings.length === 1
              ? String(window.AdminApp.caterings[0].id)
              : "";
      }
      nameInput.value = "";
      dateInput.value = new Date().toISOString().slice(0, 10);
      notesInput.value = "";
      activeInput.checked = true;
    }
    modal.classList.remove("hidden");
    nameInput.focus();
  }

  function closeModal() {
    modal.classList.add("hidden");
    form.reset();
  }

  async function handleSave(e) {
    e.preventDefault();
    const id = idInput.value ? Number(idInput.value) : null;
    const payload = {
      catering_id: cateringInput && cateringInput.value ? Number(cateringInput.value) : null,
      name: nameInput.value.trim(),
      event_date: dateInput.value,
      notes: notesInput.value.trim(),
      is_active: activeInput.checked,
    };

    if (!payload.name || !payload.event_date) {
      showToast("Event name and date are required.", "error");
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    try {
      if (id) {
        await apiFetch(`/api/events/${id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        showToast("Event updated.", "success");
      } else {
        await apiFetch("/api/events", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showToast("Event created.", "success");
      }
      closeModal();
      await Promise.all([
        loadEvents(),
        window.QrModule ? window.QrModule.refresh() : null,
        window.CateringModule ? window.CateringModule.loadProfile() : null,
      ]);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Event";
    }
  }

  async function handleRowAction(action, id) {
    const ev = window.AdminApp.events.find((e) => Number(e.id) === id);
    if (!ev) return;

    if (action === "edit") {
      openModal(ev);
      return;
    }
    if (action === "menu") {
      window.AdminApp.switchTab("menu", { eventId: id });
      return;
    }
    if (action === "reviews") {
      window.AdminApp.switchTab("reviews", { eventId: id });
      return;
    }
    if (action === "gen-qr") {
      try {
        await apiFetch("/api/qr/assign", {
          method: "POST",
          body: JSON.stringify({ active_event_id: id }),
        });
        showToast(`QR link created for "${ev.name}"!`, "success");
        await Promise.all([
          loadEvents(),
          window.QrModule ? window.QrModule.refresh() : null,
        ]);
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "toggle") {
      try {
        const nextActive = Number(ev.is_active) === 1 ? 0 : 1;
        await apiFetch(`/api/events/${id}`, {
          method: "PUT",
          body: JSON.stringify({ is_active: nextActive }),
        });
        showToast(`Event marked ${nextActive ? "active" : "inactive"}.`, "success");
        await loadEvents();
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }
    if (action === "delete") {
      const ok = window.confirm(
        `Delete "${ev.name}"?\n\nIts menu, reviews, and custom template will be removed. Assigned physical QR codes will remain intact and become unassigned.`
      );
      if (!ok) return;
      try {
        await apiFetch(`/api/events/${id}`, { method: "DELETE" });
        showToast("Event deleted.", "success");
        await Promise.all([
          loadEvents(),
          window.QrModule ? window.QrModule.refresh() : null,
          window.CateringModule ? window.CateringModule.loadProfile() : null,
        ]);
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  }

  return { loadEvents, filterByCatering };
})();
