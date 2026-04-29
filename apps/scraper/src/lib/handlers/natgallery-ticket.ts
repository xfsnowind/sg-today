/**
 * Extract the visible "Ticket Information:" block from a NatGallery detail
 * HTML page and parse out a numeric price range.
 *
 * NatGallery's schema.org JSON-LD does not expose price/offers, but the
 * detail page renders ticket info as plain text under an icon-list item:
 *
 *   <li><i class="icon-ngs icon-ticket"></i>
 *     <span><b>Ticket Information:</b> $15 (per adult-child pair)<br />
 *       <i>Suitable for children aged 2-3 years old</i></span>
 *   </li>
 *
 * `extractTicketBlock` returns the inner text after "Ticket Information:" with
 * `<br>` tags normalised to " | " and other inline tags stripped, mirroring
 * `extractWhenBlock` in natgallery-when.ts. `parseTicketPrice` then turns the
 * prose into { min, max, currency }, used by the scraper to populate
 * price_min / price_max / currency on the EventInsert.
 */

const TICKET_BLOCK_RE = /<span[^>]*>\s*<b>\s*Ticket\s+Information\s*:\s*<\/b>([\s\S]*?)<\/span>/i;

export function extractTicketBlock(html: string): string | null {
  if (!html) return null;
  const m = TICKET_BLOCK_RE.exec(html);
  if (!m) return null;

  const text = m[1]
    .replace(/<br\s*\/?>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

  return text || null;
}

export interface TicketPrice {
  min: number;
  max: number;
  currency: string;
}

export function parseTicketPrice(prose: string): TicketPrice | null {
  if (!prose || !prose.includes("$")) return null;

  const numbers: number[] = [];

  // Dollar-prefixed amounts: "$15", "$12.50"
  for (const m of prose.matchAll(/\$\s*(\d+(?:\.\d+)?)/g)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n)) numbers.push(n);
  }

  // Range continuation after a $ amount: "$15-25", "$15 – 25", "$15 — 25"
  // Captures the second number even when it lacks a $ prefix.
  for (const m of prose.matchAll(/\$\s*\d+(?:\.\d+)?\s*[-–—]\s*(\d+(?:\.\d+)?)/g)) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n)) numbers.push(n);
  }

  if (numbers.length === 0) return null;
  return { min: Math.min(...numbers), max: Math.max(...numbers), currency: "SGD" };
}
