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
import type { ScraperEvent } from "@sg-today/types";
import type { SisticDetailResponse } from "./sistic-detail.js";

/** Tiers sold only to a specific group, not to the public. */
const RESTRICTED_TIER_RE = /wheelchair/i;
/** Labelled lines that are charges, not tickets. */
const NON_TICKET_LABEL_RE = /\b(fee|voucher|deposit)\b/i;
const TIER_LINE_RE = /^\s*([^:：]{1,60}?)\s*[:：]\s*(.*\$.*)$/;
const AMOUNT_RE = /(?:S\$|\$)\s?([\d,]+(?:\.\d+)?)/g;

interface Tier {
  label: string;
  amounts: number[];
}

/** `TIER_LINE_RE` measures a label as the page writes it, so its lines keep `&amp;`. */
function htmlLines(html: string, { decodeAmp }: { decodeAmp: boolean }): string[] {
  const text = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<sup>[^<]*<\/sup>/gi, "")
    .replace(/<[^>]+>/g, "");
  return (decodeAmp ? text.replace(/&amp;/g, "&") : text).replace(/&nbsp;/g, " ").split("\n");
}

export function amountsIn(text: string): number[] {
  return [...text.matchAll(AMOUNT_RE)].map((a) => Number(a[1].replace(/,/g, "")));
}

/** The lines that `lineRe` splits into a tier's label and the text of its amounts. */
function tiersIn(lines: string[], lineRe: RegExp): Tier[] {
  const out: Tier[] = [];
  for (const line of lines) {
    const m = lineRe.exec(line);
    if (!m || m[1].includes("$")) continue;
    const amounts = amountsIn(m[2]);
    if (amounts.length > 0) out.push({ label: m[1].trim(), amounts });
  }
  return out;
}

function tierLines(html: string): Tier[] {
  return tiersIn(htmlLines(html, { decodeAmp: false }), TIER_LINE_RE);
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
  const all = amountsIn(plainText(ticketPricingHtml));
  return all.length > 0 && all.every((n) => n === apiMax) ? apiMax : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// A third ADDED pass (2026-11-28), run only when the two above kept the
// listing figure; it changes nothing they decide.

/** Tiers sold to a subset of buyers: groups, seniors, students, NSFs, PWDs. */
const SUBSET_TIER_LABEL_RE =
  /\bgroup\b|\bbundle\b|\bconcessions?\b|\bseniors?\b|\bstudents?\b|\bnsfs?\b|\bpwds?\b/i;
/** `General Admission - $30`: the dash-separated tier lines lite_* events use. */
const DASH_TIER_LINE_RE = /^\s*([^$:：]*[^\s$:：-][^$:：]*?)\s+[-–]\s+(.*\$.*)$/;

function tierLinesWithDashes(html: string): Tier[] {
  const colon = tierLines(html);
  if (colon.length > 0) return colon;
  return tiersIn(htmlLines(html, { decodeAmp: true }), DASH_TIER_LINE_RE);
}

/**
 * The cheapest regular tier when the listing floor is a subset-only tier.
 *
 * wolf1226 (2026-11-28): listing min_price 98 is "Group bundle of 5 or more:
 * S$98"; one ticket is "Standard: S$158". regularFloorOverPromotion keeps the
 * 98 because the number is in the text. lite_tosca2026: min_price 15 is
 * "Seniors & Students - $15" under "General Admission - $30", in dash lines
 * the colon parser never read. Both 2026-12-03 live-music posts printed them.
 *
 * Lifts the floor only when ALL hold: the floor is above 0; some group /
 * bundle / concession / senior / student / NSF / PWD tier is priced at it;
 * no regular tier is (so a floor anyone can buy stands); and the cheapest
 * regular tier lies in (apiMin, apiMax]. A floor that is no tier's price at
 * all (lite_gregniemczuk27's 36, finalfantasy0527's 68) is not this pass's.
 */
export function regularFloorOverDealTier(
  ticketPricingHtml: string | null | undefined,
  apiMin: number | null,
  apiMax: number | null,
): number | null {
  if (!ticketPricingHtml || apiMin == null || apiMin <= 0) return null;
  const tiers = tierLinesWithDashes(ticketPricingHtml).filter(
    (t) => !NON_TICKET_LABEL_RE.test(t.label) && !RESTRICTED_TIER_RE.test(t.label),
  );
  const isSubset = (label: string) =>
    SUBSET_TIER_LABEL_RE.test(label) || DEAL_OR_ADDON_LABEL_RE.test(label);
  if (!tiers.some((t) => isSubset(t.label) && t.amounts.includes(apiMin))) return null;
  const regular = tiers.filter((t) => !isSubset(t.label)).flatMap((t) => t.amounts);
  if (regular.length === 0 || regular.includes(apiMin)) return null;
  const floor = Math.min(...regular);
  if (floor <= apiMin) return null;
  if (apiMax != null && floor > apiMax) return null;
  return floor;
}

/**
 * The price floor that the detail page gives an event, or null to keep the figure of
 * the listing. The passes above, in the order they were added: each is asked only
 * when the ones before it kept that figure.
 */
export function sisticDetailPriceFloor(
  event: Pick<ScraperEvent, "price_min" | "price_max" | "is_free">,
  detail: SisticDetailResponse | undefined,
): number | null {
  const pricing = detail?.ticket_pricing;
  const min = event.price_min ?? null;
  const max = event.price_max ?? null;
  if (min == null) {
    // A listing min_price "0" also parses to null but sets is_free (aaf1126,
    // Under 16s: Free). That free claim is not this pass's to overrule.
    return event.is_free ? null : floorWhenListingOmitsMin(pricing, max);
  }
  return (
    publicPriceFloor(pricing, min, max) ??
    regularFloorOverPromotion(pricing, detail?.promotions?.length ?? 0, min, max) ??
    regularFloorOverDealTier(pricing, min, max)
  );
}
