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
import { sgtDate } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";
import { FREE_ADMISSION_RE } from "./_price-base.js";
import type { SisticDetailResponse } from "./sistic-detail.js";
import { parseSisticRunEnd } from "./sistic.js";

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

/** Whether the pricing text has a number within $1 of `price`: 31 for a S$31.50 tier. */
function isWritten(price: number, html: string): boolean {
  const numbers = plainText(html).match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  return numbers.some((n) => isNear(Number(n.replace(/,/g, "")), price));
}

/** The listing rounds to whole dollars. */
const isNear = (a: number, b: number) => Math.abs(a - b) < 1;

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
  if (isWritten(apiMin, ticketPricingHtml)) return null;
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

// ─────────────────────────────────────────────────────────────────────────────
// A fourth ADDED pass (#892), over the figure that the three above end with.

/**
 * Who can buy a ticket. An `unsure` one is no reason to leave its price, and none to go up to it: its
 * name has a word for a few buyers beside words that can be for all, "Kids Trial Class" or "Standard:
 * S$30 / Students: S$20", or it is a charge or a course by its words.
 */
type Buyer = "anyone" | "others" | "unsure";

/** A ticket for a few buyers, for more than one, or no ticket, in whatever words. */
const NOT_FOR_ONE_RE = new RegExp(
  [
    String.raw`\badd[\s-]?ons?\b|\bbundles?\b|\bpackage\s+of\s+\d|\b(?:[2-9]|\d{2,})\s+adults?\b`,
    String.raw`\bconcessions?\b|\bmembers?\b|\bnsfs?\b|\bpwds?\b|\bwheelchairs?\b`,
  ].join("|"),
  "i",
);
/** "Booking fee: S$4" is no ticket, and "Registration fee: S$25" is one. */
const CHARGE_RE = /\b(?:fees?|vouchers?|deposits?)\b/i;
/** What a price includes, "(incl. booking fee)", says nothing of who can buy the ticket. */
const CHARGE_NOTE_RE = new RegExp(
  String.raw`\((?=[^()]*\b(?:in|ex)cl)[^()$]*${CHARGE_RE.source}[^()$]*\)`,
  "gi",
);
/** One person comes to all of them, and a single one can cost less. */
const COURSE_RE = /\b(?:package|bundle)s?\s+of\s+\d+\s+(?:sessions?|class(?:es)?|lessons?)\b/gi;
/** A ticket for more than one person, or for more than the show. It says nothing of what one adult pays. */
const NOT_ORDINARY_RE =
  /\bfamil(?:y|ies)\b|\bcouples?\b|\bpairs?\b|\btables?\b|\bprivate\b|\bpackages?\b|\bvip\b|\b(?:[2-9]|\d{2,})\s*pax\b/i;
/** "Teens & above" is for adults too, and "Seniors & above" is not. */
const AND_ABOVE_RE =
  /\b(?:child(?:ren)?|kids?|juniors?|teen(?:ager)?s?|youths?)\s*(?:&|\band\b)\s*(?:above|older|up)\b/gi;
const setOf = (words: string) => new Set(words.split(" "));
/** These are in the names of shows too: they count when the name has nothing else but `PLAIN_WORDS`. */
const FEW_BUYERS = setOf(
  "child children kid kids toddler toddlers infant infants junior juniors teen teens teenager " +
    "teenagers youth youths student students senior seniors snr elderly dog dogs group under",
);
const ADULTS = setOf("adult adults");
const PLAIN_WORDS = setOf(
  "a an the of for with to per only s ticket tickets pass price entry admission citizen citizens " +
    "age aged ages old year years yr yrs above abv below over more small big from " +
    "pax weekday weekdays weekend weekends holiday holidays peak ph",
);
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];

/**
 * Who a part of a name is for: "Breakfast Cruise – Child" for others and "Cruise (Adult)" for an
 * adult. "named" is any other text, and null has only plain words, "4 to 12 years old".
 */
function readBuyer(part: string): "adult" | "others" | "named" | null {
  if (NOT_FOR_ONE_RE.test(part)) return "others";
  const segments = part.split(/[():]|\s[-–—]\s|[–—]/).map((segment) => {
    const words = wordsOf(segment).filter((word) => !PLAIN_WORDS.has(word) && !/^\d/.test(word));
    if (words.some((word) => !FEW_BUYERS.has(word) && !ADULTS.has(word))) return "named";
    if (words.some((word) => FEW_BUYERS.has(word))) return "others";
    return words.length > 0 ? "adult" : null;
  });
  return (["adult", "others", "named"] as const).find((its) => segments.includes(its)) ?? null;
}

const PRICE_RE = /S?\$+\s?[\d,]*\d(?:\.\d+)?/gi;

/**
 * The names on a line with prices: the text before each price, or behind it when the line begins with
 * one, "S$17 - Adult". What is in brackets behind a named price is a note, and no name.
 */
function namesOn(line: string): string[] {
  const start = line.search(PRICE_RE);
  const hasName = (text: string) => /\p{L}/u.test(text);
  const isNamedFirst = hasName(line.slice(0, start));
  const text = isNamedFirst
    ? line.slice(0, start) + line.slice(start).replace(/\([^)]*\)/g, " ")
    : line;
  const pieces = text.split(PRICE_RE);
  return (isNamedFirst ? pieces.slice(0, -1) : pieces).filter(hasName);
}

/** Who can buy what a line has prices of. It is for others only when every name on it is. */
function buyerOf(line: string): Omit<Price, "amount"> {
  const written = line
    .replace(/&\w+;/g, " ")
    .replace(CHARGE_NOTE_RE, " ")
    .replace(/\bpublic\s+holidays?\b/gi, "holiday")
    .replace(/\bnon[\s-]*members?\b/gi, "public")
    .replace(AND_ABOVE_RE, "public");
  const text = written.replace(COURSE_RE, " ");
  const names = namesOn(text);
  const parts = names
    .flatMap((name) => name.split(/[/,&]|\b(?:and|or)\b/i))
    .flatMap((part) => readBuyer(part) ?? []);
  // "Adult & Child Bundle" is for both together, and "Adult & Child" can be.
  const isTogether =
    /\b(?:bundle|package)|\badults?\s*(?:[&+]|and\b)|(?:[&+]|\band)\s*adults?\b/i.test(text);
  const isOrdinary = !NOT_ORDINARY_RE.test(names.join(" "));
  const isForAdults = names.length === 1 && parts.includes("adult") && !isTogether && isOrdinary;
  const isForOthers = parts.length > 0 && parts.every((its) => its === "others");
  const hasFewBuyers = wordsOf(names.join(" ")).some((word) => FEW_BUYERS.has(word));
  const isCharge = CHARGE_RE.test(text);
  const isUnsure =
    !isOrdinary || hasFewBuyers || NOT_FOR_ONE_RE.test(text) || isCharge || text !== written;
  const buyer = isForOthers ? "others" : isForAdults || !isUnsure ? "anyone" : "unsure";
  return { buyer, isForAdults, isCharge };
}

/** "20 Dec 2026", "30th Nov 2026". */
const DAY_RE = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\s+(20\d{2})/gi;

/** Whether `line` ends a sale before `today`: "(Until 30th Nov 2026, 12PM)", "24 Aug 2026 - 13 Sep 2026". */
function endsBefore(today: string, line: string): boolean {
  const days = [...line.matchAll(DAY_RE)].flatMap(
    ([, day, month, year]) => parseSisticRunEnd(`${day} ${month} ${year}`)?.slice(0, 10) ?? [],
  );
  const isEnd = days.length > 1 || (days.length > 0 && /\b(?:until|till)\b/i.test(line));
  return isEnd && days.every((day) => day < today);
}

interface Price {
  amount: number;
  buyer: Buyer;
  isForAdults: boolean;
  isCharge: boolean;
}

/**
 * Only such a price ends with its sale. After a presale, a priority sale or one for cardmembers the
 * tickets are on sale to all, and can cost the same.
 */
const EARLY_PRICE_RE =
  /\bearly[\s-]?birds?\b|\bpromo(?:tion(?:al)?)?s?\b|\bsuper[\s-]?savers?\b|\bintroductory\b/i;
const isEarlyPrice = (text: string) =>
  EARLY_PRICE_RE.test(text) && !/\bpre[\s-]?sales?\b/i.test(text);

/**
 * The prices of the page and who can pay each today. Every line with a price counts, in whatever form:
 * "S$17 - Adult", "- S$98, S$78". The days of a sale can stand on a line of their own, and hold for the
 * prices below it, up to the next line without a price.
 */
function pricesOf(html: string, today: string): Price[] {
  const prices: Price[] = [];
  let isOver = false;
  let isAbovePrices = true;
  let above = "";
  for (const line of htmlLines(html, { decodeAmp: true })) {
    const amounts = amountsIn(line);
    if (amounts.length === 0) {
      // An empty line can stand between the days and their prices.
      if (line.trim() !== "" || !isAbovePrices) {
        isOver = endsBefore(today, line) && isEarlyPrice(`${above} ${line}`);
        above = line;
      }
      isAbovePrices = true;
      continue;
    }
    isAbovePrices = false;
    const read = buyerOf(line);
    const isEnded = isOver || (isEarlyPrice(line) && endsBefore(today, line));
    const buyer = isEnded ? "others" : read.buyer;
    prices.push(...amounts.map((amount) => ({ ...read, amount, buyer })));
  }
  return prices;
}

/** SISTIC's own prices can be without the service charge of 10% and the GST of 9% (nyecruise1226). */
const isWithCharges = (price: number, before: number) =>
  Math.abs(price - before * 1.1 * 1.09) < 0.02;

/**
 * The cheapest ticket that one adult can buy alone, when `floor` is no such ticket's price.
 *
 * On 2026-12-25 the lowest price of khufu2027 was a child's, that of lite_voiceofagen2026 an early
 * bird's whose sale was over, and that of finalfantasy0527 one that its page does not have.
 *
 * Lifts the floor only when ALL hold:
 * - it is above 0, and the price of a ticket for others, or no number of the page at all;
 * - no other ticket costs as little, and it is sure who can buy the cheapest of them;
 * - that one is not above the highest price of the listing, but for the charges that this leaves out;
 * - it is an adult's by its name when it costs more than double: beside a child's S$12 a family room
 *   for S$45 is no ticket for one.
 *
 * With the first of these and another ticket, but not the rest, it is "unclear" what one adult pays.
 * A page whose tickets are all for two (cnyws0127a) or for members keeps the figure. A seat with a
 * restricted view is an ordinary ticket here (D35 in #69).
 */
export function ordinaryFloor(
  ticketPricingHtml: string | null | undefined,
  floor: number | null,
  apiMax: number | null,
): number | "unclear" | null {
  if (!ticketPricingHtml || floor == null || floor <= 0) return null;
  const prices = pricesOf(ticketPricingHtml, sgtDate(new Date().toISOString()));
  const isAnothers = prices.some(
    ({ buyer, amount }) => buyer === "others" && isNear(amount, floor),
  );
  if (!isAnothers && isWritten(floor, ticketPricingHtml)) return null;
  // The listing has the lowest of all tickets, so a charge below that is no ticket.
  const ordinary = prices.filter(
    ({ buyer, isCharge, amount }) => buyer !== "others" && !(isCharge && amount < floor),
  );
  const lowest = Math.min(...ordinary.map(({ amount }) => amount));
  if (ordinary.length === 0 || isNear(lowest, floor)) return null;
  const tickets = ordinary.filter(({ amount }) => amount === lowest);
  const isSure =
    lowest > floor &&
    tickets.some(({ buyer }) => buyer === "anyone") &&
    (lowest <= floor * 2 || tickets.some(({ isForAdults }) => isForAdults)) &&
    (apiMax == null || lowest <= apiMax || isWithCharges(lowest, apiMax));
  return isSure ? lowest : "unclear";
}

/**
 * The highest price beside a new `floor`. The page's own has the charges when the listing leaves them
 * out, so the two are of the same kind: 80 to 100 is S$95.92 to S$119.90.
 */
export function ceilingBeside(
  floor: number,
  ticketPricingHtml: string | null | undefined,
  apiMax: number,
): number {
  const pricing = ticketPricingHtml ?? "";
  const withCharges = amountsIn(plainText(pricing)).find((price) => isWithCharges(price, apiMax));
  const highest = isWritten(apiMax, pricing) ? apiMax : (withCharges ?? apiMax);
  return Math.max(highest, floor);
}

/**
 * Whether the page says that an event is free which has no price in the listing (#892). It has to say
 * nothing else: "Free entry for children" and "a complimentary drink" are of paid events.
 */
export function isFreeByPage(
  event: Pick<ScraperEvent, "price_min" | "price_max">,
  detail: SisticDetailResponse | undefined,
): boolean {
  const pricing = plainText(detail?.ticket_pricing ?? "").replace(FREE_ADMISSION_RE, "free");
  const isFree = /^\W*free\b\W*(?:by\s+registration)?\W*$/i.test(pricing);
  return !event.price_min && !event.price_max && isFree;
}

/**
 * The price floor that the detail page gives an event, or null to keep the figure of
 * the listing. The passes above, in the order they were added: each of the first three is asked
 * only when the ones before it kept that figure, and the fourth looks at what they end with. The
 * digest names an event whose figure stays because the fourth does not understand its page.
 */
export function sisticDetailPriceFloor(
  event: Pick<ScraperEvent, "source_id" | "source_url" | "price_min" | "price_max" | "is_free">,
  detail: SisticDetailResponse | undefined,
): number | null {
  const pricing = detail?.ticket_pricing;
  const min = event.price_min ?? null;
  const max = event.price_max ?? null;
  // A listing min_price "0" also parses to null but sets is_free (aaf1126,
  // Under 16s: Free). That free claim is not this pass's to overrule.
  if (min == null && event.is_free) return null;
  const floor =
    min == null
      ? floorWhenListingOmitsMin(pricing, max)
      : (publicPriceFloor(pricing, min, max) ??
        regularFloorOverPromotion(pricing, detail?.promotions?.length ?? 0, min, max) ??
        regularFloorOverDealTier(pricing, min, max));
  const lowest = floor ?? min;
  const ordinary = ordinaryFloor(pricing, lowest, max);
  if (ordinary !== "unclear") return ordinary ?? floor;
  recordStructureWarning({
    source: "sistic",
    selector: "lowest price for one adult",
    detail:
      `${event.source_id}: its page does not say that one adult can buy a ticket for its lowest price, ` +
      `S$${lowest}, nor what one costs, so the site keeps that price`,
    subject: event.source_id,
    url: event.source_url ?? undefined,
    kind: "unwritten",
  });
  return floor;
}
