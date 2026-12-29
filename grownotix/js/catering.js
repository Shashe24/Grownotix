/**
 * Catering Businesses module (1 catering -> many events).
 * Opens right after login so admins add/select caterings before managing Events.
 */

window.CateringModule = (function () {
  const form = document.getElementById("catering-profile-form");
  const idInput = document.getElementById("catering-form-id");
  const nameInput = document.getElementById("catering-name");
  const phoneInput = document.getElementById("catering-phone");
  const ownerNameInput = document.getElementById("owner-name");
  const ownerPhoneInput = document.getElementById("owner-phone");
  const emailInput = document.getElementById("catering-email");
  const logoInput = document.getElementById("catering-logo-input");
  const logoChooseBtn = document.getElementById("catering-logo-choose-btn");
  const logoRemoveBtn = document.getElementById("catering-logo-remove-btn");
  const logoPreview = document.getElementById("catering-logo-preview");
  const logoPlaceholder = document.getElementById("catering-logo-placeholder");
  const logoStatus = document.getElementById("catering-logo-status");
  const saveBtn = document.getElementById("catering-save-btn");
  const cancelEditBtn = document.getElementById("catering-cancel-edit-btn");
  const skipBtn = document.getElementById("catering-skip-btn");
  const statusEl = document.getElementById("catering-profile-status");
  const errorBox = document.getElementById("catering-profile-error");
  const listContainer = document.getElementById("caterings-list-container");
  const searchInput = document.getElementById("caterings-search");
  const countBadge = document.getElementById("caterings-count-badge");
  const paginationEl = document.getElementById("caterings-pagination");
  const topbarBadge = document.getElementById("topbar-catering-name");

  if (!form) return null;

  const PAGE_SIZE = 7;
  let currentPage = 1;
  let pendingLogoFile = null;
  let pendingPreviewObjectUrl = null;
  let editingExistingLogoUrl = "";

  form.addEventListener("submit", handleSave);
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      currentPage = 1;
      renderList();
    });
  }
  if (logoChooseBtn && logoInput) {
    logoChooseBtn.addEventListener("click", () => logoInput.click());
    logoInput.addEventListener("change", handleLogoPicked);
  }
  if (logoRemoveBtn) {
    logoRemoveBtn.addEventListener("click", handleRemoveLogo);
  }
  if (cancelEditBtn) {
    cancelEditBtn.addEventListener("click", resetForm);
  }
  if (skipBtn) {
    skipBtn.addEventListener("click", () => {
      window.AdminApp.switchTab("events");
    });
  }

  function clearPendingObjectUrl() {
    if (pendingPreviewObjectUrl) {
      URL.revokeObjectURL(pendingPreviewObjectUrl);
      pendingPreviewObjectUrl = null;
    }
  }

  function showLogoPreview(src) {
    if (!logoPreview || !logoPlaceholder) return;
    if (src) {
      logoPreview.src = src;
      logoPreview.classList.remove("hidden");
      logoPlaceholder.classList.add("hidden");
      if (logoRemoveBtn) logoRemoveBtn.classList.remove("hidden");
    } else {
      logoPreview.removeAttribute("src");
      logoPreview.classList.add("hidden");
      logoPlaceholder.classList.remove("hidden");
      if (logoRemoveBtn) logoRemoveBtn.classList.add("hidden");
    }
  }

  function setLogoStatus(text, tone = "") {
    if (!logoStatus) return;
    logoStatus.className = "help-text mt-sm" + (tone ? ` logo-status-${tone}` : "");
    logoStatus.textContent = text;
  }

  function fullLogoUrl(logoPath) {
    if (!logoPath) return "";
    return /^https?:\/\//i.test(logoPath) ? logoPath : `${getApiBaseUrl()}${logoPath}`;
  }

  async function handleLogoPicked() {
    const file = logoInput.files?.[0];
    if (!file) return;

    const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      logoInput.value = "";
      pendingLogoFile = null;
      setLogoStatus("Invalid file type. Please choose a PNG, JPG, or WebP image.", "err");
      showToast("Only PNG, JPG, or WebP logos are allowed.", "error");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      logoInput.value = "";
      pendingLogoFile = null;
      setLogoStatus("Logo file is larger than 5 MB.", "err");
      showToast("Logo must be 5 MB or smaller.", "error");
      return;
    }

    setLogoStatus("Checking image dimensions...");
    const objUrl = URL.createObjectURL(file);
    try {
      const dims = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => reject(new Error("Could not read image file."));
        img.src = objUrl;
      });

      if (dims.w !== 1080 || dims.h !== 1080) {
        URL.revokeObjectURL(objUrl);
        logoInput.value = "";
        pendingLogoFile = null;
        showLogoPreview(editingExistingLogoUrl);
        setLogoStatus(
          `Logo must be exactly 1080 × 1080 px (your image is ${dims.w} × ${dims.h} px).`,
          "err"
        );
        showToast(`Logo is ${dims.w}×${dims.h} px — must be 1080×1080 px.`, "error");
        return;
      }

      clearPendingObjectUrl();
      pendingPreviewObjectUrl = objUrl;
      pendingLogoFile = file;
      showLogoPreview(objUrl);
      setLogoStatus(`✓ ${file.name} (1080 × 1080 px) ready to save.`, "ok");
    } catch (err) {
      URL.revokeObjectURL(objUrl);
      logoInput.value = "";
      pendingLogoFile = null;
      setLogoStatus(err.message || "Could not validate image.", "err");
    }
  }

  async function handleRemoveLogo() {
    const editingId = idInput.value ? Number(idInput.value) : null;

    if (pendingLogoFile) {
      clearPendingObjectUrl();
      pendingLogoFile = null;
      if (logoInput) logoInput.value = "";
      showLogoPreview(editingExistingLogoUrl);
      setLogoStatus(
        editingExistingLogoUrl
          ? "Showing current saved logo (1080 × 1080 px)."
          : "Required size: exactly 1080 × 1080 px (max 5 MB)."
      );
      return;
    }

    if (!editingId || !editingExistingLogoUrl) return;
    const ok = window.confirm("Remove this catering logo from Cloudflare R2 and D1?");
    if (!ok) return;

    logoRemoveBtn.disabled = true;
    try {
      await apiFetch(`/api/caterings/${editingId}/logo`, { method: "DELETE" });
      editingExistingLogoUrl = "";
      showLogoPreview("");
      setLogoStatus("Logo removed from R2 and D1.");
      showToast("Catering logo removed.", "success");
      currentPage = 1;
      await loadProfile();
    } catch (err) {
      showToast(err.message || "Could not remove logo.", "error");
    } finally {
      logoRemoveBtn.disabled = false;
    }
  }

  function resetForm() {
    idInput.value = "";
    form.reset();
    clearPendingObjectUrl();
    pendingLogoFile = null;
    editingExistingLogoUrl = "";
    if (logoInput) logoInput.value = "";
    showLogoPreview("");
    setLogoStatus("Required size: exactly 1080 × 1080 px (max 5 MB). Shown on the left of your catering name on the guest page.");
    errorBox.classList.add("hidden");
    errorBox.textContent = "";
    saveBtn.textContent = "Save & Continue to Events →";
    if (cancelEditBtn) cancelEditBtn.classList.add("hidden");
    if (statusEl) {
      statusEl.textContent =
        window.AdminApp.caterings.length > 0
          ? "Add another catering below, or jump straight to Events."
          : "Add your first catering business to continue to Events.";
    }
  }

  function editCatering(c) {
    idInput.value = String(c.id);
    nameInput.value = c.catering_name || "";
    phoneInput.value = c.catering_phone || "";
    ownerNameInput.value = c.owner_name || "";
    ownerPhoneInput.value = c.owner_phone || "";
    emailInput.value = c.catering_email || "";
    clearPendingObjectUrl();
    pendingLogoFile = null;
    if (logoInput) logoInput.value = "";
    editingExistingLogoUrl = fullLogoUrl(c.logo_url);
    showLogoPreview(editingExistingLogoUrl);
    setLogoStatus(
      editingExistingLogoUrl
        ? "Current logo (1080 × 1080 px). Upload a new file to replace it, or click Remove Logo."
        : "No logo uploaded yet. Upload a 1080 × 1080 px PNG, JPG, or WebP."
    );
    errorBox.classList.add("hidden");
    errorBox.textContent = "";
    saveBtn.textContent = "Update Catering";
    if (cancelEditBtn) cancelEditBtn.classList.remove("hidden");
    if (statusEl) statusEl.textContent = `Editing: ${c.catering_name}`;
    nameInput.focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updateHeaderAndButtons() {
    const list = window.AdminApp.caterings || [];
    if (list.length > 0) {
      if (skipBtn) skipBtn.classList.remove("hidden");
      if (topbarBadge) {
        topbarBadge.textContent =
          list.length === 1 ? list[0].catering_name : `${list.length} Caterings`;
        topbarBadge.classList.remove("hidden");
      }
      if (!idInput.value && statusEl) {
        statusEl.textContent = "Add another catering below, or jump straight to Events.";
      }
    } else {
      if (skipBtn) skipBtn.classList.add("hidden");
      if (topbarBadge) {
        topbarBadge.textContent = "";
        topbarBadge.classList.add("hidden");
      }
      if (statusEl) {
        statusEl.textContent = "Add your first catering business to continue to Events.";
      }
    }
  }

  function closeActionMenus() {
    document.querySelectorAll(".action-menu-dropdown.open").forEach((menu) => {
      menu.classList.remove("open");
    });
    document.querySelectorAll(".action-kebab-btn[aria-expanded='true']").forEach((btn) => {
      btn.setAttribute("aria-expanded", "false");
    });
  }

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".action-menu")) closeActionMenus();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeActionMenus();
  });
  window.addEventListener("scroll", closeActionMenus, true);
  window.addEventListener("resize", closeActionMenus);

  function toggleActionMenu(btn, dropdown) {
    const isOpen = dropdown.classList.contains("open");
    closeActionMenus();
    if (isOpen) return;

    const rect = btn.getBoundingClientRect();
    dropdown.classList.add("open");
    btn.setAttribute("aria-expanded", "true");

    const menuWidth = 148;
    const menuHeight = dropdown.offsetHeight || 156;
    const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
    const openAbove = rect.bottom + menuHeight + 8 > window.innerHeight && rect.top > menuHeight + 8;
    const top = openAbove ? rect.top - menuHeight - 6 : rect.bottom + 6;

    dropdown.style.left = `${left}px`;
    dropdown.style.top = `${top}px`;
  }

  function updateCountBadge(totalCount, filteredCount, isFiltered) {
    if (!countBadge) return;
    if (isFiltered) {
      countBadge.textContent = `${filteredCount} of ${totalCount}`;
    } else {
      countBadge.textContent = `${totalCount} ${totalCount === 1 ? "Catering" : "Caterings"}`;
    }
  }

  function renderList() {
    if (!listContainer) return;
    const allList = window.AdminApp.caterings || [];

    if (allList.length === 0) {
      updateCountBadge(0, 0, false);
      listContainer.innerHTML = `<div class="empty-state">No caterings added yet. Use the form above to add your first catering business.</div>`;
      if (paginationEl) paginationEl.classList.add("hidden");
      return;
    }

    const query = searchInput ? searchInput.value.trim().toLowerCase() : "";
    const filtered = !query
      ? allList
      : allList.filter((c) => {
          return (
            String(c.catering_name || "").toLowerCase().includes(query) ||
            String(c.catering_email || "").toLowerCase().includes(query) ||
            String(c.catering_phone || "").toLowerCase().includes(query) ||
            String(c.owner_name || "").toLowerCase().includes(query) ||
            String(c.owner_phone || "").toLowerCase().includes(query)
          );
        });

    updateCountBadge(allList.length, filtered.length, Boolean(query));

    if (filtered.length === 0) {
      listContainer.innerHTML = `<div class="empty-state">No caterings match "<strong>${escapeHtml(searchInput.value.trim())}</strong>".</div>`;
      if (paginationEl) paginationEl.classList.add("hidden");
      return;
    }

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    const startIdx = (currentPage - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);
    const showingFrom = startIdx + 1;
    const showingTo = startIdx + pageItems.length;

    const rowsHtml = pageItems
      .map((c) => {
        const count = Number(c.event_count) || 0;
        const logoUrl = fullLogoUrl(c.logo_url);
        const initial = String(c.catering_name || "C").trim().charAt(0).toUpperCase() || "C";
        const logoHtml = logoUrl
          ? `<img class="catering-table-logo" src="${escapeHtml(logoUrl)}" alt="${escapeHtml(c.catering_name)} logo" />`
          : `<span class="catering-table-monogram" aria-hidden="true">${escapeHtml(initial)}</span>`;

        return `
          <tr>
            <td>
              <div class="catering-name-cell">
                ${logoHtml}
                <div>
                  <div class="event-title-cell">${escapeHtml(c.catering_name)}</div>
                  <div class="event-notes-snippet">${escapeHtml(c.catering_email)}</div>
                </div>
              </div>
            </td>
            <td>${escapeHtml(c.catering_phone)}</td>
            <td>
              <div>${escapeHtml(c.owner_name)}</div>
              ${c.owner_phone ? `<div class="event-notes-snippet">${escapeHtml(c.owner_phone)}</div>` : ""}
            </td>
            <td><span class="badge badge-info">${count} ${count === 1 ? "event" : "events"}</span></td>
            <td>
              <div class="action-menu">
                <button
                  type="button"
                  class="action-kebab-btn"
                  data-kebab-btn="${c.id}"
                  aria-haspopup="menu"
                  aria-expanded="false"
                  aria-label="Actions for ${escapeHtml(c.catering_name)}"
                >&#8942;</button>
                <div class="action-menu-dropdown" role="menu">
                  <button type="button" class="action-menu-item" role="menuitem" data-catering-action="events" data-id="${c.id}">Events</button>
                  <button type="button" class="action-menu-item" role="menuitem" data-catering-action="edit" data-id="${c.id}">Edit</button>
                  <div class="action-menu-divider"></div>
                  <button type="button" class="action-menu-item action-menu-danger" role="menuitem" data-catering-action="delete" data-id="${c.id}">Delete</button>
                </div>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");

    listContainer.innerHTML = `
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Catering / Email</th>
              <th>Catering Phone</th>
              <th>Owner</th>
              <th>Linked Events</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    listContainer.querySelectorAll("button[data-kebab-btn]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const dropdown = btn.nextElementSibling;
        if (dropdown) toggleActionMenu(btn, dropdown);
      });
    });

    listContainer.querySelectorAll("button[data-catering-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeActionMenus();
        handleRowAction(btn.dataset.cateringAction, Number(btn.dataset.id));
      });
    });

    if (paginationEl) {
      paginationEl.classList.remove("hidden");
      paginationEl.innerHTML = `
        <span class="pagination-info">
          Showing <strong>${showingFrom}&ndash;${showingTo}</strong> of <strong>${filtered.length}</strong> ${filtered.length === 1 ? "catering" : "caterings"}
        </span>
        <div class="pagination-controls">
          <button type="button" id="cat-prev-page" class="btn btn-secondary btn-sm" ${currentPage <= 1 ? "disabled" : ""}>&larr; Prev</button>
          <span class="pagination-page">Page <strong>${currentPage}</strong> of <strong>${totalPages}</strong></span>
          <button type="button" id="cat-next-page" class="btn btn-secondary btn-sm" ${currentPage >= totalPages ? "disabled" : ""}>Next &rarr;</button>
        </div>
      `;
      const prevBtn = document.getElementById("cat-prev-page");
      const nextBtn = document.getElementById("cat-next-page");
      if (prevBtn) {
        prevBtn.addEventListener("click", () => {
          if (currentPage > 1) {
            currentPage -= 1;
            renderList();
          }
        });
      }
      if (nextBtn) {
        nextBtn.addEventListener("click", () => {
          if (currentPage < totalPages) {
            currentPage += 1;
            renderList();
          }
        });
      }
    }
  }

  async function loadProfile() {
    try {
      const data = await apiFetch("/api/caterings");
      window.AdminApp.caterings = Array.isArray(data.caterings) ? data.caterings : [];
      window.AdminApp.syncCateringDropdowns();
      updateHeaderAndButtons();
      renderList();
    } catch (err) {
      console.error("Could not load caterings:", err);
      if (listContainer) {
        listContainer.innerHTML = `<div class="empty-state">Error loading caterings: ${escapeHtml(err.message)}</div>`;
      }
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    errorBox.classList.add("hidden");
    errorBox.textContent = "";

    const editingId = idInput.value ? Number(idInput.value) : null;
    const payload = {
      catering_name: nameInput.value.trim(),
      catering_phone: phoneInput.value.trim(),
      owner_name: ownerNameInput.value.trim(),
      owner_phone: ownerPhoneInput.value.trim(),
      catering_email: emailInput.value.trim().toLowerCase(),
    };

    if (
      !payload.catering_name ||
      !payload.catering_phone ||
      !payload.owner_name ||
      !payload.catering_email
    ) {
      errorBox.textContent = "Please fill in all required catering and owner details.";
      errorBox.classList.remove("hidden");
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    try {
      let targetId = editingId;
      if (editingId) {
        await apiFetch(`/api/caterings/${editingId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      } else {
        const res = await apiFetch("/api/caterings", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        targetId = res?.catering?.id || null;
      }

      if (pendingLogoFile && targetId) {
        const fd = new FormData();
        fd.append("file", pendingLogoFile);
        await apiFetch(`/api/caterings/${targetId}/logo`, {
          method: "POST",
          body: fd,
        });
      }

      if (editingId) {
        showToast(pendingLogoFile ? "Catering & 1080×1080 logo updated!" : "Catering updated!", "success");
        currentPage = 1;
        resetForm();
        await Promise.all([loadProfile(), window.EventsModule ? window.EventsModule.loadEvents() : null]);
      } else {
        showToast(
          pendingLogoFile
            ? "Catering & 1080×1080 logo saved!"
            : "Catering saved! Add events to generate each event's QR code.",
          "success"
        );
        currentPage = 1;
        resetForm();
        await Promise.all([
          loadProfile(),
          window.EventsModule ? window.EventsModule.loadEvents() : null,
          window.QrModule ? window.QrModule.refresh() : null,
        ]);
        if (window.EventsModule && targetId) {
          window.EventsModule.filterByCatering(String(targetId));
        }
        window.AdminApp.switchTab("events");
      }
    } catch (err) {
      errorBox.textContent = err.message || "Could not save catering details.";
      errorBox.classList.remove("hidden");
      showToast(err.message || "Save failed.", "error");
    } finally {
      saveBtn.disabled = false;
      if (!idInput.value) saveBtn.textContent = "Save & Continue to Events →";
      else saveBtn.textContent = "Update Catering";
    }
  }

  async function handleRowAction(action, id) {
    const c = window.AdminApp.caterings.find((item) => Number(item.id) === id);
    if (!c) return;

    if (action === "edit") {
      editCatering(c);
      return;
    }
    if (action === "events") {
      if (window.EventsModule) window.EventsModule.filterByCatering(String(id));
      window.AdminApp.switchTab("events");
      return;
    }
    if (action === "qr") {
      window.AdminApp.switchTab("qr");
      return;
    }
    if (action === "delete") {
      const ok = window.confirm(
        `Delete "${c.catering_name}"?\n\nIts linked events will NOT be deleted — they will simply become unlinked.`
      );
      if (!ok) return;
      try {
        await apiFetch(`/api/caterings/${id}`, { method: "DELETE" });
        showToast("Catering deleted.", "success");
        if (idInput.value && Number(idInput.value) === id) resetForm();
        await Promise.all([loadProfile(), window.EventsModule ? window.EventsModule.loadEvents() : null]);
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  }

  return { loadProfile };
})();
