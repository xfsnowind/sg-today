import { getServerSupabase } from "@/lib/supabase-server";
import { getEvents } from "@sg-today/supabase-client";
import type { Event } from "@sg-today/types";
import { escapeXml } from "@/lib/escape-html";
import { SITE_URL } from "@/lib/page-metadata";
import { READ_FAILED_HEADERS } from "@/lib/read-error";

export const runtime = "edge";

// Today's events in RSS 2.0. Indexed by Bing/Brave/Kagi feed crawlers and
// reusable as a poor-man's API for newsreaders. We cap at 50 items, mirror
// the homepage's `today` filter, and let CDN cache for 1h to keep costs low.
export async function GET() {
  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n<channel>\n<title>SG Today — What's on in Singapore today</title>\n<link>${SITE_URL}/</link>\n<atom:link href="${SITE_URL}/feed.xml" rel="self" type="application/rss+xml"/>\n<description>Today's events in Singapore from 20+ official sources. Refreshed daily.</description>\n<language>en-SG</language>\n`;

  let events: Event[];
  try {
    events = (await getEvents(getServerSupabase(), { date: "today", limit: 50 })).data;
  } catch (error) {
    // Not an empty feed: the CDN would keep it for an hour. Readers try a 503 again.
    console.error("[/feed.xml] today's events could not be read:", error);
    return new Response("Temporarily unavailable\n", {
      status: 503,
      headers: { ...READ_FAILED_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  for (const e of events) {
    const venue = e.venue?.name ? ` · ${e.venue.name}` : "";
    const link = e.source_url ?? `${SITE_URL}/`;
    const pub = new Date(e.start_time).toUTCString();
    const desc = (e.description ?? "").slice(0, 400).trim();
    xml += `<item>\n<title>${escapeXml(e.title)}${escapeXml(venue)}</title>\n<link>${escapeXml(link)}</link>\n<guid isPermaLink="false">${escapeXml(e.source)}-${escapeXml(e.source_id)}</guid>\n<pubDate>${pub}</pubDate>\n<description>${escapeXml(desc)}</description>\n</item>\n`;
  }

  xml += `</channel>\n</rss>\n`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
