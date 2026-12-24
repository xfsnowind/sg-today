/**
 * Ticket prices from thekallang's category TABLE (#61).
 *
 * 🚨 A SIBLING OF `sportshub-price.ts`, NOT A REPLACEMENT. That extractor
 * reads PROSE — "Price S$248 - S$388", "Tickets from S$50" — and carries a
 * 2026-04-29 audit behind it: a fee-context filter that stops the Stadium's
 * "non-refundable fee of S$10 per item" credit-card policy being read as a
 * ticket price. Loosening it to also reach a table would put that audited
 * guard at risk for no benefit, so the table gets its own reader
 * (CLAUDE.md: ADD without ceremony; MODIFY needs the four-step audit).
 *
 * WHY IT IS NEEDED. Measured: the prose extractor returns null on BTS,
 * BIGBANG, Jay Chou, The Weeknd and Anirudh, and 0 of the 10 nearest future
 * sportshub music events carried a `price_min` — while the BTS page plainly
 * lists seven categories from S$148 to S$388. The prices live in an HTML
 * table:
 *
 *   <tr><td><p>CAT 2</p></td><td><p>S$288</p></td></tr>
 *
 * which no prose pattern can read. Zero new upstream requests — this is the
 * same html already fetched for date enrichment.
 *
 * ANCHORED ON THE PRICE CELL, never on the label. Labels are free text and
 * wildly divergent: `CAT 2`, `CAT2`, `VIP`, `BIGBANG VIP ULTIMATE (Standing)`,
 * `CAT 7 (Restricted View)`, `Adults`, `Multi - Generation`. Matching them
 * would be an unwinnable enumeration; matching `<td>…S$NNN…</td>` is stable.
 */
import { type PriceRange, stripPriceHtml } from "./_price-base.js";

/** `S$1,288` / `$288` inside a table cell, with the label cell before it. */
const PRICE_ROW = new RegExp(
  String.raw`<td[^>]*>[\s\S]{0,200}?</td>\s*<td[^>]*>[\s\S]{0,80}?S?\$\s*(\d+(?:,\d{3})*)`,
  "gi",
);

/**
 * A ticket price floor.
 *
 * ⚠️ NOT LOAD-BEARING TODAY, and the comment says so rather than implying a
 * protection I cannot demonstrate. Setting it to 0 leaves every test green,
 * because what it guards against is already excluded by SHAPE: the booking and
 * service fees on these pages are prose in `<ul><li>` ("$10 booking fee per
 * ticket for tickets $301 and above"), never table cells, so `PRICE_ROW`
 * cannot reach them.
 *
 * Kept as a cheap floor against a future page that puts a fee in a table, and
 * deliberately low: the Pickleball series really does sell a S$10 youth
 * ticket, so anything higher would discard real data.
 */
const MIN_PLAUSIBLE_PRICE = 5;

/**
 * Read the min/max ticket price out of a detail page's category table.
 *
 * Returns null when the page does not state prices — which is a real and
 * common answer, not a failure: The Weeknd carries a release ladder but no
 * price block at all, and Bruno Mars says "Ticket Prices — To be announced".
 * Returning a number for either would be fabrication.
 */
export function extractKallangPriceTable(html: string): PriceRange | null {
  if (!html) return null;

  // Drop AEM's escaped-JSON attributes, as `kallang-detail.ts` does before
  // reading release times.
  //
  // ⚠️ Measured, and weaker than it looks for PRICES specifically: those
  // attributes carry 0 `S$` on the BTS and Bruno Mars pages and 1 on BIGBANG,
  // so removing this line leaves every test green. Kept because the blob
  // demonstrably DOES duplicate release ladders verbatim (`Start:` counts
  // double there), and a page that duplicates a price table the same way would
  // otherwise skew the range silently.
  const cleaned = html.replace(/\sdata-(?:props|cmp-data-layer)="[^"]*"/g, " ");

  const values: number[] = [];
  for (const m of cleaned.matchAll(PRICE_ROW)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(n) && n >= MIN_PLAUSIBLE_PRICE) values.push(n);
  }
  if (values.length === 0) return null;

  return { min: Math.min(...values), max: Math.max(...values), currency: "SGD" };
}

/**
 * Whether amounts follow the heading "Ticket Prices". They can stand in markup that no
 * reader knows. The booking fees below them, also on a page with "Ticket Prices: To be
 * announced", do not count.
 */
export function namesTicketPrices(html: string): boolean {
  return /Ticket Prices(?:(?!NOTE|Booking Fee).){0,300}?\$\s*\d/i.test(stripPriceHtml(html));
}
