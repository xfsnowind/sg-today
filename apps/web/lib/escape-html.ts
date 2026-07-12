/**
 * HTML-escape user-controlled text before interpolating it into the admin
 * notification emails (contact / feedback / report-event). Single shared
 * implementation so the three routes can't drift (M7).
 *
 * Escapes quotes too (M1): report-event puts a scraped URL inside an
 * `href="..."` attribute, so escaping only `& < >` left the value able to
 * break out of the attribute (`https://x" onmouseover="…`). Quote escaping
 * makes it safe in both text and attribute contexts.
 */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Return the URL only if it is an http(s) URL, else null — so a scraped
 * `source_url` carrying `javascript:` / `data:` never becomes an `href`
 * (M1). Callers render "N/A" (or omit the link) on null.
 */
export function httpUrlOrNull(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}
