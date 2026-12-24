import { inChunks } from "@sg-today/supabase-client";
import { sgtDate } from "./lib/dates/sgt-time.js";
import { supabase } from "./lib/store/supabase.js";
import {
  areDuplicates,
  canonicalUrl,
  stripVenueSuffix,
  whyApart,
} from "./lib/dedup/dedup-utils.js";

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
   * live?". dedup's own status writes advance it too, so for a day after one
   * the row looks re-listed. Nullable because the column has a default, not a
   * NOT NULL.
   */
  updated_at: string | null;
}

/**
 * Rows written by the same scrape differ by milliseconds, so `updated_at`
 * cannot rank them; only a gap this wide means one side genuinely stopped
 * being re-listed while the other kept being touched. Below it, the caller
 * keeps the pair as the last run left it rather than inventing a winner.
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

/**
 * The SGT day (YYYY-MM-DD) on which two sources' rows are compared. Not the UTC
 * date: a day without a clock is stored as SGT midnight, which is 16:00 UTC the
 * day before, and it never met the evening show of its own day (#183).
 */
export function dateKey(isoTime: string): string {
  return sgtDate(isoTime);
}

export async function dedup(): Promise<void> {
  console.log("[dedup] Starting cross-source deduplication...");

  // Fetch every row this run may show or hide, PAGED, before writing anything.
  //
  // `duplicate` rows compete as if active, so each run re-decides from scratch:
  // upsertEvents never resets a status, so a row left out once its keeper
  // delisted would stay hidden from the site forever. `cancelled` / `inactive`
  // rows stay out: a stale higher-priority one would win keeper selection
  // (which ranks by sourcePriority only) and bury a valid active row (M5).
  //
  // A failed read throws and leaves every status as it was. This run used to
  // revive every duplicate BEFORE reading and then return on a read error, so
  // each pair it had hidden showed twice until the next good run (#78).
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
      .in("status", ["active", "duplicate"])
      .order("start_time", { ascending: true })
      // Breaks ties: many events start at the same moment, and without it a row
      // could come back on two pages, pair with itself and be hidden (#444).
      .order("id")
      .range(events.length, events.length + PAGE_SIZE - 1);

    if (error) throw new Error(`[dedup] Failed to fetch events: ${error.message}`);
    // An empty page ends the walk even when `count` disagrees (concurrent
    // deletes would otherwise spin here).
    if (!data || data.length === 0) break;
    events.push(...data);
    if (events.length >= (count ?? 0)) break;
  }

  if (events.length === 0) {
    console.log("[dedup] No events to deduplicate");
    return;
  }
  console.log(`[dedup] Fetched ${events.length} active and duplicate events`);

  const toMark: string[] = []; // ids to mark as duplicate

  // Pass 1 (global) — same canonical URL across sources, regardless of date.
  // The strongest duplicate signal must not be fenced by the start-date
  // buckets below: syndicators routinely disagree with the canonical source
  // on a long-runner's opening day. Same-source rows are left alone here:
  // those are a scraper-side concern (UNIQUE(source, source_id), venue-suffix
  // pass) and folding them on URL alone would eat genuine multi-session
  // series pages.
  const byCanonUrl = new Map<string, ActiveEvent[]>();
  for (const ev of events) {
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

  // Two sources are compared within an SGT day (#183). The rows of one source
  // keep the UTC date they were always grouped by: they are its sessions, and
  // the SGT day would hide some that show today (a 5am and a 9am screening are
  // two matches). They go first, so a row that they hide hides no other.
  const groupByDay = (sameSource: boolean, day: (iso: string) => string) => {
    const groups = new Map<string, ActiveEvent[]>();
    for (const ev of events) {
      const key = day(ev.start_time);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(ev);
    }
    return [...groups].map(([date, group]) => ({ sameSource, date, group }));
  };
  const days = [...groupByDay(true, (iso) => iso.slice(0, 10)), ...groupByDay(false, dateKey)];

  for (const { sameSource, date, group } of days) {
    if (group.length < 2) continue;

    // Compare every pair in the same date group
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        if ((a.source === b.source) !== sameSource) continue;

        // For same-source: dedup venue-suffix variants OR same-time near-duplicates
        // e.g. "Workshop @ Tampines" vs "Workshop @ Novena" (multi-venue series),
        // or organizer-republished listings at the exact same start_time with
        // near-identical titles (e.g. "Painting with Watercolour" vs
        // "Painting w. Watercolour"). Same start_time rules out genuine
        // multi-session series, which is what the venue-suffix path covers.
        if (sameSource) {
          const sa = stripVenueSuffix(a.title).toLowerCase();
          const sb = stripVenueSuffix(b.title).toLowerCase();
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
          //
          // With no usable signal, keep the row the last run kept. The row
          // that run hid carries its write time from `events_updated_at`, so
          // the next day it looks as fresh as the live one; falling back to
          // keep-first there put an abandoned row back on the site every
          // second or third day. Keep-first (pre-#60) only when both rows
          // have the same status.
          const stale = staleOfPair(a, b);
          const held = a.status === b.status ? null : a.status === "duplicate" ? a : b;
          const loser = stale ?? held ?? b;
          const winner = loser.id === a.id ? b : a;
          const kept = stale ? "freshest" : held ? "current" : "first";
          console.log(
            `[dedup] Same-source ${venueVariant ? "series" : "republish"} on ${date}: "${a.title}" ≈ "${b.title}" — keeping ${kept} (${winner.source}/${winner.id})`,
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
          // One page is one event, whatever its two titles say. A title match
          // alone also joins events that only share a name (#728).
          const apart = sameCanonicalUrl ? null : whyApart(a, b);
          if (apart) {
            console.log(
              `[dedup] Kept both on ${date} (${apart}): "${a.title}" (${a.source}) and "${b.title}" (${b.source})`,
            );
            continue;
          }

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

  // Write only the rows whose status changes. Every write fires the
  // `events_updated_at` trigger, and same-source keeper selection reads
  // `updated_at`, so a row that keeps its status must not be rewritten. Hide
  // before reviving: a failed revive leaves a row hidden one more day, as the
  // old revive-error path did, instead of a pair showing twice.
  //
  // A failed write throws, so the daily run records dedupFailed and exits 1.
  // It used to be logged and the run reported success with the pair still on
  // the site twice (#129). A failed batch does not stop the other hide
  // batches: one timeout must not leave every later pair showing twice. Each
  // row then holds either its old status or this run's, and the next run
  // re-decides both. Any failed hide skips the revives, so a pair whose hide
  // failed never shows twice.
  const marked = new Set(toMark);
  const toHide: string[] = [];
  const toShow: string[] = [];
  for (const ev of events) {
    const hide = marked.has(ev.id);
    if (hide && ev.status === "active") toHide.push(ev.id);
    if (!hide && ev.status === "duplicate") toShow.push(ev.id);
  }
  const errors = await writeStatus(toHide, "duplicate");
  if (errors.length === 0) errors.push(...(await writeStatus(toShow, "active")));
  if (errors.length > 0) throw new Error(errors.join("; "));

  console.log(
    `[dedup] Done — ${marked.size} duplicates (${toHide.length} newly marked, ${toShow.length} revived)`,
  );
}

/** Writes every batch and returns the errors of the ones that failed. */
async function writeStatus(ids: string[], status: "active" | "duplicate"): Promise<string[]> {
  // Every id was read with the other status. Matching on it skips a row that
  // changed since the read, so a row cancelled meanwhile stays cancelled.
  const was = status === "active" ? "duplicate" : "active";
  const CHUNK = 100; // keeps the `in` list inside the request URL limit
  const errors = await inChunks(ids, CHUNK, async (chunk) => {
    const { error } = await supabase
      .from("events")
      .update({ status })
      .eq("status", was)
      .in("id", chunk);
    return error ? [`[dedup] Update error (${status}): ${error.message}`] : [];
  });
  return errors.flat();
}
