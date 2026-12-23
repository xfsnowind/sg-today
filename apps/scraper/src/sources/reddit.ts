import { categorizeEvent } from "../lib/category/categorize.js";
import { politeFetch } from "../lib/fetch/fetch.js";
import { defineSource, type PartlyCollected } from "../lib/run/source-run.js";
import type { EventInsert } from "@sg-today/types";

const SUBREDDITS = ["singapore", "askSingapore"];
const KEYWORDS = "event+OR+festival+OR+concert+OR+exhibition+OR+workshop+OR+happening";

export const scrapeReddit = defineSource({
  source: "reddit",
  listing: "partial",
  collect: collectReddit,
});

async function collectReddit(): Promise<PartlyCollected> {
  const allEvents: EventInsert[] = [];

  for (const sub of SUBREDDITS) {
    const url = `https://www.reddit.com/r/${sub}/search.json?q=${KEYWORDS}&restrict_sr=1&sort=new&limit=50`;
    const res = await politeFetch(url, { headers: { "User-Agent": "SGToday/1.0" } });
    if (!res.ok) continue;

    const data = await res.json();
    for (const post of data.data?.children ?? []) {
      const p = post.data;
      const created = new Date(p.created_utc * 1000);
      if ((Date.now() - created.getTime()) / 86400000 > 7) continue;

      allEvents.push({
        title: p.title,
        description: p.selftext?.slice(0, 500) ?? null,
        start_time: created.toISOString(),
        category: categorizeEvent(p.title, p.selftext),
        is_free: true,
        ticket_url: p.url?.startsWith("https://www.reddit.com") ? null : p.url,
        image_url: p.thumbnail?.startsWith("http") ? p.thumbnail : null,
        source: "reddit",
        source_id: p.id,
        source_url: `https://www.reddit.com${p.permalink}`,
      });
    }
  }

  return { events: allEvents };
}
