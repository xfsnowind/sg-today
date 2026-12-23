/**
 * Social-only image enricher.
 *
 * Many sources publish a small "listing thumbnail" on their list/calendar
 * endpoint (the URL in events.image_url) AND a higher-resolution hero on the
 * detail page. This fetches the detail page and extracts the larger asset
 * (og:image / twitter:image / source-specific), falling back to the original
 * image_url on any failure so the caller never handles "no image".
 *
 * Does NOT write back to the database — consumed only by social-post
 * generation. `fetchPhoto` then downloads whichever URL was chosen.
 */

const FETCH_TIMEOUT_MS = 10_000;
const UA = "Mozilla/5.0 (compatible; SGToday/1.0; +https://sgtoday.sg)";

async function fetchHtml(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { "User-Agent": UA, Accept: "text/html" },
      redirect: "follow",
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/** Extract the first matching <meta property="og:image" content="..."> URL. */
export function extractOgImage(html: string): string | null {
  // Match property/name in either order, single or double quotes.
  const patterns = [
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
    /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m[1]) return m[1];
  }
  return null;
}

const MEETUP_THUMB_RE =
  /^(https:\/\/secure-content\.meetupstatic\.com\/images\/classic-events\/(\d+))\/\d+x\d+\.webp$/;
const NPARKS_ORIGIN = "https://www.nparks.gov.sg";
const NPARKS_IMG_RE = /\/images\/default-source\/events\/[^"'<>\s]+?\.(?:jpe?g|png|webp)/gi;

/** Decode the entities a scraped attribute value can carry into a stored URL. */
export function unescapeHtml(s: string): string {
  return s
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

/**
 * The hero for one nparks event, from its detail page.
 *
 * The page also lists related events, and some directories are shared by
 * several tours (sbg/sbg-visitor-services holds the Healing Garden AND the Rain
 * Forest tour), so "any other image in the card's directory" would hand one
 * tour another's picture. A "-card" image therefore only matches a file with
 * the same stem; a card without that suffix sits in its event's own directory
 * and matches only when that directory offers exactly one non-card image.
 */
function pickNparksHero(html: string, cardUrl: string): string | null {
  const cardPath = unescapeHtml(cardUrl).replace(/^https?:\/\/[^/]+/, "");
  const dir = cardPath.slice(0, cardPath.lastIndexOf("/") + 1);
  const cardFile = cardPath.slice(dir.length);
  const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
  const found = [...new Set((html.match(NPARKS_IMG_RE) ?? []).map(unescapeHtml))].filter(
    (p) => p !== cardPath && p.startsWith(dir) && !/card/i.test(base(p)),
  );
  const stem = /^(.+?)[-_]card\.[a-z]+$/i.exec(cardFile)?.[1];
  const pick = stem
    ? (found.find((p) => base(p).startsWith(`${stem}-hero`)) ??
      found.find((p) => base(p).startsWith(stem)))
    : found.length === 1
      ? found[0]
      : undefined;
  return pick ? `${NPARKS_ORIGIN}${pick}` : null;
}

/**
 * Per-source enrichment dispatch — returns a higher-resolution URL, or `null`
 * when no better image exists. Only add a branch after VERIFYING the source
 * really has a hi-res detail-page asset; a speculative extractor silently
 * degrades the slide instead of failing loudly.
 */
export async function enrichImageFromDetailPage(
  source: string | null | undefined,
  sourceUrl: string | null | undefined,
  imageUrl?: string | null,
): Promise<string | null> {
  if (!source || !sourceUrl) return null;

  // meetup: events.image_url is the 676x380 listing thumb; the same asset id
  // serves the uploaded original as highres_{id}.jpeg (verified 2026-09-30 on
  // three events: 1280x720, 1536x1024, 1599x898). A URL rewrite, no fetch.
  if (source === "meetup") {
    const m = imageUrl ? MEETUP_THUMB_RE.exec(imageUrl) : null;
    return m ? `${m[1]}/highres_${m[2]}.jpeg` : null;
  }

  // nparks: events.image_url is a ~320px "-card" crop; the detail page carries
  // the event's own hero (hgbg-card.jpg -> hgbg-hero.jpg, verified 2026-09-30).
  if (source === "nparks") {
    if (!imageUrl) return null;
    const html = await fetchHtml(sourceUrl);
    if (!html) return null;
    return pickNparksHero(html, imageUrl);
  }

  // sistic: detail page og:image is the "Event main image (web)" — typically
  // 1194×556 vs the 436×326 listing thumb stored in events.image_url.
  if (source === "sistic") {
    const html = await fetchHtml(sourceUrl);
    if (!html) return null;
    return extractOgImage(html);
  }

  // eventbrite: tempting to read og:image (a Next.js optimizer URL with
  // outer &w=1880), but the *inner* img.evbuc.com URL it wraps is signed
  // with the source w (typically 480). imgix rejects re-signed URLs with
  // a larger w (HTTP 403), so the optimizer can only serve up to 480px
  // anyway — strictly worse than the w=1024 already stored in
  // events.image_url. Fall back to image_url.
  if (source === "eventbrite") {
    return null;
  }

  // sportshub (thekallang.com.sg): og:image is the same 410×290 listing thumb
  // as events.image_url — no hi-res version exists upstream. Skip the fetch.
  if (source === "sportshub") {
    return null;
  }

  // Unknown source — conservative no-op. Caller falls back to image_url.
  return null;
}

/** Per-event resolver: try enrichment, fall back to original image_url. */
export async function resolveBestImage(
  source: string | null | undefined,
  sourceUrl: string | null | undefined,
  fallbackImageUrl: string | null,
): Promise<string | null> {
  const enriched = await enrichImageFromDetailPage(source, sourceUrl, fallbackImageUrl);
  return enriched ?? fallbackImageUrl;
}

/**
 * Request one event photo. A non-OK answer throws `HTTP {status}`; a caller for
 * which any failure means "no photo" catches it. The time limit covers reading
 * the body too. Whether the body IS an image is the caller's to check.
 */
export async function fetchPhoto(
  url: string,
  opts: { userAgent?: string; timeoutMs: number },
): Promise<Response> {
  // Some sources store the URL HTML-escaped (esplanade: "&amp;hash=…" → 404).
  const res = await fetch(unescapeHtml(url), {
    signal: AbortSignal.timeout(opts.timeoutMs),
    headers: { "User-Agent": opts.userAgent ?? UA },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

/** Concurrent batch resolver — used by social/query.ts after selectEvents. */
export async function resolveBestImagesForEvents<
  E extends {
    source: string | null;
    source_url: string | null;
    image_url: string | null;
  },
>(events: E[]): Promise<string[]> {
  return Promise.all(events.map((e) => resolveBestImage(e.source, e.source_url, e.image_url))).then(
    (arr) => arr.map((url) => url ?? ""),
  );
}
