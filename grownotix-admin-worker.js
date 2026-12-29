/**
 * Edge wrapper for grownotix-admin static assets.
 * Automatically forwards any /qr/{qr_id} links opened on the admin domain
 * to the live Grownotix guest menu & review page on grownotix-api.
 */
const API_ORIGIN = "https://grownotix-api.grownotix.workers.dev";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/favicon.ico") {
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/dashboard.html" || url.pathname === "/dashboard") {
      return Response.redirect(`${url.origin}/admin.html${url.search}`, 302);
    }
    if (url.pathname.startsWith("/qr/")) {
      return Response.redirect(`${API_ORIGIN}${url.pathname}${url.search}`, 302);
    }
    return env.ASSETS.fetch(request);
  },
};
