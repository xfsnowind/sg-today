/**
 * Minimal sitemap.xml parser + NatGallery event-URL filter.
 *
 * Why a hand-rolled regex parser instead of an XML library:
 * sitemap.xml format is rigid (`<url><loc>...</loc></url>`), the dependency
 * surface for `xml2js` / `fast-xml-parser` is not justified for one consumer.
 */

const LOC_RE = /<loc>\s*([^<\s][^<]*?)\s*<\/loc>/gi;

/** Extract every `<loc>` URL from a sitemap.xml body. Returns [] on parse failure. */
export function parseSitemapXml(xml: string): string[] {
  if (!xml || typeof xml !== "string") return [];
  const urls: string[] = [];
  let m: RegExpExecArray | null;
  LOC_RE.lastIndex = 0;
  while ((m = LOC_RE.exec(xml)) !== null) {
    urls.push(m[1].trim());
  }
  return urls;
}

const NATGALLERY_EVENT_PATH_RE =
  /^https:\/\/www\.nationalgallery\.sg\/sg\/en\/(?:exhibitions|talks|workshops|festivals|guided-tours)\/[^/]+\.html$/;

/**
 * One programme of a festival. Light to Night 2027's own page carries no Event
 * JSON-LD; its 22 programme pages do, one level down. The 2026 edition kept its
 * programmes under `events/`, left out here: that festival is over, and the
 * folder would add 67 pages to read.
 */
const NATGALLERY_PROGRAMME_PATH_RE =
  /^https:\/\/www\.nationalgallery\.sg\/sg\/en\/festivals\/[^/]+\/programmes\/[^/]+\.html$/;

/** Is this the page of one programme of a festival? */
export function isNatGalleryProgrammeUrl(url: string): boolean {
  return NATGALLERY_PROGRAMME_PATH_RE.test(url);
}

/**
 * Keep only NatGallery URLs that point to a single-level event detail page
 * under one of the 5 event categories, or to one programme of a festival.
 *
 * Drops:
 *  - other sub-pages (e.g. `.../festivals/painting-with-light-2025/closing.html`)
 *  - category index pages (e.g. `.../exhibitions.html`)
 *  - non-event sections (e.g. `.../about.html`, `.../visit.html`)
 *  - other domains
 */
export function filterNatGalleryEventUrls(urls: string[]): string[] {
  return urls.filter((u) => NATGALLERY_EVENT_PATH_RE.test(u) || isNatGalleryProgrammeUrl(u));
}
