import type { Event } from "@sg-today/types";
import { isAdultOnly, isFamilyOfficeEvent } from "./family.js";
import { liveMusicWindowPool } from "./live-music.js";
import { loadPreviousThemeUrls, loadRecentSelectedUrls } from "./post-history.js";
import type { Audience } from "./score.js";
import { selectEvents } from "./select.js";
import { assertEventsAreFuture, computeDateWindow, dateRangeOf } from "./theme-window.js";
import type { Platform, ThemeConfig } from "./types.js";

/** For `generate.ts`, which is frozen (docs/refactor/frozen-dead-code.md). Import it from event-facts.js. */
export { toSelectedEvent } from "./event-facts.js";

export type ValueBias = "free" | "value" | "balanced";

/**
 * The best `maxEvents` stored events for one theme, each with the largest image
 * its source page offers. `releaseDate` is the day the post goes out
 * (`YYYY-MM-DD`), never today: the theme's days and the posts that count as
 * recent are both measured from it.
 */
export async function queryEvents(
  theme: ThemeConfig,
  maxEvents: number,
  audience: Audience,
  { releaseDate, platform }: { releaseDate: string; platform: Platform },
): Promise<{ events: Event[]; dateRange: string }> {
  // Imported here because the module needs its env vars as soon as it loads.
  const { supabase } = await import("../lib/supabase.js");
  const window = computeDateWindow(theme, releaseDate);

  let q = supabase
    .from("events")
    .select("*, venue:venues(*)")
    .eq("status", "active")
    .order("start_time", { ascending: true })
    .limit(200)
    .gte("start_time", window.start);

  // `live-music` also takes shows months out whose tickets are this week's news
  // (Stray Kids 2027-03, YOASOBI 2027-02), so it reads everything from the
  // window's first day on and liveMusicWindowPool applies the real rule.
  if (theme.key !== "live-music") q = q.lt("start_time", window.end);

  if (theme.categoryFilter === "free") {
    q = q.or("is_free.eq.true,and(price_min.is.null,price_max.is.null)");
  } else if (theme.categoryFilter !== "all") {
    q = q.contains("category", [theme.categoryFilter]);
  }

  const { data, error } = await q;
  if (error) throw error;
  const rows = (data ?? []) as Event[];

  // The query already asks for this. It stays checked because the window math
  // drifted once and a post shipped events that were over (2026-05-20).
  assertEventsAreFuture(rows, releaseDate, `queryEvents (window [${window.start}, ${window.end}))`);

  const posted = loadRecentSelectedUrls(releaseDate, platform);
  if (theme.key === "live-music") {
    for (const url of loadPreviousThemeUrls(releaseDate, platform, theme.key)) posted.add(url);
  }

  // Narrowed before scoring, so the quota and the category cap work on the
  // events the theme can really take.
  let pool = rows;
  if (theme.key === "live-music") pool = liveMusicWindowPool(rows, releaseDate);
  if (theme.key === "family") {
    pool = rows.filter((e) => !isAdultOnly(e) && !isFamilyOfficeEvent(e));
  }

  const selected = selectEvents(
    pool,
    maxEvents,
    theme.valueBias ?? "free",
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
