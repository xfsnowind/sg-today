import { fetchAllPages } from "@sg-today/supabase-client";
import type { Event } from "@sg-today/types";
import { loadPreviousThemeUrls, loadRecentSelectedUrls } from "./post-history.js";
import type { Audience } from "./score.js";
import { selectEvents } from "./select.js";
import { policyOf } from "./theme-policy.js";
import { assertEventsAreFuture, computeDateWindow, dateRangeOf } from "./theme-window.js";
import type { Platform, ThemeConfig } from "./types.js";

/** For `generate.ts`, which is frozen (docs/refactor/frozen-dead-code.md). Import it from event-facts.js. */
export { toSelectedEvent } from "./event-facts.js";

export type ValueBias = "free" | "value" | "balanced";

/**
 * The best `maxEvents` of all the stored events on one theme's days, each with
 * the largest image its source page offers. `releaseDate` is the day the post
 * goes out (`YYYY-MM-DD`), never today: the theme's days and the posts that
 * count as recent are both measured from it.
 */
export async function queryEvents(
  theme: ThemeConfig,
  maxEvents: number,
  audience: Audience,
  { releaseDate, platform }: { releaseDate: string; platform: Platform },
): Promise<{ events: Event[]; dateRange: string }> {
  // Imported here because the module needs its env vars as soon as it loads.
  const { supabase } = await import("../lib/store/supabase.js");
  const window = computeDateWindow(theme, releaseDate);
  const policy = policyOf(theme.key);

  // Read to the end: a limit cuts by start time, so it costs a busy week its Sunday (#548).
  const { rows } = await fetchAllPages(async (offset, pageSize) => {
    let q = supabase
      .from("events")
      .select("*, venue:venues(*)", { count: "exact" })
      .eq("status", "active")
      .gte("start_time", window.start);

    if (!policy.readsPastWindow) q = q.lt("start_time", window.end);
    if (theme.categoryFilter === "free") {
      q = q.or("is_free.eq.true,and(price_min.is.null,price_max.is.null)");
    } else if (theme.categoryFilter !== "all") {
      q = q.contains("category", [theme.categoryFilter]);
    }

    const { data, count, error } = await q
      .order("start_time")
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    return { rows: (data ?? []) as Event[], total: count };
  });

  // The query already asks for this. It stays checked because the window math
  // drifted once and a post shipped events that were over (2026-05-20).
  assertEventsAreFuture(rows, releaseDate, `queryEvents (window [${window.start}, ${window.end}))`);

  const posted = loadRecentSelectedUrls(releaseDate, platform);
  if (policy.avoidsLastEdition) {
    for (const url of loadPreviousThemeUrls(releaseDate, platform, theme.key)) posted.add(url);
  }

  const selected = selectEvents(
    policy.pool ? policy.pool(rows, releaseDate) : rows,
    maxEvents,
    theme.valueBias,
    audience,
    posted,
    theme.key,
    releaseDate,
  );

  const { resolveBestImage } = await import("./image-enricher.js");
  const events = await Promise.all(
    selected.map(async (e) => ({
      ...e,
      image_url: await resolveBestImage(e.source, e.source_url, e.image_url),
    })),
  );
  return { events, dateRange: dateRangeOf(events) };
}
