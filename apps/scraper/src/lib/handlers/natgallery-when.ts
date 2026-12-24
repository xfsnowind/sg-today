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

import { fromISO, SGT } from "../dates/sgt-time.js";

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

/**
 * True when `when` (as `extractWhenBlock` returns it) closes a date range on
 * the SGT day of `end`: "9 Jan - 14 Mar 2027", "Now till 14 Mar 2027". The
 * line must write the year. A date that closes no range does not count: it may
 * be the one day of an event whose JSON-LD range is filler, also when a dash
 * parts it from its weekday ("Sunday - 14 Mar 2027").
 */
export function whenLineEndsOn(when: string, end: string): boolean {
  const day = fromISO(end).setZone(SGT);
  if (!day.isValid) return false;
  const closingDate = String.raw`0?${day.day}\s+${day.toFormat("MMM")}[a-z]*\s+${day.year}\b`;
  // The weekday must open its line: "9 Jan 2027, Sat - 14 Mar 2027" is a range.
  const dash = String.raw`(?<!(?:^|\|)\s*(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*)-`;
  return new RegExp(String.raw`(?:${dash}|\b(?:to|till|until)\b)\s*${closingDate}`, "i").test(when);
}
