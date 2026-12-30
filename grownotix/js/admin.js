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

  // Integrated full-height left sidebar (3-bar toggle inside sidebar header + mobile toggle)
  const sidebar = document.getElementById("admin-sidebar");
  const sidebarToggle = document.getElementById("sidebar-toggle");
  const mobileSidebarToggle = document.getElementById("mobile-sidebar-toggle");
  const SIDEBAR_KEY = "grownotix_admin_sidebar_expanded";

  function setSidebarExpanded(isExpanded) {
    if (!sidebar) return;
    sidebar.classList.toggle("expanded", isExpanded);
    if (sidebarToggle) {
      sidebarToggle.setAttribute("aria-expanded", String(isExpanded));
      sidebarToggle.setAttribute("aria-label", isExpanded ? "Collapse navigation menu" : "Expand navigation menu");
    }
    try {
      localStorage.setItem(SIDEBAR_KEY, isExpanded ? "1" : "0");
    } catch {}
  }

  const savedSidebar = localStorage.getItem(SIDEBAR_KEY);
  setSidebarExpanded(savedSidebar !== "0");

  if (sidebarToggle) {
    sidebarToggle.addEventListener("click", () => {
      if (window.innerWidth <= 820) {
        sidebar.classList.remove("mobile-open");
      } else {
        setSidebarExpanded(!(sidebar && sidebar.classList.contains("expanded")));
      }
    });
  }

  if (mobileSidebarToggle) {
    mobileSidebarToggle.addEventListener("click", (e) => {
      e.stopPropagation();
      if (sidebar) sidebar.classList.toggle("mobile-open");
    });
  }

  // Close mobile drawer when tapping outside it
  document.addEventListener("click", (e) => {
    if (window.innerWidth <= 820 && sidebar && sidebar.classList.contains("mobile-open")) {
      if (!e.target.closest("#admin-sidebar") && !e.target.closest("#mobile-sidebar-toggle")) {
        sidebar.classList.remove("mobile-open");
      }
    }
  });

  // Wire tab buttons
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      window.AdminApp.switchTab(btn.dataset.tab);
      if (window.innerWidth <= 820 && sidebar) {
        sidebar.classList.remove("mobile-open");
      }
    });
  });

  // Restore last active tab immediately on refresh (stays on Events, QR Codes, Menu, Reviews, etc.)
  const initialTab = window.AdminApp.getSavedTab();
  window.AdminApp.switchTab(initialTab, { skipRefresh: true });

  // Support browser back/forward navigation between tabs
  window.addEventListener("hashchange", () => {
    const hashTab = window.location.hash.replace(/^#/, "").trim().toLowerCase();
    if (window.AdminApp.validTabs.includes(hashTab) && hashTab !== window.AdminApp.activeTab) {
      window.AdminApp.switchTab(hashTab);
    }
  });

  // Verify token and load dashboard data in parallel (no slow sequential waterfall)
  try {
    const tasks = [
      apiFetch("/api/admin/me").then((me) => {
        if (me?.admin?.username && adminNameEl) {
          adminNameEl.textContent = me.admin.username;
          localStorage.setItem(STORAGE_KEYS.username, me.admin.username);
        }
      }),
    ];
    if (window.CateringModule) tasks.push(window.CateringModule.loadProfile());
    if (window.EventsModule) tasks.push(window.EventsModule.loadEvents());
    if (window.AnalyticsModule && window.AdminApp.activeTab === "analytics") {
      tasks.push(window.AnalyticsModule.refresh(true));
    }
    if (window.QrModule) tasks.push(window.QrModule.refresh());
    if (window.ReviewsModule && window.AdminApp.activeTab === "reviews") {
      tasks.push(window.ReviewsModule.loadAll());
    }
    await Promise.all(tasks);
  } catch (err) {
    console.error("Admin panel boot error:", err);
    showToast(err.message || "Could not verify session.", "error");
  }
})();
