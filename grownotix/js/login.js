/**
 * Grownotix login page controller (login.html).
 * Authenticates the admin via Cloudflare Worker and opens admin.html.
 */

(function () {
  // If already signed in, jump straight to admin.html
  if (getAuthToken()) {
    window.location.replace("admin.html");
    return;
  }

  const form = document.getElementById("login-form");
  const usernameInput = document.getElementById("username");
  const passwordInput = document.getElementById("password");
  const submitBtn = document.getElementById("login-submit");
  const errorBox = document.getElementById("login-error");

  if (!form) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorBox.classList.add("hidden");
    errorBox.textContent = "";

    const username = usernameInput.value.trim();
    const password = passwordInput.value;
    if (!username || !password) {
      errorBox.textContent = "Please enter both username and password.";
      errorBox.classList.remove("hidden");
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Signing in...";

    try {
      const result = await apiFetch("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
        skipAuthRedirect: true,
      });
      setAuthSession(result.token, result.admin?.username || username);
      window.location.replace("admin.html");
    } catch (err) {
      errorBox.textContent = err.message || "Sign in failed.";
      errorBox.classList.remove("hidden");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Sign In to Grownotix";
    }
  });
})();
