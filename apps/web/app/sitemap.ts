import type { MetadataRoute } from "next";
import { fetchAllPages, MAX_ROWS_PER_READ } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import { CATEGORIES, DATES, type CategoryParam, type DateParam } from "@/lib/ssg-constants";
import { SITE_URL } from "@/lib/page-metadata";

export const runtime = "edge";

// The SAME lists the /events/[date]/[category] route prerenders from. The
// sitemap used to keep its own copy, and the Tech category (2026-08-17) went
// into ssg-constants only — ten prerendered, linked pages never listed.
type DateKey = DateParam;
type CategoryKey = CategoryParam;

// SGT (UTC+8) — used to bucket event start_time into the same date keys that
// `app/events/[date]/page.tsx` queries against. Avoids importing the full
// supabase-client filter graph here (the sitemap runs in the edge runtime
// during build + ISR, so we want the smallest possible dependency surface).
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// today through the end of next-week: the span dateKeyForStart can bucket.
const BUCKET_WINDOW_DAYS = 14;

function startOfSgtDay(d: Date): Date {
  const sgt = new Date(d.getTime() + SGT_OFFSET_MS);
  sgt.setUTCHours(0, 0, 0, 0);
  return new Date(sgt.getTime() - SGT_OFFSET_MS);
}

export function _dateKeyForStartForTest(start: Date, now: Date): DateKey | null {
  return dateKeyForStart(start, now);
}

export function _categoryKeyForTest(categories: string[] | null): CategoryKey {
  return categoryKey(categories);
}

function dateKeyForStart(start: Date, now: Date): DateKey | null {
  const todayStart = startOfSgtDay(now).getTime();
  const tomorrowStart = todayStart + 24 * 60 * 60 * 1000;
  const dayOfWeek = new Date(todayStart + SGT_OFFSET_MS).getUTCDay(); // 0=Sun,6=Sat
  // Saturday or Sunday window starts: this Saturday 00:00 SGT.
  const daysUntilSat = (6 - dayOfWeek + 7) % 7;
  const weekendStart = todayStart + daysUntilSat * 24 * 60 * 60 * 1000;
  const weekendEnd = weekendStart + 2 * 24 * 60 * 60 * 1000; // Sat + Sun
  const weekEnd = todayStart + 7 * 24 * 60 * 60 * 1000;
  const nextWeekStart = weekEnd;
  const nextWeekEnd = nextWeekStart + 7 * 24 * 60 * 60 * 1000;
  const t = start.getTime();
  if (t >= todayStart && t < tomorrowStart) return "today";
  if (t >= tomorrowStart && t < tomorrowStart + 24 * 60 * 60 * 1000) return "tomorrow";
  if (t >= weekendStart && t < weekendEnd) return "weekend";
  if (t >= todayStart && t < weekEnd) return "week";
  if (t >= nextWeekStart && t < nextWeekEnd) return "next-week";
  return null;
}

function categoryKey(categories: string[] | null): CategoryKey {
  if (!categories || categories.length === 0) return "others";
  for (const c of categories) {
    if ((CATEGORIES as readonly string[]).includes(c)) return c as CategoryKey;
  }
  return "others";
}

type CellRow = {
  category: string[] | null;
  start_time: string | null;
  updated_at: string | null;
};

async function getCellLastModified(): Promise<{
  global: Date;
  byDate: Map<DateKey, Date>;
  byCell: Map<string, Date>;
}> {
  const global = new Date();
  const byDate = new Map<DateKey, Date>();
  const byCell = new Map<string, Date>();
  let newest = 0;
  try {
    const supabase = getServerSupabase();
    const now = new Date();
    // dateKeyForStart only buckets a start in [today 00:00 SGT, +14 days), so
    // only those rows are read: ~1,000 of the 24,837 active rows (2026-12-20).
    // This runs per request on the edge, so a walk of the whole table is too
    // much CPU. Paged because PostgREST clamps each response at db-max-rows
    // (1000) and a single read dropped cells' newest rows (#105).
    const windowStart = startOfSgtDay(now);
    const windowEnd = new Date(windowStart.getTime() + BUCKET_WINDOW_DAYS * DAY_MS);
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
            .gte("start_time", windowStart.toISOString())
            .lt("start_time", windowEnd.toISOString())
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
    if (top) newest = Date.parse(top) || 0;
    for (const r of rows) {
      const t = r.updated_at ? Date.parse(r.updated_at) : NaN;
      if (Number.isNaN(t)) continue;
      if (!r.start_time) continue;
      const start = new Date(r.start_time);
      if (Number.isNaN(start.getTime())) continue;
      const dk = dateKeyForStart(start, now);
      if (!dk) continue;
      const ck = categoryKey(r.category);
      const prevDate = byDate.get(dk)?.getTime() ?? 0;
      if (t > prevDate) byDate.set(dk, new Date(t));
      const cellKey = `${dk}/${ck}`;
      const prevCell = byCell.get(cellKey)?.getTime() ?? 0;
      if (t > prevCell) byCell.set(cellKey, new Date(t));
    }
  } catch (err) {
    // Every read throws before byDate, byCell or newest is written, so all
    // entries fall back to request time and no partial walk is used.
    console.error("[sitemap] lastmod read failed; using request time", err);
  }
  return {
    global: newest > 0 ? new Date(newest) : global,
    byDate,
    byCell,
  };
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
