import type { MetadataRoute } from "next";
import { fetchAllPages, MAX_ROWS_PER_READ } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import {
  bucketLastModified,
  bucketWindow,
  type CellDates,
  type CellRow,
} from "@/lib/sitemap-cells";
// The SAME lists the /events/[date]/[category] route prerenders from. The
// sitemap used to keep its own copy, and the Tech category (2026-08-17) went
// into ssg-constants only: ten prerendered, linked pages never listed.
import { CATEGORIES, DATES } from "@/lib/ssg-constants";
import { SITE_URL } from "@/lib/page-metadata";

export const runtime = "edge";

async function getCellLastModified(): Promise<CellDates & { global: Date }> {
  const requestTime = new Date();
  try {
    const supabase = getServerSupabase();
    const now = new Date();
    // Only a start in this window falls on a listed date, so only those rows are
    // read: ~1,000 of the 24,837 active rows (2026-12-20).
    // This runs per request on the edge, so a walk of the whole table is too
    // much CPU. Paged because PostgREST clamps each response at db-max-rows
    // (1000) and a single read dropped cells' newest rows (#105).
    const { start, end } = bucketWindow(now);
    // Any read error throws to the catch below. A failed page returns data null,
    // which would otherwise pass as a short last page and leave a partial walk
    // that looks complete.
    const [{ rows, truncated }, { data: newestRow, error: newestError }] = await Promise.all([
      fetchAllPages(
        async (offset, pageSize) => {
          const { data, count, error } = await supabase
            .from("events")
            .select("category, start_time, updated_at", { count: "exact" })
            .eq("status", "active")
            .gte("start_time", start.toISOString())
            .lt("start_time", end.toISOString())
            .order("id")
            .range(offset, offset + pageSize - 1);
          if (error) throw error;
          return { rows: (data ?? []) as CellRow[], total: count };
        },
        MAX_ROWS_PER_READ,
        20,
      ),
      // The global newest may be outside the window (an exhibition that opened
      // last month); it dates the home page and every empty cell.
      supabase
        .from("events")
        .select("updated_at")
        .eq("status", "active")
        .order("updated_at", { ascending: false, nullsFirst: false })
        .limit(1),
    ]);
    if (newestError) throw newestError;
    if (truncated) console.warn("[sitemap] hit the page-walk safety cap; lastmod may be partial");
    const top = (newestRow?.[0] as CellRow | undefined)?.updated_at;
    const newest = Date.parse(top ?? "") || 0;
    return {
      global: newest > 0 ? new Date(newest) : requestTime,
      ...bucketLastModified(rows, now),
    };
  } catch (err) {
    // All entries fall back to request time, and no partial walk is used.
    console.error("[sitemap] lastmod read failed; using request time", err);
    return { global: requestTime, byDate: new Map(), byCell: new Map() };
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { global: lastModified, byDate, byCell } = await getCellLastModified();
  const staticInfo = new Date("2026-04-28");

  const entries: MetadataRoute.Sitemap = [
    { url: SITE_URL, lastModified, changeFrequency: "daily", priority: 1.0 },
    {
      url: `${SITE_URL}/exhibitions`,
      lastModified,
      changeFrequency: "daily",
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/concerts`,
      lastModified,
      changeFrequency: "daily",
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/about`,
      lastModified: staticInfo,
      changeFrequency: "monthly",
      priority: 0.5,
    },
    { url: `${SITE_URL}/faq`, lastModified: staticInfo, changeFrequency: "monthly", priority: 0.5 },
    {
      url: `${SITE_URL}/contact`,
      lastModified: staticInfo,
      changeFrequency: "monthly",
      priority: 0.4,
    },
    {
      url: `${SITE_URL}/privacy`,
      lastModified: staticInfo,
      changeFrequency: "yearly",
      priority: 0.3,
    },
  ];

  for (const date of DATES) {
    const isDaily = date === "today" || date === "tomorrow";
    entries.push({
      url: `${SITE_URL}/events/${date}`,
      lastModified: byDate.get(date) ?? lastModified,
      changeFrequency: isDaily ? "daily" : "weekly",
      priority: 0.9,
    });
  }

  for (const date of DATES) {
    const isDaily = date === "today" || date === "tomorrow";
    for (const category of CATEGORIES) {
      entries.push({
        url: `${SITE_URL}/events/${date}/${category}`,
        // Per-cell MAX(updated_at) (#86) — falls back to the global
        // newest-event timestamp when a cell currently has zero events.
        lastModified: byCell.get(`${date}/${category}`) ?? lastModified,
        changeFrequency: isDaily ? "daily" : "weekly",
        priority: 0.8,
      });
    }
  }

  const expanded: MetadataRoute.Sitemap = entries.flatMap((entry) => {
    const path = entry.url.replace(SITE_URL, "") || "/";
    const enUrl = `${SITE_URL}${path === "/" ? "" : path}`;
    const zhUrl = path === "/" ? `${SITE_URL}/zh` : `${SITE_URL}/zh${path}`;
    // x-default → English URL, matching buildAlternates() in i18n/routing.ts
    // so the sitemap and every page's <head> agree on the alternates shape (#11).
    const langs = { en: enUrl, "zh-Hans": zhUrl, "x-default": enUrl };
    return [
      { ...entry, url: enUrl, alternates: { languages: langs } },
      { ...entry, url: zhUrl, alternates: { languages: langs } },
    ];
  });

  return expanded;
}
