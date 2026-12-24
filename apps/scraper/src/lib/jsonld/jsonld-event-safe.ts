/**
 * Dates a page's schema.org Event states that are no dates: a CMS fills an unset field with
 * `0001-01-01`, `2099-01-01` or a midnight years ahead. NatGallery's end of 2031-03-02 reached the
 * database that way.
 */

/**
 * True when an ISO date string is a placeholder/sentinel rather than a real date:
 *   - empty / unparseable input
 *   - year <= 1 (the `0001-01-01` HeritageFest sentinel)
 *   - year >= 2099 (NatGallery far-future placeholder)
 *   - SGT midnight (`T00:00:00`) AND >= 365 days in the FUTURE — the NatGallery
 *     2031-03-02 case, not yet 2099 but obviously not real
 *
 * Past midnight dates are intentionally NOT flagged: a legitimate "exhibition
 * opened in 2025" date is indistinguishable from a stale placeholder, and
 * natgallery's prose-lift path (`applyWhenProse`) already handles them.
 *
 * Generalises `handlers/heritage-fest-date.ts:looksLikeHeritagePlaceholder` with
 * the midnight + far-future heuristic.
 */
export function looksLikePlaceholderInstant(iso: string | null | undefined): boolean {
  if (!iso || typeof iso !== "string") return true;
  const trimmed = iso.trim();
  if (!trimmed) return true;

  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return true;

  const year = Number.parseInt(m[1], 10);
  if (year <= 1) return true;
  if (year >= 2099) return true;

  const hh = m[4];
  const mm = m[5];
  if (hh === "00" && mm === "00") {
    const ts = Date.parse(trimmed);
    if (Number.isFinite(ts) && ts - Date.now() >= 365 * 86_400_000) {
      return true;
    }
  }

  return false;
}
