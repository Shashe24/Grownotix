/**
 * Grownotix Admin Panel boot controller (admin.html).
 * Handles auth guard, logout, tab switching, and initial data loading.
 */

(async function () {
  const token = getAuthToken();
  if (!token) {
    window.location.replace("login.html");
    return;
  }

  const adminNameEl = document.getElementById("admin-username");
  if (adminNameEl) {
    adminNameEl.textContent = localStorage.getItem(STORAGE_KEYS.username) || "Admin";
  }

  const logoutBtn = document.getElementById("logout-btn");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", () => {
      clearAuthSession();
      window.location.replace("login.html");
    });
  }

  // Wire tab buttons
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      window.AdminApp.switchTab(btn.dataset.tab);
    });
  });

  // Verify token is still valid and boot initial dashboard data
  try {
    const me = await apiFetch("/api/admin/me");
    if (me?.admin?.username && adminNameEl) {
      adminNameEl.textContent = me.admin.username;
      localStorage.setItem(STORAGE_KEYS.username, me.admin.username);
    }
    if (window.CateringModule) await window.CateringModule.loadProfile();
    if (window.EventsModule) await window.EventsModule.loadEvents();
    if (window.QrModule) await window.QrModule.refresh();
  } catch (err) {
    console.error("Admin panel boot error:", err);
    showToast(err.message || "Could not verify session.", "error");
  }
})();
