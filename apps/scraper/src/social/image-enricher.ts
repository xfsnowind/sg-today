/**
 * Social-only image enricher.
 *
 * Many sources publish small "listing thumbnail" images on their list/calendar
 * endpoints (the URL stored in events.image_url) AND a higher-resolution hero
 * image on the detail page. This module fetches the detail page, extracts the
 * larger asset (og:image / twitter:image / source-specific selectors), and
 * returns it. On any failure we fall back to the original image_url so the
 * caller never has to handle "no image".
 *
 * Out-of-scope: this does NOT write back to the database. It is consumed only
 * by social-post generation.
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

/**
 * Per-source enrichment dispatch.
 *
 * Each branch returns either a higher-resolution image URL or `null` if no
 * better image exists for this source. Add a new branch when you've verified
 * a source actually has a hi-res asset on its detail page; conservative is
 * better than sprinkling extractors that silently degrade.
 */
export async function enrichImageFromDetailPage(
  source: string | null | undefined,
  sourceUrl: string | null | undefined,
): Promise<string | null> {
  if (!source || !sourceUrl) return null;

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
  const enriched = await enrichImageFromDetailPage(source, sourceUrl);
  return enriched ?? fallbackImageUrl;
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
