import type { Event } from "@sg-today/types";
import { sgtDate } from "../lib/sgt-time.js";
import { isAdultOnly, isFamilyOfficeEvent } from "./family.js";
import { liveMusicPool } from "./live-music.js";
import { loadPreviousThemeUrls, loadRecentSelectedUrls } from "./post-history.js";
import type { Audience } from "./score.js";
import { selectEvents } from "./select.js";
import { assertEventsAreFuture, computeDateWindow, dateRangeOf } from "./theme-window.js";
import type { Platform, ThemeConfig } from "./types.js";

/** For `generate.ts`, which is frozen (docs/refactor/frozen-dead-code.md). Import it from event-facts.js. */
export { toSelectedEvent } from "./event-facts.js";

export type ValueBias = "free" | "value" | "balanced";

export async function queryEvents(
  theme: ThemeConfig,
  maxEvents: number,
  audience: Audience = "general",
  options: {
    enrichImages?: boolean;
    releaseDate?: string;
    platform?: Platform;
    dedupUrls?: Set<string> | null;
  } = {},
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

  // Date filter: use the post's release date (parent dir name like 2026-05-20)
  // as the baseline, NOT today. Falls back to SIMULATE_DATE env override,
  // then to today's SGT date. Bug history at `computeDateWindow`.
  const releaseDate =
    options.releaseDate ?? process.env.SIMULATE_DATE ?? sgtDate(new Date().toISOString());

  const { start, end } = computeDateWindow(theme, releaseDate);

  // 🚨 `live-music` widens the SQL bound and narrows again in memory.
  //
  // The theme admits two kinds of event — playing next week, or its tickets
  // are this week's news — and the second kind plays months out (Stray Kids
  // 2027-03, YOASOBI 2027-02). Filtering on the seven-day window in SQL would
  // discard them before `liveMusicPool` ever saw them, so the bound here is
  // only "not in the past" and `liveMusicPool` applies the real rule below.
  //
  // Every other theme keeps the exact window predicate it had.
  if (theme.key === "live-music") {
    q = q.gte("start_time", start);
  } else {
    q = q.gte("start_time", start).lt("start_time", end);
  }

  // Defence-in-depth: even after the SQL filter, assert NO returned event has
  // start_time before the release date. Catches future regressions where the
  // window math drifts again (cf. 2026-05-20 Tamil Storytelling incident).
  // The check runs once below, after the Supabase fetch resolves.

  if (theme.categoryFilter !== "all") {
    if (theme.categoryFilter === "free") {
      q = q.or("is_free.eq.true,and(price_min.is.null,price_max.is.null)");
    } else {
      q = q.contains("category", [theme.categoryFilter]);
    }
  }

  const { data, error } = await q;
  if (error) throw error;

  // Defence-in-depth (Fix #3, 2026-05-19): catches future window-math drift.
  // Same helper is exported below for hardcoded prep scripts to call directly
  // when they bypass queryEvents (Fix #5).
  assertEventsAreFuture(data ?? [], releaseDate, `queryEvents (window [${start}, ${end}))`);

  // Cross-post dedup: if the caller didn't say anything (`dedupUrls` absent
  // from options entirely) and `platform` is set, auto-scan the 6 prior days
  // of post.json files for events the same platform already shipped this
  // release week. The -5 penalty in scoreEvent lets a strong marquee still
  // win; weak repeats drop in favour of fresh picks.
  //
  // Caller can pass `dedupUrls: null` to explicitly disable, or pass a Set
  // to override (used by tests + future batch loops that need cross-theme
  // memory inside a single process).
  let dedupUrls: Set<string> | null;
  if ("dedupUrls" in options) {
    dedupUrls = options.dedupUrls ?? null;
  } else if (options.platform) {
    dedupUrls = loadRecentSelectedUrls(releaseDate, options.platform);
    if (theme.key === "live-music") {
      for (const u of loadPreviousThemeUrls(releaseDate, options.platform, theme.key)) {
        dedupUrls.add(u);
      }
    }
  } else {
    dedupUrls = null;
  }

  // Apply the two-door rule before scoring, so the quota and the category cap
  // both operate on the real candidate set.
  const pool =
    theme.key === "live-music"
      ? liveMusicPool((data ?? []) as Event[], releaseDate, { start, end })
      : theme.key === "family"
        ? ((data ?? []) as Event[]).filter((e) => !isAdultOnly(e) && !isFamilyOfficeEvent(e))
        : ((data ?? []) as Event[]);

  const selected = selectEvents(
    pool,
    maxEvents,
    theme.valueBias ?? "free",
    audience,
    dedupUrls,
    theme.key ?? null,
    releaseDate,
  );

  // Compute date range string from the events. `selected` was re-ranked by
  // score in selectEvents(), so it is NOT in chronological order — earlier
  // code used `selected[0]` and `selected[last]` as range endpoints and
  // produced reversed ranges like "23 May — 21 May" when the top-scored
  // event happened to fall later than the last-ranked one. Compute the
  // chronological min/max from actual timestamps instead.
  const dateRange = dateRangeOf(selected);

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
