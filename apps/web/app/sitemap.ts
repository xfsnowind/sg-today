import type { MetadataRoute } from "next";
import { getServerSupabase } from "@/lib/supabase-server";

export const runtime = "edge";

const BASE_URL = "https://sgtoday.sg";

const DATES = ["today", "tomorrow", "weekend", "week", "next-week"] as const;
const CATEGORIES = ["music", "arts", "food", "sports", "family", "workshops", "others"] as const;

async function getEventsLastModified(): Promise<Date> {
  try {
    const supabase = getServerSupabase();
    const { data } = await supabase
      .from("events")
      .select("updated_at")
      .order("updated_at", { ascending: false })
      .limit(1)
      .single();
    if (data?.updated_at) return new Date(data.updated_at);
  } catch {
    // Fall back to build/request time if Supabase is unreachable
  }
  return new Date();
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const lastModified = await getEventsLastModified();
  const staticInfo = new Date("2026-04-28");

  const entries: MetadataRoute.Sitemap = [
    { url: BASE_URL, lastModified, changeFrequency: "daily", priority: 1.0 },
    {
      url: `${BASE_URL}/exhibitions`,
      lastModified,
      changeFrequency: "daily",
      priority: 0.8,
    },
    {
      url: `${BASE_URL}/about`,
      lastModified: staticInfo,
      changeFrequency: "monthly",
      priority: 0.5,
    },
    { url: `${BASE_URL}/faq`, lastModified: staticInfo, changeFrequency: "monthly", priority: 0.5 },
    {
      url: `${BASE_URL}/contact`,
      lastModified: staticInfo,
      changeFrequency: "monthly",
      priority: 0.4,
    },
    {
      url: `${BASE_URL}/privacy`,
      lastModified: staticInfo,
      changeFrequency: "yearly",
      priority: 0.3,
    },
  ];

  for (const date of DATES) {
    const isDaily = date === "today" || date === "tomorrow";
    entries.push({
      url: `${BASE_URL}/events/${date}`,
      lastModified,
      changeFrequency: isDaily ? "daily" : "weekly",
      priority: 0.9,
    });
  }

  for (const date of DATES) {
    const isDaily = date === "today" || date === "tomorrow";
    for (const category of CATEGORIES) {
      entries.push({
        url: `${BASE_URL}/events/${date}/${category}`,
        lastModified,
        changeFrequency: isDaily ? "daily" : "weekly",
        priority: 0.8,
      });
    }
  }

  return entries;
}
