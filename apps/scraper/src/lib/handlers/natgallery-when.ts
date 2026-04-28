/**
 * Extract the visible "When:" prose block from a NatGallery detail HTML page.
 *
 * NatGallery's CMS puts placeholder timestamps in the schema.org JSON-LD when
 * an event has no single concrete start/end (long-running exhibitions,
 * recurring guided tours). The real schedule is rendered as plain text inside
 * the page body, in shapes like:
 *
 *   <span><b>When:</b> <br />English: Thu–Sun 3.30pm<br />Mandarin: Sat–Sun 2.30pm</span>
 *   <span><b>When:</b> Ongoing</span>
 *   <span><b>When:</b> 13 Sep 2025 – 23 Aug 2026</span>
 *
 * `extractWhenBlock` returns the inner text after "When:" with `<br>` tags
 * normalised to " | " so that downstream parsers can treat each line as a
 * separate session. Returns null if no When block is present.
 */

const WHEN_BLOCK_RE = /<span[^>]*>\s*<b>\s*When\s*:\s*<\/b>([\s\S]*?)<\/span>/i;

export function extractWhenBlock(html: string): string | null {
  if (!html) return null;
  const m = WHEN_BLOCK_RE.exec(html);
  if (!m) return null;

  const raw = m[1];
  const text = raw
    .replace(/<br\s*\/?>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[\u2013\u2014]/g, "-") // en-dash, em-dash → hyphen
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return null;
  if (/^ongoing$/i.test(text)) return null; // unparseable — let P1 fallback handle it
  return text;
}
