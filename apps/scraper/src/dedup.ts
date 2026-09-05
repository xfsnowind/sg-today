import { supabase } from "./lib/supabase.js";
import { areDuplicates, canonicalUrl } from "./lib/dedup-utils.js";

// Source priority — higher index = higher priority (keep this one when duplicating).
//
// Rule: canonical organiser / venue source > visitsg syndicator.
// visitsg (STB) aggregates events surfaced from venues; whenever the same row
// is published by the venue's own canonical source, the canonical row wins
// because it has richer / more accurate metadata (real start_time, ticket-tier
// price ranges, structured occurrences). The 2026-06-20 audit captured two
// concrete natgallery vs visitsg matches via the same canonical URL where
// visitsg was still winning — this ordering closes that gap.
//
// activesg / onepa / nparks stay below visitsg because they tend to surface
// only when STB doesn't, so cross-overlap is rare and the visitsg row often
// carries a curated description we'd rather keep. Revisit if real-world data
// surfaces overlaps where the canonical source is clearly better.
const SOURCE_PRIORITY: string[] = [
  "activesg",
  "onepa",
  "nparks",
  "visitsg",
  "sentosa",
  "mandai",
  "natgallery",
  "esplanade",
  "heritage-museum",
  "heritage-fest",
  "gbtb",
  "sportshub",
  "nlb",
  "meetup",
  "eventbrite",
  "luma",
  "sistic",
];

export function sourcePriority(source: string): number {
  return SOURCE_PRIORITY.indexOf(source);
}

interface ActiveEvent {
  id: string;
  title: string;
  source: string;
  start_time: string;
  status: string;
  source_url: string | null;
  /**
   * Maintained by the `events_updated_at` BEFORE UPDATE trigger
   * (initial_schema.sql:80), NOT by scraper code. Every upsert is
   * ON CONFLICT DO UPDATE, so this advances whenever the source re-lists a
   * row — which makes it the only column that answers "is this slug still
   * live?". Nullable because the column has a default, not a NOT NULL.
   */
  updated_at: string | null;
}

/**
 * Rows written by the same scrape differ by milliseconds, so `updated_at`
 * cannot rank them; only a gap this wide means one side genuinely stopped
 * being re-listed while the other kept being touched. Below it, the caller
 * keeps the original keep-first rule rather than inventing a winner.
 */
const KEEPER_STALENESS_GAP_MS = 24 * 60 * 60 * 1000;

/**
 * The row the source appears to have abandoned, or null when the timestamps
 * cannot tell them apart (missing value, or less than a day apart).
 */
export function staleOfPair<T extends { updated_at: string | null }>(a: T, b: T): T | null {
  const at = a.updated_at ? Date.parse(a.updated_at) : NaN;
  const bt = b.updated_at ? Date.parse(b.updated_at) : NaN;
  if (Number.isNaN(at) || Number.isNaN(bt)) return null;
  if (Math.abs(at - bt) < KEEPER_STALENESS_GAP_MS) return null;
  return at < bt ? a : b;
}

/** Extract date string (YYYY-MM-DD) from ISO timestamp */
export function dateKey(isoTime: string): string {
  return isoTime.slice(0, 10);
}

export async function dedup(): Promise<void> {
  console.log("[dedup] Starting cross-source deduplication...");

  // Revive previously-marked duplicates before recomputing. dedup is otherwise
  // sticky-forever: a row marked `status='duplicate'` is excluded from every
  // future run (the fetch below filters `.neq("status","duplicate")`) and
  // upsertEvents never resets it — so once the keeper delists, the still-valid
  // duplicate stays hidden from the site permanently. Reset all duplicates to
  // active up front and let this run re-decide from scratch. Best-effort: on
  // error we log and continue (degrades to the previous, non-reviving path).
  const { error: reviveError } = await supabase
    .from("events")
    .update({ status: "active" })
    .eq("status", "duplicate");
  if (reviveError) {
    console.error(`[dedup] Failed to revive duplicates (continuing): ${reviveError.message}`);
  }

  // Fetch all active (non-duplicate) events, PAGED.
  //
  // This read MUST page. Un-paged, PostgREST clamped it at `db-max-rows` (1000)
  // and silently dropped the rest: measured on prod 2026-08-17, 1,000 of 11,743
  // eligible rows: 91.5% of the catalogue never entered dedup. Because the query
  // orders by `start_time` ascending the cut landed on 2026-05-10, so every event
  // after that date was invisible — a same-day, same-title meetup/eventbrite pair
  // ("Mindstone Singapore August AI Meetup") rendered twice on the site while
  // `areDuplicates` returned true for it, because the pair was never compared.
  // The run log gave no hint; "Done — 56 duplicates marked" reads healthy while
  // scanning 8.5% of the data.
  //
  // Exhaustion is driven by the exact `count`, never page fullness — a
  // full-but-clamped page is indistinguishable from a short final page, which is
  // the same trap already documented for `fetchAllPages`, `loadCategoryKeywords`
  // and the three admin list pages. The offset advances by rows ACTUALLY
  // collected so a server clamping below PAGE_SIZE cannot skip a window.
  const PAGE_SIZE = 1000;
  const events: ActiveEvent[] = [];
  for (;;) {
    const { data, error, count } = await supabase
      .from("events")
      .select("id, title, source, start_time, status, source_url, updated_at", { count: "exact" })
      .neq("status", "duplicate")
      .order("start_time", { ascending: true })
      .range(events.length, events.length + PAGE_SIZE - 1);

    if (error) {
      console.error(`[dedup] Failed to fetch events: ${error.message}`);
      return;
    }
    // An empty page ends the walk even when `count` disagrees (concurrent
    // deletes would otherwise spin here).
    if (!data || data.length === 0) break;
    events.push(...(data as ActiveEvent[]));
    if (events.length >= (count ?? 0)) break;
  }

  if (events.length === 0) {
    console.log("[dedup] No events to deduplicate");
    return;
  }
  console.log(`[dedup] Fetched ${events.length} non-duplicate events`);

  // Only active rows participate in dedup. The fetch above uses
  // `.neq("status","duplicate")`, which also pulls in `cancelled` / `inactive`
  // rows (e.g. a 404'd eventbrite event, or a purged past row). Left in the
  // pool, a stale higher-priority `cancelled` row could win keeper selection
  // (which ranks by sourcePriority only) and bury a still-valid `active` row
  // from a lower-priority source as a duplicate (M5). Revived duplicates were
  // just reset to `active` above, so they are correctly included here.
  const activeEvents = events.filter((ev) => ev.status === "active");

  const toMark: string[] = []; // ids to mark as duplicate

  // Pass 1 (global) — same canonical URL across sources, regardless of date.
  // The strongest duplicate signal must not be fenced by the start-date
  // buckets below: syndicators routinely disagree with the canonical source
  // on a long-runner's opening day, and even "the same SGT day" splits into
  // two adjacent UTC dateKey buckets when one source stores SGT midnight
  // (= 16:00 UTC the day before) and the other UTC midnight — the 2026-07-07
  // Pango-pup mandai/visitsg pair on /exhibitions. Same-source rows are left
  // alone here: those are a scraper-side concern (UNIQUE(source, source_id),
  // venue-suffix pass) and folding them on URL alone would eat genuine
  // multi-session series pages.
  const byCanonUrl = new Map<string, ActiveEvent[]>();
  for (const ev of activeEvents) {
    const canon = canonicalUrl(ev.source_url);
    if (!canon) continue;
    if (!byCanonUrl.has(canon)) byCanonUrl.set(canon, []);
    byCanonUrl.get(canon)!.push(ev);
  }
  for (const [canon, group] of byCanonUrl) {
    if (group.length < 2) continue;
    if (!group.some((ev) => ev.source !== group[0].source)) continue; // all same source
    // Keep the highest-priority row (first wins on ties — the list is
    // start_time-ordered, so the earliest listing survives).
    let keeper = group[0];
    for (const ev of group) {
      if (sourcePriority(ev.source) > sourcePriority(keeper.source)) keeper = ev;
    }
    for (const ev of group) {
      if (ev.id === keeper.id || ev.source === keeper.source) continue;
      console.log(
        `[dedup] Duplicate (same canonical url ${canon}): "${keeper.title}" (${keeper.source}) ≈ "${ev.title}" (${ev.source}) — marking ${ev.source}/${ev.id}`,
      );
      toMark.push(ev.id);
    }
  }

  // Group events by date
  const byDate = new Map<string, ActiveEvent[]>();
  for (const ev of activeEvents) {
    const key = dateKey(ev.start_time);
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key)!.push(ev);
  }

  for (const [date, group] of byDate) {
    if (group.length < 2) continue;

    // Compare every pair in the same date group
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];

        // For same-source: dedup venue-suffix variants OR same-time near-duplicates
        // e.g. "Workshop @ Tampines" vs "Workshop @ Novena" (multi-venue series),
        // or organizer-republished listings at the exact same start_time with
        // near-identical titles (e.g. "Painting with Watercolour" vs
        // "Painting w. Watercolour"). Same start_time rules out genuine
        // multi-session series, which is what the venue-suffix path covers.
        if (a.source === b.source) {
          const stripVenue = (t: string) =>
            t
              .replace(/\s*[@]\s*.+$/, "")
              .replace(/\s+at\s+\w.+$/i, "")
              .trim()
              .toLowerCase();
          const sa = stripVenue(a.title);
          const sb = stripVenue(b.title);
          const venueVariant = sa.length >= 15 && sa === sb;
          const sameTimeFuzzy = a.start_time === b.start_time && areDuplicates(a.title, b.title);
          if (!venueVariant && !sameTimeFuzzy) continue;
          // Keep the row the SOURCE still lists, not the one that sorts first.
          //
          // `start_time` order says nothing about which upstream slug is alive.
          // Measured 2026-09-05 across all 13,246 active rows: of the 18
          // same-source venue-variant pairs, the old "keep first" rule chose
          // the staler row 18 times out of 18 — no agreements, no ties. The
          // failure is systematic, not occasional, because `UNIQUE(source,
          // source_id)` treats an upstream slug as a permanent identity: when
          // a CMS regenerates slugs (onepa went "10710480" →
          // "PA-Event-10710480") the upsert INSERTS a new row and never
          // touches the old one, which keeps `status:"active"` and a future
          // `start_time` and so stays on the site with its image, date and
          // price frozen at the rename. Keeping it also retires the row the
          // scraper can still update — the strictly worse of the two.
          //
          // Same signal and same question as `abandoned-rows.ts:127`.
          const stale = staleOfPair(a, b);
          const loser = stale ?? b; // no usable signal → pre-#60 keep-first
          const winner = loser.id === a.id ? b : a;
          console.log(
            `[dedup] Same-source ${venueVariant ? "series" : "republish"} on ${date}: "${a.title}" ≈ "${b.title}" — keeping ${
              stale ? `freshest (${winner.source}/${winner.id})` : "first"
            }`,
          );
          toMark.push(loser.id);
          continue;
        }

        // Skip if either is already queued for marking
        if (toMark.includes(a.id) || toMark.includes(b.id)) continue;

        // Cross-source: same canonical URL (after stripping utm_*/fbclid/etc.)
        // is the strongest signal. Two sources can publish the same event
        // under wildly different titles ("Tulipmania at Gardens by the Bay"
        // vs "Tulipmania 2026") that defeat title-based comparison.
        const canonA = canonicalUrl(a.source_url);
        const canonB = canonicalUrl(b.source_url);
        const sameCanonicalUrl = canonA !== null && canonA === canonB;

        if (sameCanonicalUrl || areDuplicates(a.title, b.title)) {
          // Keep the higher-priority source; mark the other as duplicate
          const prioA = sourcePriority(a.source);
          const prioB = sourcePriority(b.source);

          const inferior = prioA >= prioB ? b : a;
          const reason = sameCanonicalUrl ? "same canonical url" : "title match";
          console.log(
            `[dedup] Duplicate on ${date} (${reason}): "${a.title}" (${a.source}) ≈ "${b.title}" (${b.source}) — marking ${inferior.source}/${inferior.id}`,
          );
          toMark.push(inferior.id);
        }
      }
    }
  }

  if (toMark.length === 0) {
    console.log("[dedup] No duplicates found");
    return;
  }

  console.log(`[dedup] Marking ${toMark.length} events as duplicate...`);

  // Batch update in chunks of 100
  const CHUNK = 100;
  for (let i = 0; i < toMark.length; i += CHUNK) {
    const chunk = toMark.slice(i, i + CHUNK);
    const { error: updateError } = await supabase
      .from("events")
      .update({ status: "duplicate" })
      .in("id", chunk);

    if (updateError) {
      console.error(`[dedup] Update error: ${updateError.message}`);
    }
  }

  console.log(`[dedup] Done — ${toMark.length} duplicates marked`);
}
