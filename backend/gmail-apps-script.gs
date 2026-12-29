/**
 * Grownotix Gmail Review Notification Bridge (Google Apps Script)
 *
 * Paste this into https://script.google.com while signed in as grownotix@gmail.com.
 * It sends guest review emails directly from grownotix@gmail.com to the event's
 * catering Gmail ID — 100% free, zero password stored in Cloudflare.
 *
 * IMPORTANT:
 * 1. Set Script Property EMAIL_SECRET (Project Settings -> Script Properties)
 *    to the exact same secret you save in Cloudflare Secrets via:
 *      npx wrangler secret put EMAIL_SECRET
 * 2. Deploy -> New deployment -> Web app:
 *      Execute as: Me (grownotix@gmail.com)
 *      Who has access: Anyone
 * 3. Copy the Web App URL and save it in Cloudflare Secrets via:
 *      npx wrangler secret put GMAIL_SCRIPT_URL
 */

function doPost(e) {
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    var expectedSecret = PropertiesService.getScriptProperties().getProperty("EMAIL_SECRET");

    if (!expectedSecret || payload.secret !== expectedSecret) {
      return ContentService
        .createTextOutput(JSON.stringify({ ok: false, error: "Unauthorized" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (!payload.to || !payload.subject || !payload.textBody) {
      return ContentService
        .createTextOutput(JSON.stringify({ ok: false, error: "Missing required email fields" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    MailApp.sendEmail({
      to: String(payload.to),
      subject: String(payload.subject),
      body: String(payload.textBody),
      htmlBody: payload.htmlBody ? String(payload.htmlBody) : undefined,
      name: "Grownotix Reviews",
    });

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
