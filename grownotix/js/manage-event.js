/**
 * Manage Event — Single-page workspace controller.
 * Combines OG preview image upload, Menu Builder, Custom Design (.zip),
 * linked QR code + customizer (reuses window.SimpleQR), R2 Guest Reviews,
 * Activate/Deactivate, Edit Event Details, and Delete Event in one page.
 */

(function () {
  const params = new URLSearchParams(window.location.search);
  const EVENT_ID = Number(params.get("event_id"));

  const loadingEl = document.getElementById("me-loading-state");
  const errorEl = document.getElementById("me-error-state");
  const workspaceEl = document.getElementById("me-workspace");

  // Header
  const titleEl = document.getElementById("me-event-title");
  const statusBadgeEl = document.getElementById("me-status-badge");
  const metaEl = document.getElementById("me-event-meta");
  const toggleStatusBtn = document.getElementById("me-toggle-status-btn");
  const editEventBtn = document.getElementById("me-edit-event-btn");
  const openLiveBtn = document.getElementById("me-open-live-btn");

  // Stats
  const statIdEl = document.getElementById("me-stat-id");
  const statQrEl = document.getElementById("me-stat-qr");
  const statReviewsEl = document.getElementById("me-stat-reviews");
  const statAvgEl = document.getElementById("me-stat-avg");

  // OG Preview Image
  const ogBadgeEl = document.getElementById("me-og-badge");
  const ogDropzone = document.getElementById("me-og-dropzone");
  const ogFileInput = document.getElementById("me-og-file-input");
  const ogImgEl = document.getElementById("me-og-img");
  const ogPlaceholderEl = document.getElementById("me-og-placeholder");
  const ogPickBtn = document.getElementById("me-og-pick-btn");
  const ogRemoveBtn = document.getElementById("me-og-remove-btn");
  const ogStatusEl = document.getElementById("me-og-status");

  // Menu / Custom Design mutually exclusive mode switcher
  const modeMenuBtn = document.getElementById("me-mode-menu-btn");
  const modeZipBtn = document.getElementById("me-mode-zip-btn");
  const secMenuEl = document.getElementById("sec-menu");
  const secZipEl = document.getElementById("sec-zip");
  let activeContentMode = "menu";
  let userPickedMode = false;

  function setContentMode(mode, isUserClick = false) {
    if (isUserClick) userPickedMode = true;
    activeContentMode = mode === "zip" ? "zip" : "menu";
    const isMenu = activeContentMode === "menu";
    if (modeMenuBtn) {
      modeMenuBtn.classList.toggle("active", isMenu);
      modeMenuBtn.setAttribute("aria-selected", String(isMenu));
    }
    if (modeZipBtn) {
      modeZipBtn.classList.toggle("active", !isMenu);
      modeZipBtn.setAttribute("aria-selected", String(!isMenu));
    }
    if (secMenuEl) secMenuEl.classList.toggle("hidden", !isMenu);
    if (secZipEl) secZipEl.classList.toggle("hidden", isMenu);
  }

  if (modeMenuBtn) modeMenuBtn.addEventListener("click", () => setContentMode("menu", true));
  if (modeZipBtn) modeZipBtn.addEventListener("click", () => setContentMode("zip", true));

  // Menu Builder
  const addSectionBtn = document.getElementById("me-add-section-btn");
  const saveMenuBtn = document.getElementById("me-save-menu-btn");
  const menuDirtyBanner = document.getElementById("me-menu-dirty-banner");
  const menuContentEl = document.getElementById("me-menu-builder-content");

  // Custom ZIP
  const zipBadgeEl = document.getElementById("me-zip-badge");
  const zipDropzone = document.getElementById("me-zip-dropzone");
  const zipFileInput = document.getElementById("me-zip-file-input");
  const zipSelectedNameEl = document.getElementById("me-zip-selected-name");
  const zipUploadBtn = document.getElementById("me-zip-upload-btn");
  const zipUploadStatusEl = document.getElementById("me-zip-upload-status");
  const zipMetaWrap = document.getElementById("me-custom-template-meta");
  const tplR2PathEl = document.getElementById("me-template-r2-path");
  const tplUploadedAtEl = document.getElementById("me-template-uploaded-at");
  const tplReviewBadgeEl = document.getElementById("me-template-review-badge");
  const tplReviewNoteEl = document.getElementById("me-template-review-note");
  const tplDeleteBtn = document.getElementById("me-zip-delete-btn");
  const tplFilesListEl = document.getElementById("me-template-files-list");
  const copySnippetBtn = document.getElementById("me-copy-review-snippet-btn");
  const snippetEl = document.getElementById("me-designer-review-snippet");

  // QR Code
  const qrIdPillEl = document.getElementById("me-qr-id-pill");
  const qrCanvasEl = document.getElementById("me-qr-canvas");
  const qrLogoBtn = document.getElementById("me-qr-logo-btn");
  const qrNoLogoNote = document.getElementById("me-qr-no-logo-note");
  const qrUrlInput = document.getElementById("me-qr-url-input");
  const qrCopyBtn = document.getElementById("me-qr-copy-btn");
  const qrOpenLink = document.getElementById("me-qr-open-link");
  const qrDownloadBtn = document.getElementById("me-qr-download-btn");
  const qrPrintBtn = document.getElementById("me-qr-print-btn");

  const qrStyleSummaryEl = document.getElementById("me-qr-style-summary");
  const qrResetBtn = document.getElementById("me-qr-reset-btn");
  const bodyPicker = document.getElementById("me-body-picker");
  const eyeFramePicker = document.getElementById("me-eye-frame-picker");
  const eyeBallPicker = document.getElementById("me-eye-ball-picker");
  const colorPicker = document.getElementById("me-color-picker");
  const bodySwatchEl = document.getElementById("me-body-swatch");
  const eyeFrameSwatchEl = document.getElementById("me-eye-frame-swatch");
  const eyeBallSwatchEl = document.getElementById("me-eye-ball-swatch");
  const colorSwatchEl = document.getElementById("me-color-swatch");
  const bodyCurrentEl = document.getElementById("me-body-current");
  const eyeFrameCurrentEl = document.getElementById("me-eye-frame-current");
  const eyeBallCurrentEl = document.getElementById("me-eye-ball-current");
  const colorCurrentEl = document.getElementById("me-color-current");
  const qrFrameToggle = document.getElementById("me-qr-frame-toggle");
  const qrNumberInput = document.getElementById("me-qr-number-input");
  const qrNumberAutoBtn = document.getElementById("me-qr-number-auto-btn");
  const qrNumberClearBtn = document.getElementById("me-qr-number-clear-btn");
  const qrUnsavedNoteEl = document.getElementById("me-qr-unsaved-note");
  const qrDiscardBtn = document.getElementById("me-qr-discard-btn");
  const qrSaveBtn = document.getElementById("me-qr-save-btn");

  // Reviews
  const revRatingFilter = document.getElementById("me-rev-rating-filter");
  const revSearchInput = document.getElementById("me-rev-search");
  const revRefreshBtn = document.getElementById("me-rev-refresh-btn");
  const revAvgScoreEl = document.getElementById("me-rev-avg-score");
  const revAvgStarsEl = document.getElementById("me-rev-avg-stars");
  const revTotalCountEl = document.getElementById("me-rev-total-count");
  const revBarsEl = document.getElementById("me-rev-bars");
  const revListEl = document.getElementById("me-rev-list");

  // Danger Zone
  const dangerToggleBtn = document.getElementById("me-danger-toggle-btn");
  const deleteEventBtn = document.getElementById("me-delete-event-btn");

  // Edit Modal
  const editModal = document.getElementById("me-edit-modal");
  const editCloseBtn = document.getElementById("me-edit-modal-close");
  const editCancelBtn = document.getElementById("me-edit-cancel-btn");
  const editForm = document.getElementById("me-edit-form");
  const editCateringSelect = document.getElementById("me-edit-catering");
  const editNameInput = document.getElementById("me-edit-name");
  const editDateInput = document.getElementById("me-edit-date");
  const editNotesInput = document.getElementById("me-edit-notes");
  const editActiveInput = document.getElementById("me-edit-active");
  const editSaveBtn = document.getElementById("me-edit-save-btn");

  // State
  let eventData = null;
  let caterings = [];
  let sections = [];
  let menuDirty = false;
  let selectedZipFile = null;
  let qrObj = null;
  let draftDesign = null;
  let draftQrNumber = "";
  let qrDirty = false;
  let reviews = [];
  let logoCache = new Map();

  function buildQrUrl(qrId) {
    return `${getQrBaseUrl()}/qr/${encodeURIComponent(qrId)}`;
  }

  function showFatalError(message) {
    loadingEl.classList.add("hidden");
    workspaceEl.classList.add("hidden");
    errorEl.classList.remove("hidden");
    errorEl.innerHTML = `${escapeHtml(message)}<div class="mt-md"><a href="admin.html#events" class="btn btn-primary btn-sm">&larr; Back to Events</a></div>`;
  }

  /* ---------------- Bootstrap ---------------- */
  async function init() {
    if (!getAuthToken()) {
      window.location.replace("login.html");
      return;
    }
    if (!EVENT_ID || !Number.isInteger(EVENT_ID) || EVENT_ID <= 0) {
      showFatalError("Missing or invalid event_id in the URL.");
      return;
    }

    loadingEl.innerHTML = renderLoaderHtml("Loading event data from D1 & R2...");
    try {
      // Run core requests in parallel (no 3-step sequential waterfall).
      // Custom ZIP preview unpacks in the background so heavy archives never block page open.
      const [evRes, catRes] = await Promise.all([
        apiFetch(`/api/events/${EVENT_ID}`),
        apiFetch("/api/caterings"),
        loadMenu(),
        loadReviews(),
        loadOrCreateQr({ deferRender: true }),
      ]);
      eventData = evRes.event;
      caterings = Array.isArray(catRes.caterings) ? catRes.caterings : [];
      populateCateringSelect();
      if (qrObj) eventData.event_qr_id = qrObj.qr_id;

      renderHeaderAndOg();
      loadingEl.classList.add("hidden");
      workspaceEl.classList.remove("hidden");
      renderQrSection();

      // Load heavy custom ZIP preview asynchronously without blocking the UI
      loadCustomTemplate();
    } catch (err) {
      showFatalError(err.message || "Could not load this event.");
    }
  }

  function populateCateringSelect() {
    editCateringSelect.innerHTML =
      `<option value="">— No catering linked —</option>` +
      caterings
        .map((c) => `<option value="${c.id}">${escapeHtml(c.catering_name)}</option>`)
        .join("");
  }

  /* ---------------- Header & OG Preview ---------------- */
  function renderHeaderAndOg() {
    if (!eventData) return;
    const isActive = Number(eventData.is_active) === 1;
    document.title = `${eventData.name} — Manage Event | Grownotix`;
    titleEl.textContent = eventData.name;
    statusBadgeEl.textContent = isActive ? "Active" : "Inactive";
    statusBadgeEl.className = `badge ${isActive ? "badge-active badge-dot" : "badge-inactive badge-dot"}`;

    const metaParts = [];
    if (eventData.catering_name) metaParts.push(eventData.catering_name);
    if (eventData.event_date) metaParts.push(formatDate(eventData.event_date));
    if (eventData.notes) metaParts.push(eventData.notes);
    metaEl.textContent = metaParts.join(" · ") || `Event #${eventData.id}`;

    toggleStatusBtn.disabled = false;
    editEventBtn.disabled = false;
    toggleStatusBtn.textContent = isActive ? "Deactivate" : "Activate";
    dangerToggleBtn.textContent = isActive ? "Deactivate Event" : "Activate Event";

    statIdEl.textContent = String(eventData.id);
    const qrId = qrObj?.qr_id || eventData.event_qr_id || "";
    statQrEl.textContent = qrId || "—";

    if (qrId) {
      const liveUrl = buildQrUrl(qrId);
      openLiveBtn.href = liveUrl;
      openLiveBtn.classList.remove("disabled-link");
    } else {
      openLiveBtn.href = "#";
      openLiveBtn.classList.add("disabled-link");
    }

    // OG Preview image
    const apiBase = getApiBaseUrl();
    const hasOg = Boolean(eventData.preview_image_r2_path && eventData.preview_image_url);
    const ogFullUrl = hasOg ? `${apiBase}${eventData.preview_image_url}` : "";

    ogBadgeEl.textContent = hasOg ? "Image Uploaded" : "No image uploaded";
    ogBadgeEl.className = `badge ${hasOg ? "badge-active" : "badge-muted"}`;
    ogImgEl.classList.toggle("hidden", !hasOg);
    ogPlaceholderEl.classList.toggle("hidden", hasOg);
    ogRemoveBtn.classList.toggle("hidden", !hasOg);
    ogPickBtn.textContent = hasOg ? "Replace" : "Upload";
    if (hasOg) {
      ogImgEl.src = ogFullUrl;
    } else {
      ogImgEl.removeAttribute("src");
    }
  }

  /* ---------------- Activate / Deactivate ---------------- */
  async function handleToggleStatus() {
    if (!eventData) return;
    const nextActive = Number(eventData.is_active) === 1 ? 0 : 1;
    toggleStatusBtn.disabled = true;
    dangerToggleBtn.disabled = true;
    try {
      const res = await apiFetch(`/api/events/${EVENT_ID}`, {
        method: "PUT",
        body: JSON.stringify({ is_active: nextActive }),
      });
      eventData = { ...eventData, ...res.event };
      renderHeaderAndOg();
      showToast(`Event marked ${nextActive ? "active" : "inactive"}.`, "success");
    } catch (err) {
      showToast(err.message || "Failed to update event status.", "error");
    } finally {
      toggleStatusBtn.disabled = false;
      dangerToggleBtn.disabled = false;
    }
  }
  toggleStatusBtn.addEventListener("click", handleToggleStatus);
  dangerToggleBtn.addEventListener("click", handleToggleStatus);

  /* ---------------- Edit Details Modal ---------------- */
  function openEditModal() {
    if (!eventData) return;
    editCateringSelect.value = eventData.catering_id ? String(eventData.catering_id) : "";
    editNameInput.value = eventData.name || "";
    editDateInput.value = eventData.event_date || "";
    editNotesInput.value = eventData.notes || "";
    editActiveInput.checked = Number(eventData.is_active) === 1;
    editModal.classList.remove("hidden");
    editNameInput.focus();
  }
  function closeEditModal() {
    editModal.classList.add("hidden");
  }
  editEventBtn.addEventListener("click", openEditModal);
  editCloseBtn.addEventListener("click", closeEditModal);
  editCancelBtn.addEventListener("click", closeEditModal);
  editModal.addEventListener("click", (e) => {
    if (e.target === editModal) closeEditModal();
  });
  editForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      catering_id: editCateringSelect.value ? Number(editCateringSelect.value) : null,
      name: editNameInput.value.trim(),
      event_date: editDateInput.value,
      notes: editNotesInput.value.trim(),
      is_active: editActiveInput.checked,
    };
    if (!payload.name || !payload.event_date) {
      showToast("Event name and date are required.", "error");
      return;
    }
    editSaveBtn.disabled = true;
    editSaveBtn.textContent = "Saving...";
    try {
      const res = await apiFetch(`/api/events/${EVENT_ID}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      eventData = { ...eventData, ...res.event };
      renderHeaderAndOg();
      await loadOrCreateQr();
      closeEditModal();
      showToast("Event details updated.", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      editSaveBtn.disabled = false;
      editSaveBtn.textContent = "Save Changes";
    }
  });

  /* ---------------- Delete Event ---------------- */
  deleteEventBtn.addEventListener("click", async () => {
    if (!eventData) return;
    const ok = window.confirm(
      `Delete "${eventData.name}"?\n\nIts menu, custom ZIP, and OG preview image will be removed. Guest reviews remain archived permanently in R2 and the QR code becomes unassigned.`
    );
    if (!ok) return;
    deleteEventBtn.disabled = true;
    deleteEventBtn.textContent = "Deleting...";
    try {
      await apiFetch(`/api/events/${EVENT_ID}`, { method: "DELETE" });
      showToast("Event deleted.", "success");
      window.location.href = "admin.html#events";
    } catch (err) {
      deleteEventBtn.disabled = false;
      deleteEventBtn.textContent = "Delete Event";
      showToast(err.message, "error");
    }
  });

  /* ---------------- OG Preview Image Upload / Remove ---------------- */
  ogPickBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    ogFileInput.click();
  });
  ogDropzone.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    ogFileInput.click();
  });
  ogDropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      ogFileInput.click();
    }
  });
  ogDropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    ogDropzone.classList.add("dragover");
  });
  ogDropzone.addEventListener("dragleave", () => ogDropzone.classList.remove("dragover"));
  ogDropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    ogDropzone.classList.remove("dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file) uploadOgImage(file);
  });
  ogFileInput.addEventListener("change", () => {
    const file = ogFileInput.files?.[0];
    if (file) uploadOgImage(file);
  });

  /**
   * Auto-converts any uploaded image (any pixel size/aspect ratio) into the
   * exact recommended OG share size (1200 × 630 px) WITHOUT cropping any part
   * of the image. Uses a soft blurred cover background behind the full centered
   * image so portrait, square, and wide images all look polished on WhatsApp.
   */
  async function fitImageToOgSize(file) {
    const TARGET_W = 1200;
    const TARGET_H = 630;
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Could not decode the selected image."));
        el.src = objectUrl;
      });
      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      if (!srcW || !srcH) throw new Error("Invalid image dimensions.");

      const canvas = document.createElement("canvas");
      canvas.width = TARGET_W;
      canvas.height = TARGET_H;
      const ctx = canvas.getContext("2d");

      // Check if image matches 1200x630 aspect closely (<1% difference)
      const srcAspect = srcW / srcH;
      const targetAspect = TARGET_W / TARGET_H;
      const isSameRatio = Math.abs(srcAspect - targetAspect) / targetAspect < 0.015;

      // Soft blurred ambient backdrop (fills frame gracefully when aspect ratios differ)
      if (!isSameRatio) {
        const coverScale = Math.max(TARGET_W / srcW, TARGET_H / srcH) * 1.08;
        const bgW = srcW * coverScale;
        const bgH = srcH * coverScale;
        ctx.save();
        ctx.fillStyle = "#0D1D31";
        ctx.fillRect(0, 0, TARGET_W, TARGET_H);
        ctx.filter = "blur(26px) brightness(0.72)";
        ctx.drawImage(img, (TARGET_W - bgW) / 2, (TARGET_H - bgH) / 2, bgW, bgH);
        ctx.restore();
      } else {
        ctx.fillStyle = "#0D1D31";
        ctx.fillRect(0, 0, TARGET_W, TARGET_H);
      }

      // Draw FULL uncropped image centered (contain fit)
      const fitScale = Math.min(TARGET_W / srcW, TARGET_H / srcH);
      const drawW = Math.round(srcW * fitScale);
      const drawH = Math.round(srcH * fitScale);
      const dx = Math.round((TARGET_W - drawW) / 2);
      const dy = Math.round((TARGET_H - drawH) / 2);

      ctx.save();
      if (!isSameRatio) {
        ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
        ctx.shadowBlur = 24;
        ctx.shadowOffsetY = 6;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, dx, dy, drawW, drawH);
      ctx.restore();

      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Could not encode resized OG image."))),
          "image/jpeg",
          0.9
        );
      });
      const baseName = (file.name || "event-preview").replace(/\.[^.]+$/, "");
      return {
        file: new File([blob], `${baseName}-1200x630.jpg`, { type: "image/jpeg" }),
        origW: srcW,
        origH: srcH,
        resized: srcW !== TARGET_W || srcH !== TARGET_H,
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  async function uploadOgImage(file) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      showToast("Please upload a PNG, JPG, or WebP image.", "error");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      showToast("Source image is too large (max 15 MB).", "error");
      return;
    }
    ogStatusEl.innerHTML = renderLoaderHtml("Converting to 1200 × 630 px & uploading to R2...", true);
    ogPickBtn.disabled = true;
    try {
      const fitted = await fitImageToOgSize(file);
      const formData = new FormData();
      formData.append("file", fitted.file);
      const res = await apiFetch(`/api/events/${EVENT_ID}/preview-image`, {
        method: "POST",
        body: formData,
      });
      eventData.preview_image_r2_path = res.preview_image_r2_path;
      eventData.preview_image_updated_at = res.preview_image_updated_at;
      eventData.preview_image_url = res.preview_image_url;
      renderHeaderAndOg();
      ogStatusEl.textContent = fitted.resized
        ? `Auto-fitted from ${fitted.origW} × ${fitted.origH} px → ${res.width} × ${res.height} px (full image preserved, active in OG share tags).`
        : `Uploaded (${res.width} × ${res.height} px) — active in OG share tags.`;
      showToast("Preview image fitted to 1200 × 630 px & uploaded!", "success");
    } catch (err) {
      ogStatusEl.textContent = "";
      showToast(err.message || "Could not upload preview image.", "error");
    } finally {
      ogPickBtn.disabled = false;
      ogFileInput.value = "";
    }
  }

  ogRemoveBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (!window.confirm("Remove this event preview image?")) return;
    ogRemoveBtn.disabled = true;
    try {
      await apiFetch(`/api/events/${EVENT_ID}/preview-image`, { method: "DELETE" });
      eventData.preview_image_r2_path = null;
      eventData.preview_image_updated_at = null;
      eventData.preview_image_url = "";
      ogStatusEl.textContent = "";
      renderHeaderAndOg();
      showToast("Preview image removed.", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      ogRemoveBtn.disabled = false;
    }
  });

  /* ---------------- Menu Builder ---------------- */
  function markMenuDirty(dirty) {
    menuDirty = dirty;
    menuDirtyBanner.classList.toggle("hidden", !dirty);
  }

  async function resizeDishImage(file) {
    const MAX = 800;
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Could not decode image."));
        el.src = objUrl;
      });
      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      const scale = Math.min(1, MAX / Math.max(srcW, srcH));
      const w = Math.max(1, Math.round(srcW * scale));
      const h = Math.max(1, Math.round(srcH * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, w, h);
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Could not encode dish image."))),
          "image/jpeg",
          0.86
        );
      });
      const base = (file.name || "dish").replace(/\.[^.]+$/, "");
      return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  }

  async function uploadMenuItemImage(sIdx, iIdx, file, btnEl) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      showToast("Please upload a PNG, JPG, or WebP image.", "error");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast("Image is too large (max 10 MB).", "error");
      return;
    }
    const prevText = btnEl ? btnEl.textContent : "";
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.innerHTML = `<span class="gx-spinner gx-spinner-sm" aria-hidden="true"></span>`;
    }
    try {
      const optimized = await resizeDishImage(file);
      const fd = new FormData();
      fd.append("file", optimized);
      const res = await apiFetch(`/api/events/${EVENT_ID}/menu-item-image`, {
        method: "POST",
        body: fd,
      });
      const item = sections[sIdx]?.items?.[iIdx];
      if (!item) return;
      item.image_url = res.image_url;
      item.image_r2_path = res.image_r2_path;
      markMenuDirty(true);
      renderMenu();
      showToast("Dish image uploaded to R2 — click Save Menu to keep.", "success");
    } catch (err) {
      showToast(err.message || "Could not upload item image.", "error");
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = prevText || "Upload";
      }
    }
  }

  function resolveMenuImgSrc(url) {
    if (!url) return "";
    if (/^https?:\/\//i.test(url)) return url;
    return `${getApiBaseUrl()}${url.startsWith("/") ? url : `/${url}`}`;
  }

  async function loadMenu() {
    menuContentEl.innerHTML = renderLoaderHtml("Loading menu...");
    try {
      const res = await apiFetch(`/api/events/${EVENT_ID}/menu`);
      sections = Array.isArray(res?.menu?.sections)
        ? res.menu.sections.map((sec) => ({
            title: sec.title || "",
            items: Array.isArray(sec.items)
              ? sec.items.map((it) => ({
                  name: it.name || "",
                  description: it.description || "",
                  image_url: it.image_url || "",
                  image_r2_path: it.image_r2_path || "",
                }))
              : [],
          }))
        : [];
      markMenuDirty(false);
      renderMenu();
    } catch (err) {
      menuContentEl.innerHTML = `<div class="empty-state">Failed to load menu: ${escapeHtml(err.message)}</div>`;
    }
  }

  function renderMenu() {
    if (sections.length === 0) {
      menuContentEl.innerHTML = `<div class="empty-state">No menu sections yet. Click <strong>+ Add Section</strong> to begin.</div>`;
      return;
    }
    menuContentEl.innerHTML = sections
      .map((sec, sIdx) => {
        const itemsHtml = (sec.items || [])
          .map((item, iIdx) => {
            const hasImg = Boolean(item.image_url);
            const thumbSrc = hasImg ? resolveMenuImgSrc(item.image_url) : "";
            return `
            <div class="menu-item-row me-menu-item-row" data-section="${sIdx}" data-item="${iIdx}">
              <div class="me-item-img-cell">
                <input type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" data-item-file="${sIdx}-${iIdx}" />
                ${hasImg
                  ? `<div class="me-item-thumb-wrap">
                       <img src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(item.name || "Dish")}" class="me-item-thumb" />
                       <button type="button" class="me-item-img-clear" data-item-img-action="clear" data-section="${sIdx}" data-item="${iIdx}" title="Remove photo">&times;</button>
                     </div>`
                  : ""}
                <button type="button" class="btn btn-secondary btn-xs me-item-upload-btn" data-item-img-action="pick" data-section="${sIdx}" data-item="${iIdx}" title="Upload item image">
                  ${hasImg ? "Change" : "Upload"}
                </button>
              </div>
              <input type="text" data-field="name" placeholder="Item name (e.g. Paneer Tikka)" value="${escapeHtml(item.name || "")}" maxlength="120" />
              <input type="text" data-field="description" placeholder="Short description / allergens" value="${escapeHtml(item.description || "")}" maxlength="500" />
              <div class="menu-item-actions">
                <button type="button" class="btn btn-ghost btn-xs" data-item-action="up" data-section="${sIdx}" data-item="${iIdx}" title="Move up">&uarr;</button>
                <button type="button" class="btn btn-ghost btn-xs" data-item-action="down" data-section="${sIdx}" data-item="${iIdx}" title="Move down">&darr;</button>
                <button type="button" class="btn btn-danger btn-xs" data-item-action="remove" data-section="${sIdx}" data-item="${iIdx}" title="Delete item">&times;</button>
              </div>
            </div>`;
          })
          .join("");
        return `
          <div class="menu-section-card" data-section="${sIdx}">
            <div class="menu-section-header">
              <input type="text" class="menu-section-title-input" data-section-title="${sIdx}" placeholder="Section Title (e.g. Starters)" value="${escapeHtml(sec.title || "")}" maxlength="100" />
              <div class="row-gap-sm wrap">
                <button type="button" class="btn btn-secondary btn-xs" data-section-action="add-item" data-section="${sIdx}">+ Add Item</button>
                <button type="button" class="btn btn-ghost btn-xs" data-section-action="up" data-section="${sIdx}">&uarr;</button>
                <button type="button" class="btn btn-ghost btn-xs" data-section-action="down" data-section="${sIdx}">&darr;</button>
                <button type="button" class="btn btn-danger btn-xs" data-section-action="remove" data-section="${sIdx}">Remove</button>
              </div>
            </div>
            <div>${itemsHtml || `<p class="help-text">No items in this section yet.</p>`}</div>
          </div>`;
      })
      .join("");

    menuContentEl.querySelectorAll("[data-section-title]").forEach((input) => {
      input.addEventListener("input", () => {
        sections[Number(input.dataset.sectionTitle)].title = input.value;
        markMenuDirty(true);
      });
    });
    menuContentEl.querySelectorAll(".menu-item-row input[data-field]").forEach((input) => {
      input.addEventListener("input", () => {
        const row = input.closest(".menu-item-row");
        sections[Number(row.dataset.section)].items[Number(row.dataset.item)][input.dataset.field] = input.value;
        markMenuDirty(true);
      });
    });
    menuContentEl.querySelectorAll("[data-item-img-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sIdx = Number(btn.dataset.section);
        const iIdx = Number(btn.dataset.item);
        const act = btn.dataset.itemImgAction;
        if (act === "pick") {
          const fi = menuContentEl.querySelector(`input[data-item-file="${sIdx}-${iIdx}"]`);
          if (fi) fi.click();
        } else if (act === "clear") {
          sections[sIdx].items[iIdx].image_url = "";
          sections[sIdx].items[iIdx].image_r2_path = "";
          markMenuDirty(true);
          renderMenu();
        }
      });
    });
    menuContentEl.querySelectorAll("input[data-item-file]").forEach((fi) => {
      fi.addEventListener("change", () => {
        const file = fi.files?.[0];
        if (!file) return;
        const [sStr, iStr] = fi.dataset.itemFile.split("-");
        const sIdx = Number(sStr);
        const iIdx = Number(iStr);
        const pickBtn = menuContentEl.querySelector(`button[data-item-img-action="pick"][data-section="${sIdx}"][data-item="${iIdx}"]`);
        uploadMenuItemImage(sIdx, iIdx, file, pickBtn);
      });
    });
    menuContentEl.querySelectorAll("[data-section-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sIdx = Number(btn.dataset.section);
        const act = btn.dataset.sectionAction;
        if (act === "add-item") sections[sIdx].items.push({ name: "", description: "", image_url: "", image_r2_path: "" });
        else if (act === "up" && sIdx > 0) [sections[sIdx - 1], sections[sIdx]] = [sections[sIdx], sections[sIdx - 1]];
        else if (act === "down" && sIdx < sections.length - 1) [sections[sIdx + 1], sections[sIdx]] = [sections[sIdx], sections[sIdx + 1]];
        else if (act === "remove") sections.splice(sIdx, 1);
        markMenuDirty(true);
        renderMenu();
      });
    });
    menuContentEl.querySelectorAll("[data-item-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sIdx = Number(btn.dataset.section);
        const iIdx = Number(btn.dataset.item);
        const arr = sections[sIdx].items;
        const act = btn.dataset.itemAction;
        if (act === "up" && iIdx > 0) [arr[iIdx - 1], arr[iIdx]] = [arr[iIdx], arr[iIdx - 1]];
        else if (act === "down" && iIdx < arr.length - 1) [arr[iIdx + 1], arr[iIdx]] = [arr[iIdx], arr[iIdx + 1]];
        else if (act === "remove") arr.splice(iIdx, 1);
        markMenuDirty(true);
        renderMenu();
      });
    });
  }

  addSectionBtn.addEventListener("click", () => {
    sections.push({ title: "", items: [{ name: "", description: "", image_url: "", image_r2_path: "" }] });
    markMenuDirty(true);
    renderMenu();
  });

  saveMenuBtn.addEventListener("click", async () => {
    const cleaned = sections
      .map((sec) => ({
        title: String(sec.title || "").trim(),
        items: (sec.items || [])
          .map((it) => ({
            name: String(it.name || "").trim(),
            description: String(it.description || "").trim(),
            ...(it.image_url ? { image_url: it.image_url } : {}),
            ...(it.image_r2_path ? { image_r2_path: it.image_r2_path } : {}),
          }))
          .filter((it) => it.name),
      }))
      .filter((sec) => sec.title || sec.items.length > 0);

    saveMenuBtn.disabled = true;
    saveMenuBtn.textContent = "Saving...";
    try {
      await apiFetch(`/api/events/${EVENT_ID}/menu`, {
        method: "POST",
        body: JSON.stringify({ sections: cleaned }),
      });
      sections = cleaned.map((sec) => ({
        title: sec.title,
        items: sec.items.map((it) => ({
          name: it.name,
          description: it.description,
          image_url: it.image_url || "",
          image_r2_path: it.image_r2_path || "",
        })),
      }));
      markMenuDirty(false);
      renderMenu();
      showToast("Menu saved!", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      saveMenuBtn.disabled = false;
      saveMenuBtn.textContent = "Save Menu";
    }
  });

  /* ---------------- Custom Design (.zip) ---------------- */
  if (copySnippetBtn && snippetEl) {
    copySnippetBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(snippetEl.textContent || "");
        showToast("Designer review code copied!", "success");
      } catch {
        window.prompt("Copy this snippet:", snippetEl.textContent || "");
      }
    });
  }

  zipDropzone.addEventListener("click", () => zipFileInput.click());
  zipDropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      zipFileInput.click();
    }
  });
  zipDropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zipDropzone.classList.add("dragover");
  });
  zipDropzone.addEventListener("dragleave", () => zipDropzone.classList.remove("dragover"));
  zipDropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    zipDropzone.classList.remove("dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file) pickZip(file);
  });
  zipFileInput.addEventListener("change", () => {
    const file = zipFileInput.files?.[0];
    if (file) pickZip(file);
  });

  function pickZip(file) {
    if (!file.name.toLowerCase().endsWith(".zip")) {
      showToast("Please select a .zip archive.", "error");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      showToast("ZIP exceeds the 15 MB limit.", "error");
      return;
    }
    selectedZipFile = file;
    zipSelectedNameEl.textContent = `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
    zipUploadBtn.disabled = false;
  }

  async function loadCustomTemplate() {
    zipBadgeEl.textContent = "Checking R2...";
    zipBadgeEl.className = "badge badge-muted";
    try {
      const res = await apiFetch(`/api/events/${EVENT_ID}/custom-template`);
      renderTemplateMeta(res);
    } catch {
      renderTemplateMeta(null);
    }
  }

  function renderTemplateMeta(res) {
    const tpl = res?.template;
    if (!tpl) {
      zipBadgeEl.textContent = "No template uploaded";
      zipBadgeEl.className = "badge badge-muted";
      zipMetaWrap.classList.add("hidden");
      return;
    }
    // Automatically show Custom Design tab on initial load if a custom ZIP is active
    if (!userPickedMode) setContentMode("zip", false);
    zipBadgeEl.textContent = "Custom ZIP Active";
    zipBadgeEl.className = "badge badge-active";
    zipMetaWrap.classList.remove("hidden");
    tplR2PathEl.textContent = tpl.r2_path || "";
    tplUploadedAtEl.textContent = tpl.uploaded_at ? `Uploaded ${formatDateTime(tpl.uploaded_at)}` : "";

    const rl = res.review_link;
    if (rl) {
      tplReviewBadgeEl.classList.remove("hidden");
      if (rl.has_custom_hook) {
        tplReviewBadgeEl.textContent = "Custom Review Hook Connected";
        tplReviewBadgeEl.className = "badge badge-active";
        tplReviewNoteEl.textContent = "Using designer's built-in review box.";
      } else {
        tplReviewBadgeEl.textContent = "Side Review Button Linked";
        tplReviewBadgeEl.className = "badge badge-info";
        tplReviewNoteEl.textContent = "Floating bottom-right ★ Review pill attached automatically.";
      }
    } else {
      tplReviewBadgeEl.classList.add("hidden");
      tplReviewNoteEl.textContent = "";
    }

    const files = Array.isArray(res.files) ? res.files : [];
    tplFilesListEl.innerHTML = files
      .map((f) => `<li><span>${escapeHtml(typeof f === "string" ? f : f.path || f.name || "")}</span></li>`)
      .join("");
  }

  zipUploadBtn.addEventListener("click", async () => {
    if (!selectedZipFile) return;
    zipUploadBtn.disabled = true;
    zipUploadStatusEl.innerHTML = renderLoaderHtml("Uploading & validating ZIP to R2...", true);
    try {
      const fd = new FormData();
      fd.append("file", selectedZipFile);
      await apiFetch(`/api/events/${EVENT_ID}/upload-zip`, { method: "POST", body: fd });
      selectedZipFile = null;
      zipFileInput.value = "";
      zipSelectedNameEl.textContent = "No file selected";
      zipUploadStatusEl.textContent = "Uploaded successfully!";
      await loadCustomTemplate();
      showToast("Custom ZIP template uploaded!", "success");
    } catch (err) {
      zipUploadStatusEl.textContent = "";
      showToast(err.message, "error");
    } finally {
      zipUploadBtn.disabled = !selectedZipFile;
    }
  });

  tplDeleteBtn.addEventListener("click", async () => {
    if (!window.confirm("Delete this custom ZIP template and fall back to the structured menu?")) return;
    tplDeleteBtn.disabled = true;
    try {
      await apiFetch(`/api/events/${EVENT_ID}/custom-template`, { method: "DELETE" });
      await loadCustomTemplate();
      showToast("Custom template deleted.", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      tplDeleteBtn.disabled = false;
    }
  });

  /* ---------------- Linked QR Code & Customizer ---------------- */
  const QR = window.SimpleQR;

  function normalizeDesign(raw) {
    const d = raw && typeof raw === "object" ? raw : {};
    return {
      bodyShape: QR.bodyShapes.some((s) => s.id === d.bodyShape) ? d.bodyShape : QR.defaultDesign.bodyShape,
      eyeFrameShape: QR.eyeFrameShapes.some((s) => s.id === d.eyeFrameShape) ? d.eyeFrameShape : QR.defaultDesign.eyeFrameShape,
      eyeBallShape: QR.eyeBallShapes.some((s) => s.id === d.eyeBallShape) ? d.eyeBallShape : QR.defaultDesign.eyeBallShape,
      colorId: QR.colorThemes.some((c) => c.id === d.colorId) ? d.colorId : QR.defaultDesign.colorId,
      showFrame: Boolean(d.showFrame),
    };
  }

  function designEquals(a, b) {
    const na = normalizeDesign(a);
    const nb = normalizeDesign(b);
    return (
      na.bodyShape === nb.bodyShape &&
      na.eyeFrameShape === nb.eyeFrameShape &&
      na.eyeBallShape === nb.eyeBallShape &&
      na.colorId === nb.colorId &&
      Boolean(na.showFrame) === Boolean(nb.showFrame)
    );
  }

  function getCateringLogoUrl() {
    if (!qrObj || !qrObj.catering_id || !qrObj.catering_logo_r2_path) return "";
    const qs = new URLSearchParams();
    if (qrObj.catering_updated_at) qs.set("v", qrObj.catering_updated_at);
    qs.set("cors", "1");
    return `${getApiBaseUrl()}/api/caterings/${encodeURIComponent(qrObj.catering_id)}/logo?${qs.toString()}`;
  }

  function stripLogoBackground(img) {
    try {
      const MAX = 512;
      const srcW = img.naturalWidth || img.width || 0;
      const srcH = img.naturalHeight || img.height || 0;
      if (!srcW || !srcH) return img;
      const scale = Math.min(1, MAX / Math.max(srcW, srcH));
      const w = Math.max(1, Math.round(srcW * scale));
      const h = Math.max(1, Math.round(srcH * scale));
      const work = document.createElement("canvas");
      work.width = w;
      work.height = h;
      const ctx = work.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const data = imageData.data;
      const sample = (x, y) => {
        const i = (y * w + x) * 4;
        return [data[i], data[i + 1], data[i + 2], data[i + 3]];
      };
      const inset = Math.min(3, Math.floor(Math.min(w, h) / 10));
      const corners = [sample(inset, inset), sample(w - 1 - inset, inset), sample(inset, h - 1 - inset), sample(w - 1 - inset, h - 1 - inset)];
      const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (!corners.every((c) => c[3] < 200)) {
        const opaque = corners.filter((c) => c[3] >= 200);
        if (opaque.length >= 3) {
          const rs = opaque.map((c) => c[0]).sort((a, b) => a - b);
          const gs = opaque.map((c) => c[1]).sort((a, b) => a - b);
          const bs = opaque.map((c) => c[2]).sort((a, b) => a - b);
          const mid = Math.floor(opaque.length / 2);
          const bg = [rs[mid], gs[mid], bs[mid]];
          if (opaque.filter((c) => dist(c, bg) <= 45).length >= 3) {
            const br = bg[0], bgg = bg[1], bb = bg[2];
            const LOW = 34, HIGH = 72;
            const visited = new Uint8Array(w * h);
            const q = new Int32Array(w * h);
            let head = 0, tail = 0;
            const push = (x, y) => {
              const p = y * w + x;
              if (visited[p]) return;
              const i = p * 4;
              const dr = data[i] - br, dg = data[i + 1] - bgg, db = data[i + 2] - bb;
              if (data[i + 3] < 16 || dr * dr + dg * dg + db * db <= HIGH * HIGH) {
                visited[p] = 1;
                q[tail++] = p;
              }
            };
            for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
            for (let y = 1; y < h - 1; y++) { push(0, y); push(w - 1, y); }
            while (head < tail) {
              const p = q[head++];
              const i = p * 4;
              const dr = data[i] - br, dg = data[i + 1] - bgg, db = data[i + 2] - bb;
              const d = Math.sqrt(dr * dr + dg * dg + db * db);
              data[i + 3] = d <= LOW ? 0 : Math.round(data[i + 3] * Math.max(0, Math.min(1, (d - LOW) / (HIGH - LOW))));
              if (d <= LOW + 18) {
                const x = p % w, y = (p - x) / w;
                if (x > 0) push(x - 1, y);
                if (x < w - 1) push(x + 1, y);
                if (y > 0) push(x, y - 1);
                if (y < h - 1) push(x, y + 1);
              }
            }
            ctx.putImageData(imageData, 0, 0);
          }
        }
      }
      let minX = w, minY = h, maxX = -1, maxY = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (data[(y * w + x) * 4 + 3] > 24) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < minX || maxY < minY) return img;
      const cw = maxX - minX + 1, ch = maxY - minY + 1;
      const out = document.createElement("canvas");
      out.width = cw;
      out.height = ch;
      out.getContext("2d").drawImage(work, minX, minY, cw, ch, 0, 0, cw, ch);
      return out;
    } catch {
      return img;
    }
  }

  async function loadLogo(url) {
    if (!url) return null;
    if (logoCache.has(url)) return logoCache.get(url);
    try {
      const res = await fetch(url, { mode: "cors", cache: "no-store" });
      if (!res.ok) return null;
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const raw = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = objUrl;
      });
      const processed = stripLogoBackground(raw);
      URL.revokeObjectURL(objUrl);
      logoCache.set(url, processed);
      return processed;
    } catch {
      return null;
    }
  }

  async function loadOrCreateQr(opts = {}) {
    const res = await apiFetch("/api/qr");
    const list = Array.isArray(res.qr_codes) ? res.qr_codes : [];
    let found = list.find((q) => Number(q.active_event_id) === EVENT_ID);
    if (!found) {
      await apiFetch("/api/qr/assign", {
        method: "POST",
        body: JSON.stringify({ active_event_id: EVENT_ID }),
      });
      const res2 = await apiFetch("/api/qr");
      found = (res2.qr_codes || []).find((q) => Number(q.active_event_id) === EVENT_ID) || null;
    }
    qrObj = found ? { ...found, design: normalizeDesign(found.design) } : null;
    if (qrObj) {
      if (eventData) eventData.event_qr_id = qrObj.qr_id;
      draftDesign = normalizeDesign(qrObj.design);
      draftQrNumber = QR.formatTwoDigitNumber(qrObj.qr_number);
      qrDirty = false;
    }
    if (!opts.deferRender) {
      renderHeaderAndOg();
      renderQrSection();
    }
  }

  function updateQrSaveBar() {
    qrSaveBtn.disabled = !qrObj || !qrDirty;
    qrSaveBtn.textContent = qrDirty ? "Save QR Design" : "Saved ✓";
    qrDiscardBtn.classList.toggle("hidden", !qrObj || !qrDirty);
    qrUnsavedNoteEl.classList.toggle("hidden", !qrObj || !qrDirty);
  }

  function getActiveQrNumber() {
    return QR.formatTwoDigitNumber(draftQrNumber);
  }

  function isQrStateDirty() {
    if (!qrObj) return false;
    const savedNum = QR.formatTwoDigitNumber(qrObj.qr_number);
    return !designEquals(draftDesign, qrObj.design) || getActiveQrNumber() !== savedNum;
  }

  function stageDesign(nextDesign) {
    if (!qrObj) return;
    draftDesign = normalizeDesign(nextDesign);
    qrDirty = isQrStateDirty();
    renderQrSection();
  }

  let pickersBuilt = false;

  function buildPickersOnce() {
    if (pickersBuilt) return;
    pickersBuilt = true;

    const buildGrid = (container, items, drawFn, field) => {
      container.innerHTML = items
        .map(
          (item) => `
          <button type="button" class="qr-shape-tile" data-shape-id="${escapeHtml(item.id)}" role="radio" aria-checked="false" title="${escapeHtml(item.name)}">
            <canvas data-preview-id="${escapeHtml(item.id)}"></canvas>
          </button>`
        )
        .join("");
      container.querySelectorAll("canvas[data-preview-id]").forEach((c) => drawFn(c, c.dataset.previewId));
      container.querySelectorAll("button[data-shape-id]").forEach((b) => {
        b.addEventListener("click", () => {
          const cur = draftDesign || normalizeDesign(qrObj?.design);
          stageDesign({ ...cur, [field]: b.dataset.shapeId });
        });
      });
    };

    buildGrid(bodyPicker, QR.bodyShapes, QR.drawBodyPreview, "bodyShape");
    buildGrid(eyeFramePicker, QR.eyeFrameShapes, QR.drawEyeFramePreview, "eyeFrameShape");
    buildGrid(eyeBallPicker, QR.eyeBallShapes, QR.drawEyeBallPreview, "eyeBallShape");

    colorPicker.innerHTML = QR.colorThemes
      .map((t) => {
        const bg = t.gradient ? `linear-gradient(135deg, ${t.gradient[0]}, ${t.gradient[1]})` : t.fg;
        return `<button type="button" class="qr-color-chip" data-color-id="${escapeHtml(t.id)}" role="radio" aria-checked="false"><span class="qr-color-dot" style="background:${bg};"></span><span>${escapeHtml(t.name)}</span></button>`;
      })
      .join("");
    colorPicker.querySelectorAll("button[data-color-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cur = draftDesign || normalizeDesign(qrObj?.design);
        stageDesign({ ...cur, colorId: btn.dataset.colorId });
      });
    });
  }

  function syncPickerSelection(container, attr, activeId) {
    container.querySelectorAll(`button[data-${attr}]`).forEach((btn) => {
      const match = btn.dataset[attr === "shape-id" ? "shapeId" : "colorId"] === activeId;
      btn.classList.toggle("active", match);
      btn.setAttribute("aria-checked", String(match));
    });
  }

  function renderQrSection() {
    if (!qrObj) return;
    buildPickersOnce();
    const url = buildQrUrl(qrObj.qr_id);
    const active = draftDesign || normalizeDesign(qrObj.design);
    qrIdPillEl.textContent = qrObj.qr_id;
    qrUrlInput.value = url;
    qrOpenLink.href = url;

    const bName = QR.getItemName(QR.bodyShapes, active.bodyShape);
    const fName = QR.getItemName(QR.eyeFrameShapes, active.eyeFrameShape);
    const eName = QR.getItemName(QR.eyeBallShapes, active.eyeBallShape);
    const theme = QR.getColorTheme(active.colorId);
    qrStyleSummaryEl.textContent = `${bName} · ${fName} · ${eName} · ${theme.name}`;

    bodyCurrentEl.textContent = bName;
    eyeFrameCurrentEl.textContent = fName;
    eyeBallCurrentEl.textContent = eName;
    colorCurrentEl.textContent = theme.name;
    colorSwatchEl.style.background = theme.gradient
      ? `linear-gradient(135deg, ${theme.gradient[0]}, ${theme.gradient[1]})`
      : theme.fg;
    QR.drawBodyPreview(bodySwatchEl, active.bodyShape);
    QR.drawEyeFramePreview(eyeFrameSwatchEl, active.eyeFrameShape);
    QR.drawEyeBallPreview(eyeBallSwatchEl, active.eyeBallShape);

    syncPickerSelection(bodyPicker, "shape-id", active.bodyShape);
    syncPickerSelection(eyeFramePicker, "shape-id", active.eyeFrameShape);
    syncPickerSelection(eyeBallPicker, "shape-id", active.eyeBallShape);
    syncPickerSelection(colorPicker, "color-id", active.colorId);

    qrFrameToggle.checked = Boolean(active.showFrame);
    if (qrNumberInput && document.activeElement !== qrNumberInput) {
      qrNumberInput.value = draftQrNumber || "";
    }

    // Logo button
    const hasLogo = Boolean(qrObj.catering_id && qrObj.catering_logo_r2_path);
    const logoOn = hasLogo && Number(qrObj.show_logo) === 1;
    qrLogoBtn.classList.toggle("hidden", !hasLogo);
    qrLogoBtn.textContent = logoOn ? "✓ Remove Catering Logo" : "+ Add Catering Logo in Center";
    qrLogoBtn.className = `btn btn-sm ${logoOn ? "qr-logo-toggle-btn active" : "btn-secondary"} ${hasLogo ? "" : "hidden"}`;
    qrNoLogoNote.classList.toggle("hidden", hasLogo || !qrObj.catering_id);
    if (!hasLogo && qrObj.catering_id) {
      qrNoLogoNote.textContent = `No logo uploaded for ${qrObj.catering_name || "this catering"} yet.`;
    }

    // Draw live QR canvas (with optional catering logo + optional bottom-right 2-digit number)
    const activeNum = getActiveQrNumber();
    const logoUrl = logoOn ? getCateringLogoUrl() : "";
    const cached = logoUrl ? logoCache.get(logoUrl) : null;
    QR.drawToCanvas(qrCanvasEl, url, { scale: 6, quietZone: 4, design: active, logoImg: cached || null, qrNumber: activeNum });
    if (logoUrl && !cached) {
      loadLogo(logoUrl).then((img) => {
        if (!img || Number(qrObj.show_logo) !== 1) return;
        QR.drawToCanvas(qrCanvasEl, url, { scale: 6, quietZone: 4, design: draftDesign || active, logoImg: img, qrNumber: getActiveQrNumber() });
      });
    }

    updateQrSaveBar();
  }

  if (qrNumberInput) {
    qrNumberInput.addEventListener("input", () => {
      const digitsOnly = qrNumberInput.value.replace(/\D/g, "").slice(0, 2);
      if (qrNumberInput.value !== digitsOnly) qrNumberInput.value = digitsOnly;
      draftQrNumber = digitsOnly;
      qrDirty = isQrStateDirty();
      renderQrSection();
    });
    qrNumberInput.addEventListener("blur", () => {
      const padded = QR.formatTwoDigitNumber(qrNumberInput.value);
      qrNumberInput.value = padded;
      draftQrNumber = padded;
      qrDirty = isQrStateDirty();
      renderQrSection();
    });
  }

  if (qrNumberAutoBtn) {
    qrNumberAutoBtn.addEventListener("click", async () => {
      if (!qrObj) return;
      qrNumberAutoBtn.disabled = true;
      try {
        const qs = new URLSearchParams({ qr_id: qrObj.qr_id });
        if (qrObj.catering_id) qs.set("catering_id", String(qrObj.catering_id));
        const res = await apiFetch(`/api/qr/next-number?${qs.toString()}`);
        const nextNum = QR.formatTwoDigitNumber(res?.next_number) || "01";
        draftQrNumber = nextNum;
        if (qrNumberInput) qrNumberInput.value = nextNum;
        qrDirty = isQrStateDirty();
        renderQrSection();
        showToast(`Assigned #${nextNum} — click Save QR Design to persist.`, "info");
      } catch (err) {
        showToast(err.message || "Could not generate next QR number.", "error");
      } finally {
        qrNumberAutoBtn.disabled = false;
      }
    });
  }

  if (qrNumberClearBtn) {
    qrNumberClearBtn.addEventListener("click", () => {
      draftQrNumber = "";
      if (qrNumberInput) qrNumberInput.value = "";
      qrDirty = isQrStateDirty();
      renderQrSection();
    });
  }

  qrFrameToggle.addEventListener("change", () => stageDesign({ ...draftDesign, showFrame: qrFrameToggle.checked }));
  qrResetBtn.addEventListener("click", () => {
    stageDesign({ ...QR.defaultDesign });
    showToast("Preview reset — click Save QR Design to apply.", "info");
  });
  qrDiscardBtn.addEventListener("click", () => {
    draftDesign = normalizeDesign(qrObj.design);
    draftQrNumber = QR.formatTwoDigitNumber(qrObj.qr_number);
    if (qrNumberInput) qrNumberInput.value = draftQrNumber;
    qrDirty = false;
    renderQrSection();
    showToast("Discarded unsaved QR design changes.", "info");
  });
  qrSaveBtn.addEventListener("click", async () => {
    if (!qrObj || !qrDirty) return;
    const rawDraftNum = qrNumberInput ? qrNumberInput.value.trim() : draftQrNumber;
    if (rawDraftNum && !/^\d{1,2}$/.test(rawDraftNum)) {
      showToast("QR number must be exactly two digits (00–99).", "error");
      return;
    }
    const normalizedNum = QR.formatTwoDigitNumber(rawDraftNum);
    qrSaveBtn.disabled = true;
    qrSaveBtn.textContent = "Saving...";
    try {
      const saved = normalizeDesign(draftDesign);
      const res = await apiFetch(`/api/qr/${encodeURIComponent(qrObj.qr_id)}/design`, {
        method: "PUT",
        body: JSON.stringify({ ...saved, qr_number: normalizedNum }),
      });
      qrObj.design = saved;
      qrObj.qr_number = res.qr_number || "";
      draftDesign = { ...saved };
      draftQrNumber = QR.formatTwoDigitNumber(qrObj.qr_number);
      if (qrNumberInput) qrNumberInput.value = draftQrNumber;
      qrDirty = false;
      renderQrSection();
      showToast(draftQrNumber ? `Saved QR design with #${draftQrNumber}!` : "QR design saved!", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      updateQrSaveBar();
    }
  });

  qrLogoBtn.addEventListener("click", async () => {
    if (!qrObj) return;
    const turningOn = Number(qrObj.show_logo) !== 1;
    qrLogoBtn.disabled = true;
    try {
      if (turningOn) {
        const img = await loadLogo(getCateringLogoUrl());
        if (!img) {
          showToast("Could not load catering logo.", "error");
          return;
        }
      }
      await apiFetch(`/api/qr/${encodeURIComponent(qrObj.qr_id)}/logo`, {
        method: "PUT",
        body: JSON.stringify({ show_logo: turningOn }),
      });
      qrObj.show_logo = turningOn ? 1 : 0;
      renderQrSection();
      showToast(turningOn ? "Added catering logo to QR code!" : "Removed catering logo.", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      qrLogoBtn.disabled = false;
    }
  });

  qrCopyBtn.addEventListener("click", async () => {
    if (!qrObj) return;
    const url = buildQrUrl(qrObj.qr_id);
    try {
      await navigator.clipboard.writeText(url);
      showToast("QR URL copied!", "success");
    } catch {
      window.prompt("Copy this QR URL:", url);
    }
  });

  qrDownloadBtn.addEventListener("click", async () => {
    if (!qrObj) return;
    try {
      const active = draftDesign || normalizeDesign(qrObj.design);
      const activeNum = getActiveQrNumber();
      const logoImg = Number(qrObj.show_logo) === 1 ? await loadLogo(getCateringLogoUrl()) : null;
      const url = buildQrUrl(qrObj.qr_id);
      const dataUrl = QR.toDataUrl(url, { scale: 12, quietZone: 4, design: active, logoImg, qrNumber: activeNum, transparentBg: true });
      const suffix = `${activeNum ? `${activeNum}-` : ""}${active.bodyShape}-${active.eyeFrameShape}-${active.colorId}${logoImg ? "-logo" : ""}-transparent`;
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `${qrObj.qr_id}-${suffix}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      showToast(`Downloaded ${a.download}`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  qrPrintBtn.addEventListener("click", async () => {
    if (!qrObj) return;
    try {
      const active = draftDesign || normalizeDesign(qrObj.design);
      const activeNum = getActiveQrNumber();
      const logoImg = Number(qrObj.show_logo) === 1 ? await loadLogo(getCateringLogoUrl()) : null;
      const url = buildQrUrl(qrObj.qr_id);
      const dataUrl = QR.toDataUrl(url, { scale: 14, quietZone: 4, design: active, logoImg, qrNumber: activeNum });
      document.getElementById("print-qr-img").src = dataUrl;
      document.getElementById("print-qr-title").textContent = eventData?.name || "Grownotix Event Menu";
      document.getElementById("print-qr-url").textContent = url;
      document.getElementById("print-qr-id").textContent = activeNum ? `QR ID: ${qrObj.qr_id} · #${activeNum}` : `QR ID: ${qrObj.qr_id}`;
      window.print();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  /* ---------------- Guest Reviews (from R2) ---------------- */
  function renderStars(n) {
    const r = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
    return "★".repeat(r) + "☆".repeat(5 - r);
  }

  async function loadReviews() {
    revListEl.innerHTML = renderLoaderHtml("Loading reviews from R2...");
    try {
      const res = await apiFetch(`/api/reviews/${EVENT_ID}`);
      reviews = Array.isArray(res.reviews) ? res.reviews : [];
      renderReviews();
    } catch (err) {
      revListEl.innerHTML = `<div class="empty-state">Could not load reviews: ${escapeHtml(err.message)}</div>`;
    }
  }

  function renderReviews() {
    const total = reviews.length;
    const avg = total ? reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / total : 0;
    statReviewsEl.textContent = String(total);
    statAvgEl.textContent = total ? `${avg.toFixed(1)} ★` : "—";
    revAvgScoreEl.textContent = total ? avg.toFixed(1) : "0.0";
    revAvgStarsEl.textContent = renderStars(avg);
    revTotalCountEl.textContent = `${total} ${total === 1 ? "review" : "reviews"}`;

    revBarsEl.innerHTML = [5, 4, 3, 2, 1]
      .map((star) => {
        const count = reviews.filter((r) => Math.round(Number(r.rating)) === star).length;
        const pct = total ? Math.round((count / total) * 100) : 0;
        return `
          <div class="rating-bar-row">
            <span class="rating-bar-label">${star}★</span>
            <div class="rating-bar-track"><div class="rating-bar-fill" style="width:${pct}%;"></div></div>
            <span class="rating-bar-count">${count}</span>
          </div>`;
      })
      .join("");

    const rf = revRatingFilter.value;
    const q = revSearchInput.value.trim().toLowerCase();
    const filtered = reviews.filter((r) => {
      if (rf !== "all" && Math.round(Number(r.rating)) !== Number(rf)) return false;
      if (!q) return true;
      return (
        String(r.comment || "").toLowerCase().includes(q) ||
        String(r.customer_name || "").toLowerCase().includes(q) ||
        String(r.customer_phone || "").toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      revListEl.innerHTML = `<div class="empty-state">${total === 0 ? "No guest reviews yet for this event." : "No reviews match your filter."}</div>`;
      return;
    }

    revListEl.innerHTML = filtered
      .map(
        (r) => `
        <article class="review-item">
          <div class="review-head">
            <div>
              <strong>${escapeHtml(r.customer_name || "Anonymous Guest")}</strong>
              ${r.customer_phone ? `<span class="help-text"> &middot; ${escapeHtml(r.customer_phone)}</span>` : ""}
            </div>
            <div class="row-gap-sm">
              <span class="stars-display">${renderStars(r.rating)}</span>
              <span class="help-text">${escapeHtml(formatDateTime(r.created_at))}</span>
            </div>
          </div>
          ${r.comment ? `<p class="review-comment">${escapeHtml(r.comment)}</p>` : `<p class="help-text">No written comment.</p>`}
        </article>`
      )
      .join("");
  }

  revRatingFilter.addEventListener("change", renderReviews);
  revSearchInput.addEventListener("input", renderReviews);
  revRefreshBtn.addEventListener("click", loadReviews);

  init();
})();
