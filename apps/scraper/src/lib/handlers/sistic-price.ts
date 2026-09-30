/**
 * SISTIC price floor — the cheapest ticket the PUBLIC can buy.
 *
 * The listing API's `min_price` is the minimum over every tier, including
 * accessibility tiers sold only to wheelchair users. dino2026 lists
 * "Wheelchair : S$38" under a public floor of S$52, so the site and the
 * 2026-10-01 live-music posts printed "from $38" (found by the social audit,
 * 2026-09-30). The detail API's `ticket_pricing` names every tier, so the
 * floor can be read from it with those tiers left out.
 *
 * Conservative by construction: only `Label: S$n[, $n…]` lines count as
 * tiers (footnotes and vouchers carry amounts but no tier label); the API
 * floor is replaced only when it IS an accessibility tier's price, so a
 * public tier the parser misses can never lift it (mahalini1026 writes its
 * cheapest public tier "$58", not "S$58"); and the result may only RAISE the
 * floor, never lower it or pass the API ceiling. Anything else returns null
 * and the API figure stands.
 */

/** Tiers sold only to a specific group, not to the public. */
const RESTRICTED_TIER_RE = /wheelchair/i;
/** Labelled lines that are charges, not tickets. */
const NON_TICKET_LABEL_RE = /\b(fee|voucher|deposit)\b/i;
const TIER_LINE_RE = /^\s*([^:：]{1,60}?)\s*[:：]\s*(.*\$.*)$/;
const AMOUNT_RE = /(?:S\$|\$)\s?([\d,]+(?:\.\d+)?)/g;

function tierLines(html: string): Array<{ label: string; amounts: number[] }> {
  const text = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<sup>[^<]*<\/sup>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ");
  const out: Array<{ label: string; amounts: number[] }> = [];
  for (const line of text.split("\n")) {
    const m = TIER_LINE_RE.exec(line);
    if (!m || m[1].includes("$")) continue;
    const amounts = [...m[2].matchAll(AMOUNT_RE)].map((a) => Number(a[1].replace(/,/g, "")));
    if (amounts.length > 0) out.push({ label: m[1].trim(), amounts });
  }
  return out;
}

/**
 * The public price floor when it differs from the API's, or null to keep
 * the API figure.
 */
export function publicPriceFloor(
  ticketPricingHtml: string | null | undefined,
  apiMin: number | null,
  apiMax: number | null,
): number | null {
  if (!ticketPricingHtml || apiMin == null) return null;
  const tiers = tierLines(ticketPricingHtml).filter((t) => !NON_TICKET_LABEL_RE.test(t.label));
  const restricted = tiers.filter((t) => RESTRICTED_TIER_RE.test(t.label));
  if (!restricted.some((t) => t.amounts.includes(apiMin))) return null;
  const publicAmounts = tiers
    .filter((t) => !RESTRICTED_TIER_RE.test(t.label))
    .flatMap((t) => t.amounts);
  if (publicAmounts.length === 0) return null;
  const floor = Math.min(...publicAmounts);
  if (floor <= apiMin) return null;
  if (apiMax != null && floor > apiMax) return null;
  return floor;
}
