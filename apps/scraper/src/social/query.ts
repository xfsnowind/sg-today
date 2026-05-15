import type { Event } from "@sg-today/types";
import type { SelectedEvent, ThemeConfig } from "./types.js";

const WELL_KNOWN_VENUES = new Set([
  "esplanade",
  "gardens by the bay",
  "national gallery",
  "artscience museum",
  "singapore zoo",
  "mandai",
  "sentosa",
  "national museum",
  "sports hub",
  "victoria theatre",
  "sands expo",
  "marina bay sands",
]);

// Signals that an event is likely to appeal to Chinese-speaking visitors
// (Xiaohongshu / mainland tourism audience). Conservative — false positives are
// fine because the base score already filters for image + venue quality.
const CN_FRIENDLY_KEYWORDS = [
  // K-pop / J-pop artists frequently tagged on Xiaohongshu
  "ive",
  "bts",
  "blackpink",
  "twice",
  "seventeen",
  "nct ",
  "exo",
  "newjeans",
  "itzy",
  "aespa",
  "stray kids",
  "riize",
  "zerobaseone",
  "le sserafim",
  "(g)i-dle",
  // Generic K-pop / world-tour markers
  "k-pop",
  "kpop",
  "world tour",
  // Chinese cultural keywords
  "penjing",
  "calligraphy",
  "tea ceremony",
  "chinese opera",
  "lion dance",
  "dim sum",
  "mooncake",
];
const CJK_RE = /[一-鿿㐀-䶿]/;

function chineseFriendlyBonus(event: Event): number {
  const title = event.title ?? "";
  if (CJK_RE.test(title)) return 2;
  const lower = title.toLowerCase();
  if (CN_FRIENDLY_KEYWORDS.some((k) => lower.includes(k))) return 2;
  return 0;
}

export type ValueBias = "free" | "value" | "balanced";
export type Audience = "general" | "cn";

export function scoreEvent(
  event: Event,
  bias: ValueBias = "free",
  audience: Audience = "general",
): number {
  let score = 0;
  if (event.image_url) score += 3;

  const venueLower = event.venue?.name?.toLowerCase() ?? "";
  const signature = !!venueLower && [...WELL_KNOWN_VENUES].some((v) => venueLower.includes(v));

  // Free events are a SOFT signal across every bias — never a hard filter, and
  // never a target count. The bias controls the relative weight only.
  //   "free"     — free is a mild lead signal (+1). The boost is intentionally
  //                small so paid marquee picks at signature venues regularly
  //                outscore generic free events. Used by `weekend-essentials`.
  //   "balanced" — free is a tie-breaker (+1). Paid + free events compete fairly.
  //   "value"    — free is weakly de-prioritised vs. paid marquee events,
  //                but never excluded.
  if (bias === "free") {
    if (event.is_free) score += 1;
    if (signature) score += 1;
  } else if (bias === "value") {
    if (event.is_free) score += 0;
    if (!event.is_free && event.price_min != null) {
      if (event.price_min >= 80) score += 3;
      else if (event.price_min >= 30) score += 2;
      else score += 1;
    }
    if (signature) score += 3;
  } else {
    // balanced
    if (event.is_free) score += 1;
    if (signature) score += 1;
  }

  // Audience bonus is orthogonal to bias — it stacks on whatever the base
  // value bias produced. "cn" boosts events that read as marquee picks for
  // Xiaohongshu / mainland tourism viewers.
  if (audience === "cn") score += chineseFriendlyBonus(event);

  return score;
}

export function selectEvents(
  events: Event[],
  maxEvents: number,
  bias: ValueBias = "free",
  audience: Audience = "general",
): Event[] {
  const active = events.filter((e) => !e.is_sold_out && e.status === "active" && e.image_url);
  const scored = active.map((e) => ({ event: e, score: scoreEvent(e, bias, audience) }));
  scored.sort((a, b) => b.score - a.score);

  const selected: Event[] = [];
  const categoryCounts = new Map<string, number>();

  for (const { event } of scored) {
    if (selected.length >= maxEvents) break;
    const cat = event.category[0] ?? "others";
    const count = categoryCounts.get(cat) ?? 0;
    if (count >= 2) continue;
    categoryCounts.set(cat, count + 1);
    selected.push(event);
  }

  // If category diversity limited us, fill remaining slots ignoring diversity
  if (selected.length < maxEvents) {
    const selectedIds = new Set(selected.map((e) => e.id));
    for (const { event } of scored) {
      if (selected.length >= maxEvents) break;
      if (!selectedIds.has(event.id)) {
        selected.push(event);
      }
    }
  }

  return selected;
}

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

export function formatEventPrice(
  isFree: boolean,
  priceMin: number | null,
  priceMax: number | null,
): string {
  if (isFree || (priceMin == null && priceMax == null)) return "Free";
  if (priceMin != null && priceMax != null && priceMin !== priceMax) {
    return `$${priceMin}–$${priceMax}`;
  }
  if (priceMin != null) return `$${priceMin}`;
  return "Free";
}

// Source-aware venue extraction from event.description.
// Many scrapers don't populate venues table (events.venue_id is NULL) but
// some encode the venue inside `description` in a recognisable shape. This
// is social-only — we don't propagate back to the DB.
//
// Rules (all conservative — return null on doubt, falls back to "Singapore"):
//   - sistic: description is a short address-like line (≤ 100 chars), used as-is
//   - sportshub: description ends with " (Venue Name)" — capture the parens
//   - onepa: description ends with " (Venue CC)" — same shape as sportshub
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
    price: formatEventPrice(event.is_free, event.price_min, event.price_max),
    category: event.category,
    source_url: event.source_url ?? "",
    image_url: event.image_url,
    is_free: event.is_free,
  };
}

export async function queryEvents(
  theme: ThemeConfig,
  maxEvents: number,
  audience: Audience = "general",
  options: { enrichImages?: boolean } = {},
): Promise<{ events: Event[]; dateRange: string }> {
  const { enrichImages = true } = options;
  // Lazy import to avoid top-level Supabase init (env vars needed at runtime, not test time)
  const { supabase } = await import("../lib/supabase.js");

  // Query events directly from Supabase (scraper doesn't have supabase-client package)
  let q = supabase
    .from("events")
    .select("*, venue:venues(*)")
    .eq("status", "active")
    .order("start_time", { ascending: true })
    .limit(200);

  // Date filter: compute SGT date range. SIMULATE_DATE env var overrides
  // "today" so we can pre-generate posts for future schedule slots
  // (e.g. Monday's week-preview content rendered the prior Sunday) without
  // shipping a fake-clock dependency. Format: YYYY-MM-DD (SGT-anchored).
  const simulate = process.env.SIMULATE_DATE;
  const now = simulate ? new Date(`${simulate}T12:00:00+08:00`) : new Date();
  const sgtDateStr = now.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
  const sod = new Date(sgtDateStr + "T00:00:00+08:00");
  const sgtDow = new Date(sgtDateStr + "T12:00:00+08:00").getUTCDay();

  let start: Date;
  let end: Date;

  switch (theme.dateFilter) {
    case "weekend": {
      if (sgtDow === 0) {
        start = sod;
        end = new Date(sod);
        end.setDate(end.getDate() + 1);
      } else if (sgtDow === 6) {
        start = sod;
        end = new Date(sod);
        end.setDate(end.getDate() + 2);
      } else {
        const daysToSat = 6 - sgtDow;
        start = new Date(sod);
        start.setDate(start.getDate() + daysToSat);
        end = new Date(start);
        end.setDate(end.getDate() + 2);
      }
      break;
    }
    case "week": {
      const daysSinceMon = (sgtDow - 1 + 7) % 7;
      start = new Date(sod);
      start.setDate(start.getDate() - daysSinceMon);
      end = new Date(start);
      end.setDate(end.getDate() + 7);
      break;
    }
    case "next-week": {
      const daysSinceMon = (sgtDow - 1 + 7) % 7;
      const thisMon = new Date(sod);
      thisMon.setDate(thisMon.getDate() - daysSinceMon);
      start = new Date(thisMon);
      start.setDate(start.getDate() + 7);
      end = new Date(start);
      end.setDate(end.getDate() + 7);
      break;
    }
    default: {
      start = sod;
      end = new Date(sod);
      end.setDate(end.getDate() + 1);
    }
  }

  q = q.gte("start_time", start.toISOString()).lt("start_time", end.toISOString());

  if (theme.categoryFilter !== "all") {
    if (theme.categoryFilter === "free") {
      q = q.or("is_free.eq.true,and(price_min.is.null,price_max.is.null)");
    } else {
      q = q.contains("category", [theme.categoryFilter]);
    }
  }

  const { data, error } = await q;
  if (error) throw error;

  const selected = selectEvents(
    (data ?? []) as Event[],
    maxEvents,
    theme.valueBias ?? "free",
    audience,
  );

  // Compute date range string from the events
  let dateRange = "";
  if (selected.length > 0) {
    const dates = selected.map((e) =>
      new Date(e.start_time).toLocaleDateString("en-SG", {
        day: "numeric",
        month: "short",
        timeZone: "Asia/Singapore",
      }),
    );
    const unique = [...new Set(dates)];
    dateRange =
      unique.length <= 2 ? unique.join(" — ") : `${unique[0]} — ${unique[unique.length - 1]}`;
  }

  // Enrich each selected event's image_url by fetching the source detail page
  // and pulling the higher-resolution hero (sistic / eventbrite). On any
  // failure we keep the original image_url. Skipped via { enrichImages: false }
  // for unit tests that must not hit the network.
  if (enrichImages && selected.length > 0) {
    const { resolveBestImage } = await import("./image-enricher.js");
    const enriched = await Promise.all(
      selected.map((e) => resolveBestImage(e.source, e.source_url, e.image_url)),
    );
    selected.forEach((e, i) => {
      const url = enriched[i];
      if (url) e.image_url = url;
    });
  }

  return { events: selected, dateRange };
}
