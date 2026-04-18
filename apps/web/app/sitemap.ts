import type { MetadataRoute } from "next";

const BASE_URL = "https://sgtoday.sg";

const DATES = ["today", "tomorrow", "weekend", "week", "next-week"] as const;
const CATEGORIES = [
  "music",
  "arts",
  "food",
  "sports",
  "family",
  "free",
  "workshops",
  "others",
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();

  const entries: MetadataRoute.Sitemap = [
    { url: BASE_URL, lastModified: now, changeFrequency: "daily", priority: 1.0 },
  ];

  // Date-only pages: /events/today, /events/weekend, etc.
  for (const date of DATES) {
    const isDaily = date === "today" || date === "tomorrow";
    entries.push({
      url: `${BASE_URL}/events/${date}`,
      lastModified: now,
      changeFrequency: isDaily ? "daily" : "weekly",
      priority: 0.9,
    });
  }

  // Date + category pages: /events/today/music, /events/weekend/free, etc.
  for (const date of DATES) {
    const isDaily = date === "today" || date === "tomorrow";
    for (const category of CATEGORIES) {
      entries.push({
        url: `${BASE_URL}/events/${date}/${category}`,
        lastModified: now,
        changeFrequency: isDaily ? "daily" : "weekly",
        priority: 0.8,
      });
    }
  }

  return entries;
}
