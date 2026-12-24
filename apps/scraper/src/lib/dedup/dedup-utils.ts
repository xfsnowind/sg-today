/** The Latin letters and digits of a title: lowercase, no accents, no punctuation, single spaces. */
export function normalise(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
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

const NOT_LATIN =
  /\p{Script=Han}|(?:(?![\p{Script=Han}\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}])[\p{L}\p{M}])+/gu;

/** The words of a title that `normalise` drops. Chinese has no spaces, so each character is one. */
export function wordsNotInLatin(title: string): Set<string> {
  return new Set(title.normalize("NFC").match(NOT_LATIN));
}

/** One of the two has every word of the other: "Novena Square" and "Velocity Novena Square". */
export function oneHasAll(a: Set<string>, b: Set<string>): boolean {
  return [...a].every((w) => b.has(w)) || [...b].every((w) => a.has(w));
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

/** What says which event a row is, besides its title: who lists it, and when it starts. */
export interface Listing {
  title: string;
  source: string;
  start_time: string;
}

/**
 * Where a venue's own site has its events, by the names a title elsewhere may
 * call it. A source that lists any place is not here. `venue_id` is NULL in
 * every row, so dedup knows a place from this table and from the end of a title.
 * It does not read `description`, where most sources write the place. A
 * name that is missing here shows a pair twice; it never hides an event.
 */
const VENUE_PLACE: Record<string, string[]> = {
  esplanade: ["Esplanade"],
  gbtb: ["Gardens by the Bay", "GBTB", "Flower Dome", "Cloud Forest", "Supertree", "The Meadow"],
  mandai: ["Mandai", "Singapore Zoo", "Night Safari", "River Wonders", "Bird Paradise"],
  natgallery: ["National Gallery", "NGS"],
  sentosa: [
    "Sentosa",
    "RWS",
    "Siloso",
    "Palawan",
    "Universal Studios",
    "Adventure Cove",
    "Oceanarium",
  ],
  sportshub: ["Kallang", "Sports Hub", "National Stadium", "Indoor Stadium", "OCBC Arena"],
};

/**
 * Where onePA's events are, compared with a venue's own: a community centre is
 * no part of any venue above. A library or a park does host them, so against
 * any other source the start alone decides.
 */
const COMMUNITY_PLACE = ["CC", "RN", "Community Club", "Community Centre", "Residents Network"];

/**
 * The known names of the place of a listing, each as its words, for a comparison
 * with a row of `other`. Empty when nothing names it.
 */
function placeNames({ title, source }: Listing, other: string): Set<string>[] {
  const suffix = title.trim().slice(stripVenueSuffix(title).length);
  const own = source === "onepa" && VENUE_PLACE[other] ? COMMUNITY_PLACE : VENUE_PLACE[source];
  return [suffix, ...(own ?? [])]
    .map((name) => wordSet(normalise(name)))
    .filter((words) => words.size > 0);
}

/**
 * Why two rows of DIFFERENT sources are two events although `areDuplicates`
 * accepts their titles, or null when nothing says so.
 *
 * - Different places: both places are known and no name of one fits the other.
 *   A listing that does not say where it is (visitsg, sistic, meetup and the
 *   other aggregators often do not) fits any place.
 * - Community events: onePA lists what community centres and residents'
 *   networks run, which includes a neighbourhood's own Mid-Autumn party and a
 *   bus trip to somebody else's festival. Such a row is another source's event
 *   only when both start at the same moment.
 */
export function whyApart(a: Listing, b: Listing): string | null {
  const [placesA, placesB] = [placeNames(a, b.source), placeNames(b, a.source)];
  const known = placesA.length > 0 && placesB.length > 0;
  if (known && !placesA.some((x) => placesB.some((y) => oneHasAll(x, y)))) {
    return "different places";
  }
  const community = a.source === "onepa" || b.source === "onepa";
  if (community && a.start_time !== b.start_time) return "community event with its own start";
  return null;
}

/**
 * Return true if the two titles are likely duplicates: their Latin letters say
 * so, and so do the others when both have some. All that two Chinese titles share
 * in Latin letters can be "Read Chinese" or a year (#781). A title in English
 * alone is still one with a title in both languages.
 */
export function areDuplicates(titleA: string, titleB: string): boolean {
  if (!alikeInLatin(titleA, titleB)) return false;
  const [a, b] = [wordsNotInLatin(titleA), wordsNotInLatin(titleB)];
  // With nothing in Latin letters to go by, a short name is not enough: "回响" is in "时光回响".
  if (normalise(titleA) === "" && a.size !== b.size) return false;
  return oneHasAll(a, b);
}

/**
 * Whether the Chinese, Tamil and other letters that `normalise` drops leave room for
 * one event: one title has all that the other has, or has none.
 */
export function alikeInOtherLetters(titleA: string, titleB: string): boolean {
  return oneHasAll(wordsNotInLatin(titleA), wordsNotInLatin(titleB));
}

function alikeInLatin(titleA: string, titleB: string): boolean {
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
