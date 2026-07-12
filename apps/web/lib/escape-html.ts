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
 * Escape text for XML 1.0 output (the RSS feed). Same five predefined entities
 * as HTML but uses the XML `&apos;` for the apostrophe, and additionally STRIPS
 * C0 control chars (round-9 L9-1): those are illegal in XML 1.0 even when
 * escaped, so a scraped title/description carrying a decoded control byte
 * (e.g. a source emitting `&#7;`) would otherwise produce a document strict
 * feed parsers reject. Tab / newline / carriage-return stay valid.
 */
export function escapeXml(s: string): string {
  return (
    s
      // oxlint-disable-next-line no-control-regex -- intentionally strips XML-forbidden C0 chars
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
  );
}

/**
 * Reduce a user-supplied upload name to a safe attachment filename (L2). Takes
 * the basename (drops any `/` or `\` path components), strips control chars
 * (C0 + DEL + C1) and bidi embeddings/overrides (U+202A-202E — the RTL-override
 * extension-disguise trick), trims, and caps length. Falls back to
 * "attachment" when nothing safe remains. Defense for the admin inbox, where
 * the name is displayed. Filters by code point so the source stays ASCII-clean.
 */
export function safeFilename(name: string): string {
  const basename = name.split(/[/\\]/).pop() ?? "";
  let cleaned = "";
  for (const ch of basename) {
    const code = ch.codePointAt(0) ?? 0;
    const isControl = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
    const isBidi = code >= 0x202a && code <= 0x202e;
    if (!isControl && !isBidi) cleaned += ch;
  }
  cleaned = cleaned.trim().slice(0, 255);
  return cleaned || "attachment";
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
