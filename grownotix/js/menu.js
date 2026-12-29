/**
 * Menu Builder + Custom Design (.zip) Upload & Sandboxed Preview module.
 */

window.MenuModule = (function () {
  const eventSelect = document.getElementById("menu-event-select");
  const addSectionBtn = document.getElementById("add-section-btn");
  const saveMenuBtn = document.getElementById("save-menu-btn");
  const dirtyBanner = document.getElementById("menu-dirty-banner");
  const liveLinkBanner = document.getElementById("menu-live-link-banner");
  const builderContent = document.getElementById("menu-builder-content");

  // Custom ZIP elements
  const designDisabled = document.getElementById("custom-design-disabled");
  const designControls = document.getElementById("custom-design-controls");
  const designBadge = document.getElementById("custom-design-badge");
  const dropzone = document.getElementById("zip-dropzone");
  const fileInput = document.getElementById("zip-file-input");
  const selectedNameEl = document.getElementById("zip-selected-name");
  const uploadBtn = document.getElementById("zip-upload-btn");
  const deleteZipBtn = document.getElementById("zip-delete-btn");
  const uploadStatus = document.getElementById("zip-upload-status");
  const metaWrap = document.getElementById("custom-template-meta");
  const r2PathEl = document.getElementById("template-r2-path");
  const uploadedAtEl = document.getElementById("template-uploaded-at");
  const reviewBadgeEl = document.getElementById("template-review-badge");
  const reviewNoteEl = document.getElementById("template-review-note");
  const copySnippetBtn = document.getElementById("copy-review-snippet-btn");
  const snippetEl = document.getElementById("designer-review-snippet");
  const filesListEl = document.getElementById("template-files-list");
  const previewEmpty = document.getElementById("template-preview-empty");
  const previewIframe = document.getElementById("template-preview-iframe");

  if (!eventSelect) return null;

  if (copySnippetBtn && snippetEl) {
    copySnippetBtn.addEventListener("click", async () => {
      const text = snippetEl.textContent || "";
      try {
        await navigator.clipboard.writeText(text);
        showToast("Designer review code copied!", "success");
      } catch {
        window.prompt("Copy this designer review snippet:", text);
      }
    });
  }

  let currentEventId = null;
  let sections = [];
  let isDirty = false;
  let selectedZipFile = null;

  eventSelect.addEventListener("change", () => {
    const nextId = eventSelect.value ? Number(eventSelect.value) : null;
    if (isDirty && !window.confirm("Discard unsaved menu changes?")) {
      eventSelect.value = currentEventId ? String(currentEventId) : "";
      return;
    }
    loadEventMenuAndTemplate(nextId);
  });

  addSectionBtn.addEventListener("click", () => {
    sections.push({ title: "", items: [{ name: "", description: "", price: "" }] });
    markDirty(true);
    renderMenu();
  });

  saveMenuBtn.addEventListener("click", saveMenu);

  // Dropzone wiring
  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("dragover");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file) handleZipPicked(file);
  });
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (file) handleZipPicked(file);
  });
  uploadBtn.addEventListener("click", uploadZip);
  if (deleteZipBtn) deleteZipBtn.addEventListener("click", deleteZip);

  function selectEvent(eventId) {
    eventSelect.value = String(eventId);
    loadEventMenuAndTemplate(eventId);
  }

  function markDirty(dirty) {
    isDirty = dirty;
    dirtyBanner.classList.toggle("hidden", !dirty);
  }

  async function loadEventMenuAndTemplate(eventId) {
    currentEventId = eventId;
    selectedZipFile = null;
    fileInput.value = "";
    selectedNameEl.textContent = "No file selected";
    uploadBtn.disabled = true;
    uploadStatus.textContent = "";
    markDirty(false);

    if (!eventId) {
      sections = [];
      addSectionBtn.disabled = true;
      saveMenuBtn.disabled = true;
      builderContent.innerHTML = `<div class="empty-state">Select an event above to build or edit its menu.</div>`;
      designDisabled.classList.remove("hidden");
      designControls.classList.add("hidden");
      designBadge.textContent = "No template uploaded";
      designBadge.className = "badge badge-muted";
      if (liveLinkBanner) liveLinkBanner.classList.add("hidden");
      return;
    }

    addSectionBtn.disabled = false;
    saveMenuBtn.disabled = false;
    builderContent.innerHTML = `<div class="empty-state">Loading menu...</div>`;
    designDisabled.classList.add("hidden");
    designControls.classList.remove("hidden");

    try {
      const [menuRes, templateRes] = await Promise.all([
        apiFetch(`/api/events/${eventId}/menu`),
        apiFetch(`/api/events/${eventId}/custom-template`).catch(() => null),
      ]);
      sections = Array.isArray(menuRes?.menu?.sections) ? menuRes.menu.sections : [];
      renderMenu();
      renderTemplateMeta(templateRes);
      renderLiveLinkBanner();
    } catch (err) {
      builderContent.innerHTML = `<div class="empty-state">Failed to load menu: ${escapeHtml(err.message)}</div>`;
      showToast(err.message, "error");
    }
  }

  function renderMenu() {
    if (sections.length === 0) {
      builderContent.innerHTML = `
        <div class="empty-state">
          No menu sections yet. Click <strong>+ Add Section</strong> (e.g., Starters, Mains, Desserts) to begin.
        </div>`;
      return;
    }

    builderContent.innerHTML = sections
      .map((sec, sIdx) => {
        const items = Array.isArray(sec.items) ? sec.items : [];
        const itemsHtml = items
          .map(
            (item, iIdx) => `
            <div class="menu-item-row" data-section="${sIdx}" data-item="${iIdx}">
              <input
                type="text"
                data-field="name"
                placeholder="Item name (e.g. Paneer Tikka)"
                value="${escapeHtml(item.name || "")}"
                maxlength="120"
              />
              <input
                type="text"
                data-field="description"
                placeholder="Short description / allergens"
                value="${escapeHtml(item.description || "")}"
                maxlength="500"
              />
              <input
                type="number"
                data-field="price"
                step="0.01"
                min="0"
                placeholder="Price"
                value="${item.price === undefined || item.price === null ? "" : escapeHtml(String(item.price))}"
              />
              <div class="menu-item-actions">
                <button type="button" class="btn btn-ghost btn-xs" data-item-action="up" data-section="${sIdx}" data-item="${iIdx}" title="Move up">&uarr;</button>
                <button type="button" class="btn btn-ghost btn-xs" data-item-action="down" data-section="${sIdx}" data-item="${iIdx}" title="Move down">&darr;</button>
                <button type="button" class="btn btn-danger btn-xs" data-item-action="remove" data-section="${sIdx}" data-item="${iIdx}" title="Delete item">&times;</button>
              </div>
            </div>`
          )
          .join("");

        return `
          <div class="menu-section-card" data-section="${sIdx}">
            <div class="menu-section-header">
              <input
                type="text"
                class="menu-section-title-input"
                data-section-title="${sIdx}"
                placeholder="Section Title (e.g. Starters)"
                value="${escapeHtml(sec.title || "")}"
                maxlength="100"
              />
              <div class="row-gap-sm wrap">
                <button type="button" class="btn btn-secondary btn-xs" data-section-action="add-item" data-section="${sIdx}">+ Add Item</button>
                <button type="button" class="btn btn-ghost btn-xs" data-section-action="up" data-section="${sIdx}" title="Move section up">&uarr;</button>
                <button type="button" class="btn btn-ghost btn-xs" data-section-action="down" data-section="${sIdx}" title="Move section down">&darr;</button>
                <button type="button" class="btn btn-danger btn-xs" data-section-action="remove" data-section="${sIdx}">Remove Section</button>
              </div>
            </div>
            <div>${itemsHtml || `<p class="help-text">No items in this section yet.</p>`}</div>
          </div>`;
      })
      .join("");

    // Bind section title inputs
    builderContent.querySelectorAll("[data-section-title]").forEach((input) => {
      input.addEventListener("input", () => {
        const sIdx = Number(input.dataset.sectionTitle);
        sections[sIdx].title = input.value;
        markDirty(true);
      });
    });

    // Bind item field inputs
    builderContent.querySelectorAll(".menu-item-row input[data-field]").forEach((input) => {
      input.addEventListener("input", () => {
        const row = input.closest(".menu-item-row");
        const sIdx = Number(row.dataset.section);
        const iIdx = Number(row.dataset.item);
        const field = input.dataset.field;
        sections[sIdx].items[iIdx][field] = input.value;
        markDirty(true);
      });
    });

    // Bind section action buttons
    builderContent.querySelectorAll("[data-section-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sIdx = Number(btn.dataset.section);
        const act = btn.dataset.sectionAction;
        if (act === "add-item") {
          sections[sIdx].items.push({ name: "", description: "", price: "" });
        } else if (act === "up" && sIdx > 0) {
          [sections[sIdx - 1], sections[sIdx]] = [sections[sIdx], sections[sIdx - 1]];
        } else if (act === "down" && sIdx < sections.length - 1) {
          [sections[sIdx + 1], sections[sIdx]] = [sections[sIdx], sections[sIdx + 1]];
        } else if (act === "remove") {
          sections.splice(sIdx, 1);
        }
        markDirty(true);
        renderMenu();
      });
    });

    // Bind item action buttons
    builderContent.querySelectorAll("[data-item-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sIdx = Number(btn.dataset.section);
        const iIdx = Number(btn.dataset.item);
        const items = sections[sIdx].items;
        const act = btn.dataset.itemAction;
        if (act === "up" && iIdx > 0) {
          [items[iIdx - 1], items[iIdx]] = [items[iIdx], items[iIdx - 1]];
        } else if (act === "down" && iIdx < items.length - 1) {
          [items[iIdx + 1], items[iIdx]] = [items[iIdx], items[iIdx + 1]];
        } else if (act === "remove") {
          items.splice(iIdx, 1);
        }
        markDirty(true);
        renderMenu();
      });
    });
  }

  async function saveMenu() {
    if (!currentEventId) return;

    // Validate before sending
    for (let i = 0; i < sections.length; i++) {
      if (!String(sections[i].title || "").trim()) {
        showToast(`Section #${i + 1} needs a title.`, "error");
        return;
      }
      for (let j = 0; j < (sections[i].items || []).length; j++) {
        if (!String(sections[i].items[j].name || "").trim()) {
          showToast(`Item #${j + 1} in "${sections[i].title}" needs a name.`, "error");
          return;
        }
      }
    }

    saveMenuBtn.disabled = true;
    saveMenuBtn.textContent = "Saving...";
    try {
      const res = await apiFetch(`/api/events/${currentEventId}/menu`, {
        method: "POST",
        body: JSON.stringify({ sections }),
      });
      sections = res?.menu?.sections || sections;
      markDirty(false);
      renderMenu();
      renderLiveLinkBanner();
      showToast("Menu saved! Live guest link is updated.", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      saveMenuBtn.disabled = false;
      saveMenuBtn.textContent = "Save Menu";
    }
  }

  function handleZipPicked(file) {
    if (!file.name.toLowerCase().endsWith(".zip")) {
      showToast("Please select a .zip file.", "error");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      showToast("ZIP file exceeds the 15 MB limit.", "error");
      return;
    }
    selectedZipFile = file;
    selectedNameEl.textContent = `${file.name} (${formatFileSize(file.size)})`;
    uploadBtn.disabled = false;
    uploadStatus.textContent = "";
  }

  async function uploadZip() {
    if (!currentEventId || !selectedZipFile) return;

    uploadBtn.disabled = true;
    uploadBtn.textContent = "Validating & Uploading...";
    uploadStatus.textContent = "";

    try {
      const formData = new FormData();
      formData.append("file", selectedZipFile);

      const res = await apiFetch(`/api/events/${currentEventId}/upload-zip`, {
        method: "POST",
        body: formData,
      });

      selectedZipFile = null;
      fileInput.value = "";
      selectedNameEl.textContent = "No file selected";
      uploadStatus.textContent = "Uploaded and validated successfully.";
      renderTemplateMeta(res);
      renderLiveLinkBanner();
      showToast("Custom template uploaded and live on QR link!", "success");
    } catch (err) {
      uploadStatus.textContent = err.message;
      showToast(err.message, "error");
    } finally {
      uploadBtn.disabled = !selectedZipFile;
      uploadBtn.textContent = "Upload & Validate ZIP";
    }
  }

  async function deleteZip() {
    if (!currentEventId) return;
    const ok = window.confirm(
      "Permanently delete this custom .zip template?\n\nIt will be completely removed from Cloudflare R2 storage and D1 database, and your live QR page will switch back to the built-in Menu Builder menu."
    );
    if (!ok) return;

    deleteZipBtn.disabled = true;
    deleteZipBtn.textContent = "Deleting...";
    uploadStatus.textContent = "";

    try {
      await apiFetch(`/api/events/${currentEventId}/custom-template`, {
        method: "DELETE",
      });
      renderTemplateMeta(null);
      uploadStatus.textContent = "Custom ZIP completely deleted from R2 & D1.";
      if (window.EventsModule) await window.EventsModule.loadEvents();
      renderLiveLinkBanner();
      showToast("Custom ZIP deleted from R2 and D1!", "success");
    } catch (err) {
      uploadStatus.textContent = err.message;
      showToast(err.message, "error");
    } finally {
      deleteZipBtn.disabled = false;
      deleteZipBtn.textContent = "Delete ZIP";
    }
  }

  function renderTemplateMeta(data) {
    if (!data || !data.template) {
      metaWrap.classList.add("hidden");
      previewIframe.srcdoc = "";
      designBadge.textContent = "No template uploaded";
      designBadge.className = "badge badge-muted";
      if (reviewBadgeEl) reviewBadgeEl.classList.add("hidden");
      if (reviewNoteEl) reviewNoteEl.textContent = "";
      if (liveLinkBanner) liveLinkBanner.classList.add("hidden");
      return;
    }

    designBadge.textContent = "Custom ZIP Uploaded";
    designBadge.className = "badge badge-active";
    metaWrap.classList.remove("hidden");
    r2PathEl.textContent = data.template.r2_path || "—";
    uploadedAtEl.textContent = `Uploaded ${formatDateTime(data.template.uploaded_at)}`;

    if (reviewBadgeEl && reviewNoteEl) {
      const rl = data.review_link;
      if (rl && rl.has_custom_hook) {
        reviewBadgeEl.textContent = "✓ Custom Review Connected";
        reviewBadgeEl.className = "badge badge-active";
        reviewBadgeEl.classList.remove("hidden");
        reviewNoteEl.textContent = rl.message || "Connected to Grownotix D1, R2 JSON & email.";
      } else if (rl) {
        reviewBadgeEl.textContent = "Side Review Button Linked";
        reviewBadgeEl.className = "badge badge-info";
        reviewBadgeEl.classList.remove("hidden");
        reviewNoteEl.textContent = rl.message || "Right-side Review button opens the private review panel.";
      } else {
        reviewBadgeEl.classList.add("hidden");
        reviewNoteEl.textContent = "";
      }
    }

    const files = Array.isArray(data.files) ? data.files : [];
    filesListEl.innerHTML = files.length
      ? files
          .map(
            (f) => `
          <li>
            <span class="file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
            <span class="file-size">${escapeHtml(formatFileSize(f.size))}</span>
          </li>`
          )
          .join("")
      : `<li><span class="help-text">No file listing available.</span></li>`;

    if (data.has_html && data.preview_html) {
      previewEmpty.classList.add("hidden");
      previewIframe.classList.remove("hidden");
      previewIframe.srcdoc = data.preview_html;
    } else {
      previewEmpty.classList.remove("hidden");
      previewIframe.classList.add("hidden");
      previewIframe.srcdoc = "";
    }
  }

  function renderLiveLinkBanner() {
    if (!liveLinkBanner || !currentEventId) {
      if (liveLinkBanner) liveLinkBanner.classList.add("hidden");
      return;
    }

    const currentEvent = (window.AdminApp.events || []).find(
      (e) => Number(e.id) === Number(currentEventId)
    );
    const assignedQrs = (window.AdminApp.qrCodes || []).filter(
      (q) => Number(q.active_event_id) === Number(currentEventId)
    );

    liveLinkBanner.classList.remove("hidden");

    if (assignedQrs.length === 0) {
      liveLinkBanner.innerHTML = `
        <div>
          <strong>No live guest link yet for this event.</strong>
          <div class="help-text">Generate this event's own unique QR link so guests can view the menu/ZIP design and submit reviews.</div>
        </div>
        <div class="row-gap-sm wrap">
          <button type="button" id="menu-gen-qr-btn" class="btn btn-primary btn-sm">+ Generate Event QR Link</button>
        </div>
      `;
      const genBtn = document.getElementById("menu-gen-qr-btn");
      if (genBtn) {
        genBtn.addEventListener("click", async () => {
          genBtn.disabled = true;
          genBtn.textContent = "Generating...";
          try {
            await apiFetch("/api/qr/assign", {
              method: "POST",
              body: JSON.stringify({ active_event_id: currentEventId }),
            });
            if (window.QrModule) await window.QrModule.refresh();
            if (window.EventsModule) await window.EventsModule.loadEvents();
            renderLiveLinkBanner();
            showToast("Unique guest link & QR created!", "success");
          } catch (err) {
            showToast(err.message, "error");
            genBtn.disabled = false;
            genBtn.textContent = "+ Generate Unique Link & QR";
          }
        });
      }
      return;
    }

    const primaryQr = assignedQrs[0];
    const liveUrl = `${getQrBaseUrl()}/qr/${encodeURIComponent(primaryQr.qr_id)}`;
    const extraCount = assignedQrs.length > 1 ? ` (+${assignedQrs.length - 1} more QR)` : "";

    liveLinkBanner.innerHTML = `
      <div class="live-link-info">
        <div class="live-link-label">Live Guest Website &amp; Reviews${escapeHtml(extraCount)}</div>
        <a class="live-link-url" href="${escapeHtml(liveUrl)}" target="_blank" rel="noopener">${escapeHtml(liveUrl)}</a>
      </div>
      <div class="row-gap-sm wrap">
        <a class="btn btn-primary btn-sm btn-link" href="${escapeHtml(liveUrl)}" target="_blank" rel="noopener">Open Live Website ↗</a>
        <button type="button" id="menu-copy-live-btn" class="btn btn-secondary btn-sm">Copy Link</button>
        <button type="button" id="menu-goto-qr-btn" class="btn btn-secondary btn-sm">Show QR Code</button>
      </div>
    `;

    const copyBtn = document.getElementById("menu-copy-live-btn");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(liveUrl);
          showToast("Live guest link copied!", "success");
        } catch {
          window.prompt("Copy this live guest link:", liveUrl);
        }
      });
    }
    const gotoQrBtn = document.getElementById("menu-goto-qr-btn");
    if (gotoQrBtn) {
      gotoQrBtn.addEventListener("click", () => window.AdminApp.switchTab("qr"));
    }
  }

  return { selectEvent, renderLiveLinkBanner };
})();
