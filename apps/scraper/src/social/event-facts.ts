// Derived, renderer-safe facts about a picked event.
//
// Phase A attaches these to /tmp/{platform}-{theme}.json so the twelve parallel
// Phase B renderers read one resolved answer instead of each deriving its own.
// Every function here exists because the same defect class reached the rendered
// pixels and then cost one fix agent per renderer to undo.

import { paidBesideFree, type Event } from "@sg-today/types";
import type { SelectedEvent } from "./types.js";

/** What a slide may print for price, and whether the free claim is licensed. */
export type PriceFact = {
  kind: "free" | "paid" | "unknown";
  /** Print verbatim. Empty for "unknown" — the caller prints its own fallback. */
  text: string;
};

const FREE_TEXT = /^(free|免费|免費|\$?0(\.00)?|no charge|gratis)$/i;
/** A price string only counts as a price if it actually quotes a number. */
const HAS_AMOUNT = /\d/;

/**
 * Resolve `price` against `is_free`. **A free claim requires both to agree.**
 *
 * Either field alone is untrustworthy: one event arrived with `price: "Free"`
 * and `is_free: false` and a slide printed 免费 on a paid stadium tour. So
 * disagreement — in either direction — degrades to "unknown", and the caller
 * prints 详情见官网 / "See Official Page" rather than a number or a claim.
 *
 * "Free – $19" is no free claim but a paid price: the event has both tickets (#869). The text is
 * in the language of the post, so that no slide has to translate it.
 */
export function priceFact(
  e: { price?: string | null; is_free?: boolean },
  language: "en" | "zh" = "en",
): PriceFact {
  const raw = (e.price ?? "").trim();
  const isFree = e.is_free === true;
  const looksFree = raw !== "" && FREE_TEXT.test(raw);
  const text =
    language === "zh" ? raw.replace(/^free\b/i, "免费").replace(/^up to\b/i, "不超过") : raw;

  if (isFree && looksFree) return { kind: "free", text };
  if (isFree || looksFree) return { kind: "unknown", text: "" }; // the fields disagree
  if (raw !== "" && HAS_AMOUNT.test(raw)) return { kind: "paid", text };
  return { kind: "unknown", text: "" };
}

// ─────────────────────────────────────────────────────────────────────────────
// Non-Singapore events
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Foreign place tokens that appear in a VENUE name. Overseas resale listings
 * reach the SISTIC feed (`axs-` ids) carrying their real venue.
 *
 * ADD freely. Do NOT extend this to titles: for the live-music theme, Japanese
 * and Korean acts playing Singapore are the norm, so a title match would drop
 * real events — "YOASOBI Asia Tour" at Singapore Indoor Stadium is exactly the
 * kind of pick the theme exists for.
 */
const FOREIGN_VENUE_TOKENS = [
  "yokohama",
  "tokyo",
  "osaka",
  "nagoya",
  "saitama",
  "fukuoka",
  "sapporo",
  "kyoto",
  "seoul",
  "busan",
  "incheon",
  "taipei",
  "kaohsiung",
  "hong kong",
  "macau",
  "shanghai",
  "beijing",
  "guangzhou",
  "shenzhen",
  "chengdu",
  "bangkok",
  "jakarta",
  "surabaya",
  "manila",
  "kuala lumpur",
  "johor",
  "penang",
  "genting",
  "hanoi",
  "ho chi minh",
  "phnom penh",
  "sydney",
  "melbourne",
  "brisbane",
  "perth",
  "auckland",
  "mumbai",
  "delhi",
  "bengaluru",
  "dubai",
  "london",
  "paris",
  "berlin",
  "new york",
  "los angeles",
  "san francisco",
  "seattle",
  // Foreign halls whose names carry no city. "Ciputra Artpreneur Theater" is
  // Jakarta (UNDERTALE Symphony, SISTIC, 2026-09-28 live-music).
  "ciputra",
];

/**
 * A title that ENDS in a separator + foreign city — "… I Seattle", "… | Jakarta",
 * "… - Kuala Lumpur". Consulted ONLY when the venue is unknown: there the
 * trailing label is the listing's location, and an act name ("Tokyo Ska
 * Paradise") never takes this shape. A known venue always wins.
 */
const TRAILING_FOREIGN_LABEL = new RegExp(
  `(?:\\s(?:[|@\\-–—]|I)\\s+|\\|\\s*)(?:${FOREIGN_VENUE_TOKENS.join("|")})\\s*$`,
  "i",
);

/** The venue as it reaches this module: a joined `venues` row, or a flat string. */
type VenueLike = string | { name?: string | null } | null | undefined;

function venueName(v: VenueLike): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") return v.name ?? "";
  return "";
}

/**
 * `name` if it reads like a venue rather than a sentence about one, else null.
 *
 * Only the loose sistic path needs this: its extractor returns the description's
 * whole first line, so a blurb and an address are indistinguishable by length.
 * Two things separate them — a blurb opens with a lead-in preposition ("Direct
 * from Hong Kong…", "Live from Seoul…") and a blurb reads as prose, while a
 * venue line is a name. Rejecting on the lead-in keeps the real venue lines
 * ("Yokohama Red Brick Park – Special Outdoor Stage") intact, and a rejection
 * here means "unknown venue", which KEEPS the event — the safe direction.
 */
function looksLikeVenue(name: string | null): string | null {
  if (name === null) return null;
  const t = name.trim();
  if (t === "") return null;
  // A lead-in phrase: the line is describing the act's origin, not the venue.
  if (/^(direct|straight|live|fresh|hot|back|all the way|in person)\b[^,]*\bfrom\b/i.test(t)) {
    return null;
  }
  // A comma-joined clause with a verb-ish tail is prose, not a name.
  if (/,\s*(a|an|the|for|with|plus|and)\b/i.test(t)) return null;
  return t;
}

/**
 * True when the venue names a place outside Singapore. **Venue only** — see
 * `FOREIGN_VENUE_TOKENS` for why the title must not be consulted.
 *
 * Accepts both shapes on purpose: `narrowCandidates` filters raw `Event`s,
 * where `venue` is the joined `venues` row, while anything downstream of
 * `toSelectedEvent` holds a flat string. Reading only one shape makes the
 * filter compare against "[object Object]" and match nothing.
 *
 * An event with no venue is KEPT. Many scrapers leave `venue_id` null and the
 * venue is only recovered from the description later, so absence here means
 * "not known yet", not "not in Singapore".
 */
export function isNonSingapore(e: {
  venue?: VenueLike;
  title?: string | null;
  source?: string | null;
  description?: string | null;
}): boolean {
  // The `venues` join is null on plenty of SISTIC rows, and `toSelectedEvent`
  // only recovers the real venue further downstream, from the description. So
  // reading the join alone answered "no venue → keep" and shipped a
  // Japan-domestic show (Yokohama Red Brick Park, 2026-09-24 live-music).
  // Fall back to the same venue EXTRACTOR the downstream path uses, then
  // require its answer to READ like a place — never a free-text scan of the
  // description, which would drop a real Singapore gig whose blurb happens to
  // mention Tokyo.
  const joined = venueName(e.venue);
  const resolved =
    joined ||
    // The extractor is deliberately loose for sistic — ANY first line under 120
    // chars with no sentence-ending punctuation is taken as a venue — because
    // downstream it only needs a display string. Here a false positive DROPS a
    // real event, so the string must also read like a place: a one-line
    // marketing blurb ("Direct from Hong Kong, a one-night-only show") named a
    // foreign city and cost us a local gig.
    (looksLikeVenue(extractVenueFromDescription(e.source, e.description)) ?? "") ||
    "";
  const v = resolved.toLowerCase();
  if (v.trim() === "") {
    // Unknown venue: keep it, do not guess — unless the title itself ends in
    // an explicit foreign-city label (see TRAILING_FOREIGN_LABEL).
    return TRAILING_FOREIGN_LABEL.test((e.title ?? "").trim());
  }
  if (v.includes("singapore")) return false;
  return FOREIGN_VENUE_TOKENS.some((t) => v.includes(t));
}

// ─────────────────────────────────────────────────────────────────────────────
// Venue names in Chinese
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Singapore place names and venue-type words in Chinese.
 *
 * A lookup rather than free-hand translation because free-hand got it wrong
 * three times in one run, and one of the "corrections" was itself wrong. ADD
 * entries freely; do not rewrite an existing one without checking the official
 * Chinese name (LTA / NLB / the venue's own site).
 */
export const VENUE_ZH: Record<string, string> = {
  // Towns and planning areas. Longest match wins, so "Geylang East" must be
  // present alongside "Geylang".
  "Geylang East": "芽笼东",
  "Geylang Serai": "芽笼士乃",
  Geylang: "芽笼",
  "Pasir Ris": "巴西立",
  Woodlands: "兀兰",
  "Ang Mo Kio": "宏茂桥",
  "Toa Payoh": "大巴窑",
  "Bukit Panjang": "武吉班让",
  "Bukit Merah": "红山",
  "Bukit Batok": "武吉巴督",
  "Bukit Timah": "武吉知马",
  "Choa Chu Kang": "蔡厝港",
  "Jurong East": "裕廊东",
  "Jurong West": "裕廊西",
  Jurong: "裕廊",
  Tampines: "淡滨尼",
  Bedok: "勿洛",
  Bishan: "碧山",
  Yishun: "义顺",
  Sengkang: "盛港",
  Punggol: "榜鹅",
  Hougang: "后港",
  Clementi: "金文泰",
  Queenstown: "女皇镇",
  Serangoon: "实龙岗",
  Sembawang: "三巴旺",
  Kallang: "加冷",
  "Marine Parade": "马林百列",
  "Marina Bay": "滨海湾",
  Changi: "樟宜",
  Katong: "加东",
  Chinatown: "牛车水",
  "Little India": "小印度",
  Bugis: "武吉士",
  Orchard: "乌节",
  Novena: "诺维娜",
  "Tiong Bahru": "中峇鲁",
  "Paya Lebar": "巴耶利峇",
  Kovan: "高文",
  Tanjong: "丹戎",
  Harbourfront: "港湾",
  // Whole venue names. A venue-type token alone half-translates a proper name
  // ("Singapore 室内体育馆", "National 图书馆 Building" shipped 2026-10-02), so a
  // name whose Chinese form is established goes in whole — being longer than
  // any token inside it, it wins the scan.
  "Singapore Indoor Stadium": "新加坡室内体育馆",
  "National Library Building": "国家图书馆大厦",
  "Victoria Theatre": "维多利亚剧院",
  "Victoria Concert Hall": "维多利亚音乐厅",
  // Audited `translation` facts, 2026-11-15..21 batch ("Capitol 剧院" shipped).
  "Capitol Theatre": "首都戏院",
  "LASALLE College of the Arts": "拉萨尔艺术学院",
  "University Cultural Centre": "大学文化中心",
  "Singapore Expo": "新加坡博览中心",
  "Central Library": "中央图书馆",
  "Singapore Botanic Gardens": "新加坡植物园",
  "National Stadium": "国家体育场",
  "Singapore Chinese Cultural Centre": "新加坡华族文化中心",
  // Audited `translation` facts, 2026-12-06..12 batch.
  "National Gallery Singapore": "新加坡国家美术馆",
  "Marina Bay Sands": "滨海湾金沙",
  "Hard Rock Cafe Singapore": "新加坡硬石餐厅",
  "Clarke Quay": "克拉码头",
  "Flower Dome": "花穹",
  // Audited `translation` facts, 2026-12-13..19 batch.
  "Lee Kong Chian Reference Library": "李光前参考图书馆",
  "Plaza Singapura": "狮城大厦",
  "Raffles Place": "莱佛士坊",
  "Asian Civilisations Museum": "亚洲文明博物馆",
  "The Star Performing Arts Centre": "星宇表演艺术中心",
  "Shaw Centre": "邵氏中心",
  "Resorts World Sentosa": "圣淘沙名胜世界",
  "Resorts World Convention Centre": "名胜世界会议中心",
  "Palawan Beach": "巴拉湾海滩",
  "Nanyang Neighbourhood Police Centre": "南洋邻里警署",
  // No audited Chinese name: kept whole so the "Library" token below cannot
  // half-translate it ("Central Arts 图书馆", 2026-12-13..19 batch).
  "Central Arts Library": "Central Arts Library",
  // Venue-type words. Longer phrases first for the same reason.
  "Regional Library": "区域图书馆",
  "Public Library": "公共图书馆",
  "Indoor Stadium": "室内体育馆",
  "Community Club": "民众俱乐部",
  "Community Centre": "社区中心",
  "Concert Hall": "音乐厅",
  "National Gallery": "国家美术馆",
  "National Museum": "国家博物馆",
  "Botanic Gardens": "植物园",
  "Gardens by the Bay": "滨海湾花园",
  "Science Centre": "科学馆",
  "Art Museum": "美术馆",
  Esplanade: "滨海艺术中心",
  Library: "图书馆",
  Stadium: "体育场",
  Theatre: "剧院",
  Museum: "博物馆",
};

// Longest key first so "Geylang East" wins over "Geylang" and "Regional
// Library" over "Library". Computed once, not per call.
const VENUE_ZH_KEYS = Object.keys(VENUE_ZH).sort((a, b) => b.length - a.length);

/**
 * Replace every known English place / venue-type token with its Chinese name,
 * leaving anything unknown exactly as it was.
 *
 * Leaving a name in English is the correct outcome for an unlisted venue — an
 * invented translation reads as authoritative and is how 加冷东 shipped for
 * Geylang East.
 */
export function localizeVenueZh(venue: string): string {
  if (!venue) return venue;
  let out = "";
  let i = 0;
  outer: while (i < venue.length) {
    for (const k of VENUE_ZH_KEYS) {
      if (venue.startsWith(k, i)) {
        out += VENUE_ZH[k];
        i += k.length;
        continue outer;
      }
    }
    out += venue[i];
    i += 1;
  }
  // Token substitution leaves the spaces that separated English words; a
  // Chinese string does not want them.
  return out.replace(/(?<=[一-鿿])\s+(?=[一-鿿])/g, "");
}

// ─────────────────────────────────────────────────────────────────────────────
// The strings a slide prints for a stored event
// ─────────────────────────────────────────────────────────────────────────────

export function formatEventTime(isoTime: string): string {
  const d = new Date(isoTime);
  const day = d.toLocaleDateString("en-SG", { weekday: "short", timeZone: "Asia/Singapore" });
  const time = d.toLocaleTimeString("en-SG", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Singapore",
  });
  return `${day}, ${time}`;
}

/**
 * Prefix for a non-SGD amount. A bare "$" reads as SGD to a Singapore
 * audience: the 2026-10-06 tech posts printed "$9–$53" for an Eventbrite
 * event priced in USD. SGD and a missing currency keep the bare "$".
 */
const CURRENCY_PREFIX: Record<string, string> = { USD: "US$", AUD: "A$" };
export function currencyPrefix(currency: string | null | undefined): string {
  const code = (currency ?? "").trim().toUpperCase();
  if (code === "" || code === "SGD") return "$";
  return CURRENCY_PREFIX[code] ?? `${code} `;
}

export function formatEventPrice(
  isFree: boolean,
  priceMin: number | null,
  priceMax: number | null,
  currency?: string | null,
  source = "",
): string {
  const $ = currencyPrefix(currency);
  // "$52.2" read as a typo on the 2026-10-07 family posts; cents get two digits.
  const amt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
  if (isFree) return "Free";
  if (priceMin == null) return priceMax == null ? "Free" : `Up to ${$}${amt(priceMax)}`;
  const paidPrice = paidBesideFree({
    source,
    is_free: isFree,
    price_min: priceMin,
    price_max: priceMax,
  });
  if (paidPrice !== null) return `Free – ${$}${amt(paidPrice)}`;
  if (priceMax != null && priceMin !== priceMax) {
    return `${$}${amt(priceMin)}–${$}${amt(priceMax)}`;
  }
  return `${$}${amt(priceMin)}`;
}

// Source-aware venue extraction from event.description.
// Many scrapers don't populate venues table (events.venue_id is NULL) but
// some encode the venue inside `description` in a recognisable shape. This
// is social-only — we don't propagate back to the DB.
//
// Rules (all conservative — return null on doubt, falls back to "Singapore"):
//   - sistic: description is a short address-like line (≤ 100 chars), used as-is
//   - sportshub: description ends with " (Venue Name)" — capture the parens
//   - onepa: description ends with " (Venue CC)" — same shape as sportshub —
//     or is only "📍 Room (Venue CC)" when the event has no summary
//   - nlb: description starts with "📍 Venue Name —"
//   - eventbrite / esplanade / natgallery / gbtb: description is prose; skip
export function extractVenueFromDescription(
  source: string | null | undefined,
  description: string | null | undefined,
): string | null {
  if (!description) return null;
  const desc = description.trim();
  if (!desc) return null;

  if (source === "sistic") {
    // Heuristic: a single short line (no period-ending sentence) → it's a place.
    const firstLine = desc.split(/\r?\n/)[0]!.trim();
    if (firstLine.length > 0 && firstLine.length <= 120 && !/[.!?]\s/.test(firstLine)) {
      return firstLine;
    }
    return null;
  }

  if (source === "onepa") {
    const m = desc.match(/^📍\s*(\S.*)$/u);
    if (m) return m[1]!;
  }

  if (source === "sportshub" || source === "onepa") {
    // Last "(...)" near the end of the description.
    const m = desc.match(/\(([^()]{3,80})\)\s*$/);
    if (m) return m[1]!.trim();
    return null;
  }

  if (source === "nlb") {
    // "📍 Venue Name — rest of description"
    const m = desc.match(/^📍\s*([^—\-\n]{3,120})\s*[—\-]/u);
    if (m) return m[1]!.trim();
    return null;
  }

  return null;
}

// Placeholder strings the scrapers occasionally write into events.venue
// when the upstream source had no real value. Treat them the same as a
// missing venue so layouts render the slide cleanly instead of stamping
// "@ N/A" / "@ TBD" onto the page.
const VENUE_PLACEHOLDERS = new Set(["n/a", "tbd", "tba", "tbc", "unknown", "none", "-", "—"]);

function cleanVenue(v: string | null | undefined): string {
  if (!v) return "";
  const trimmed = v.trim();
  if (!trimmed) return "";
  if (VENUE_PLACEHOLDERS.has(trimmed.toLowerCase())) return "";
  return trimmed;
}

export function toSelectedEvent(event: Event): SelectedEvent {
  const venueFromTable = event.venue?.name ?? null;
  const venueFromDescription = venueFromTable
    ? null
    : extractVenueFromDescription(event.source, event.description);
  return {
    title: event.title,
    // Empty string when no venue can be extracted (or the scraped value is
    // a placeholder like "N/A" / "TBD"). Was "Singapore", which every
    // layout rendered as a generic "@ Singapore" stamp underneath events
    // that already had Singapore everywhere on the slide. Layouts skip
    // the venue render when this is empty.
    venue: cleanVenue(venueFromTable) || cleanVenue(venueFromDescription) || "",
    time: formatEventTime(event.start_time),
    start_time: event.start_time,
    price: formatEventPrice(
      event.is_free,
      event.price_min,
      event.price_max,
      event.currency,
      event.source,
    ),
    category: event.category,
    source_url: event.source_url ?? "",
    image_url: event.image_url,
    is_free: event.is_free,
  };
}
