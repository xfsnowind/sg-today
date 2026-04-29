/** Normalise a title for comparison: lowercase, remove punctuation, collapse spaces */
export function normalise(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Split into a set of non-trivial words */
export function wordSet(s: string): Set<string> {
  const STOP = new Set(["a", "an", "the", "at", "in", "on", "of", "and", "or", "for", "to", "by"]);
  return new Set(s.split(" ").filter((w) => w.length > 1 && !STOP.has(w)));
}

/** Jaccard similarity of word sets */
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  const intersection = new Set([...a].filter((w) => b.has(w)));
  const union = new Set([...a, ...b]);
  return intersection.size / union.size;
}

/** Strip venue suffix from title: "Event Name @ Venue" → "Event Name" */
export function stripVenueSuffix(title: string): string {
  return title
    .replace(/\s*[@]\s*.+$/, "")
    .replace(/\s+at\s+\w.+$/i, "")
    .trim();
}

// Tracking / share params that don't change the destination resource.
// Two URLs that differ only in these params point at the same event page
// and should be treated as the same canonical link.
const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "yclid",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_",
  "ref_src",
  "ref_url",
  "share",
  "share_source",
  "spm",
  "_branch_match_id",
  "igshid",
]);

/**
 * Canonicalise an event URL for cross-source duplicate detection.
 *
 * Strips tracking params, lowercases the host, and removes a trailing slash
 * from the pathname so that
 *
 *   https://gardensbythebay.com.sg/.../tulipmania-2026.html?utm_source=sgtoday&utm_campaign=visitsg
 *   https://www.gardensbythebay.com.sg/.../tulipmania-2026.html?utm_source=sgtoday&utm_campaign=gbtb
 *
 * collapse to the same key. Returns null on invalid URLs so the caller
 * can fall back to title-based comparison.
 */
export function canonicalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  for (const k of [...u.searchParams.keys()]) {
    if (TRACKING_PARAMS.has(k.toLowerCase())) u.searchParams.delete(k);
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  let path = u.pathname.replace(/\/+$/, "");
  if (path === "") path = "/";
  const query = u.searchParams.toString();
  return `${u.protocol}//${host}${path}${query ? `?${query}` : ""}`;
}

/** Return true if the two titles are likely duplicates */
export function areDuplicates(titleA: string, titleB: string): boolean {
  const na = normalise(titleA);
  const nb = normalise(titleB);

  // Same-series check: titles that only differ by venue (after @ or "at")
  // e.g., "This Is Home - Voice & Keyboard @ Tampines" vs "... @ Novena"
  const strippedA = normalise(stripVenueSuffix(titleA));
  const strippedB = normalise(stripVenueSuffix(titleB));
  if (strippedA.length >= 15 && strippedA === strippedB && na !== nb) {
    return true;
  }

  // Both must have at least 3 words to be comparable
  const wordsA = na.split(" ").filter((w) => w.length > 1);
  const wordsB = nb.split(" ").filter((w) => w.length > 1);
  if (wordsA.length < 3 || wordsB.length < 3) {
    // For short titles, require exact match only
    return na === nb;
  }

  // Exact match after normalisation
  if (na === nb) return true;

  // One contains the other — but only if the shorter one is at least 10 chars
  if (na.length >= 10 && nb.length >= 10) {
    if (na.includes(nb) || nb.includes(na)) return true;
  }

  // Jaccard word similarity — strict threshold
  const wa = wordSet(na);
  const wb = wordSet(nb);
  return jaccard(wa, wb) >= 0.8;
}
