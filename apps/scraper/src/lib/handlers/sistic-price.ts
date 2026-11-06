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

// ─────────────────────────────────────────────────────────────────────────────
// Two further cases where the listing figure is not the regular public floor.
// Both are ADDED passes that run only when publicPriceFloor kept the listing
// figure; neither changes what publicPriceFloor decides.

/**
 * Tier lines that are not a ticket on their own terms: add-ons ("DO NOT
 * include a concert ticket"), group bundles and concessions (discounts for a
 * subset of buyers). Applied only by the two functions below.
 */
const DEAL_OR_ADDON_LABEL_RE = /\badd[\s-]?on\b|\bbundle\b|\bconcession/i;

function regularTierAmounts(html: string): number[] {
  return tierLines(html)
    .filter(
      (t) =>
        !NON_TICKET_LABEL_RE.test(t.label) &&
        !RESTRICTED_TIER_RE.test(t.label) &&
        !DEAL_OR_ADDON_LABEL_RE.test(t.label),
    )
    .flatMap((t) => t.amounts);
}

function plainText(html: string): string {
  return html
    .replace(/<sup>[^<]*<\/sup>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ");
}

/**
 * The cheapest regular tier when the listing floor is a promotion price.
 *
 * keichan1126 (2026-11-06): listing min_price 70, tiers "Standard: S$118,
 * S$88, S$78 / VIP: S$138", and two `promotions` (concessions 30% off Cat 3,
 * a duo bundle). No tier is sold at $70 — it is a discounted price — so the
 * site printed $70–$138 for a show whose regular floor is $78.
 *
 * Lifts the floor only when ALL hold: the floor is above 0 (a 0 is a real
 * free tier, aaf1126); the event carries at least one promotion (the
 * evidence for where the figure came from — lite_gregniemczuk27's
 * unexplained 36 stays); no number anywhere in the pricing text is within $1
 * of the floor (so a tier the parser cannot read, or a rounded S$31.50 → 31,
 * keeps it); and the regular-tier floor lies in (apiMin, apiMax].
 */
export function regularFloorOverPromotion(
  ticketPricingHtml: string | null | undefined,
  promotionCount: number,
  apiMin: number | null,
  apiMax: number | null,
): number | null {
  if (!ticketPricingHtml || apiMin == null || apiMin <= 0 || promotionCount <= 0) return null;
  const numbers = [...plainText(ticketPricingHtml).matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) =>
    Number(m[0].replace(/,/g, "")),
  );
  if (numbers.some((n) => Math.abs(n - apiMin) < 1)) return null;
  const amounts = regularTierAmounts(ticketPricingHtml);
  if (amounts.length === 0) return null;
  const floor = Math.min(...amounts);
  if (floor <= apiMin) return null;
  if (apiMax != null && floor > apiMax) return null;
  return floor;
}

/**
 * The floor for an event whose listing sends `min_price: null`.
 *
 * SISTIC returns `min_price` null and only `max_price` for many single-price
 * shows (comfort1126 "Music for Comfort": max 68, tiers "Standard: S$68"),
 * leaving price_min null so the row read as having no price. The listing max
 * cannot simply be copied down: ca1226 sends max 238 — its meet-and-greet
 * tier — over a S$128 Standard ticket.
 *
 * Reads the cheapest regular tier line (no add-ons, bundles, concessions,
 * wheelchair-only tiers, fees). With no tier line, accepts a price only when
 * every amount in the text is the listing max (lite_* workshops write
 * "Community - $38"). Never returns more than the listing max.
 */
export function floorWhenListingOmitsMin(
  ticketPricingHtml: string | null | undefined,
  apiMax: number | null,
): number | null {
  if (!ticketPricingHtml || apiMax == null || apiMax <= 0) return null;
  const amounts = regularTierAmounts(ticketPricingHtml);
  if (amounts.length > 0) {
    const floor = Math.min(...amounts);
    return floor > 0 && floor <= apiMax ? floor : null;
  }
  const all = [...plainText(ticketPricingHtml).matchAll(AMOUNT_RE)].map((a) =>
    Number(a[1].replace(/,/g, "")),
  );
  return all.length > 0 && all.every((n) => n === apiMax) ? apiMax : null;
}
