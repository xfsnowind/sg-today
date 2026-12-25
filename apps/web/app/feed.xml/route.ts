import { getServerSupabase } from "@/lib/supabase-server";
import type { Event } from "@sg-today/types";
import { escapeXml } from "@/lib/escape-html";
import { fetchFirstEvents } from "@/lib/fetch-first-events";
import { formatWhenLine } from "@/lib/markdown/format";
import { SITE_URL } from "@/lib/page-metadata";
import { READ_FAILED_HEADERS } from "@/lib/read-error";
import { SOURCE_COUNT } from "@/lib/source-utils";

export const runtime = "edge";

/** The most one-off events in the feed. The sessions of today are all in it, whatever their number. */
const MAX_ONE_OFF_EVENTS = 50;

// Today's events in RSS 2.0. Indexed by Bing/Brave/Kagi feed crawlers and
// reusable as a poor-man's API for newsreaders. We mirror the homepage's
// `today` filter, what starts today in front, and let CDN cache for 1h to keep
// costs low.
export async function GET() {
  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n<channel>\n<title>SG Today — What's on in Singapore today</title>\n<link>${SITE_URL}/</link>\n<atom:link href="${SITE_URL}/feed.xml" rel="self" type="application/rss+xml"/>\n<description>Today's events in Singapore from ${SOURCE_COUNT} official sources. Refreshed daily.</description>\n<language>en-SG</language>\n`;

  let events: Event[];
  try {
    const today = { date: "today" } as const;
    events = (await fetchFirstEvents(getServerSupabase(), today, MAX_ONE_OFF_EVENTS)).events;
  } catch (error) {
    // Not an empty feed: the CDN would keep it for an hour. Readers try a 503 again.
    console.error("[/feed.xml] today's events could not be read:", error);
    return new Response("Temporarily unavailable\n", {
      status: 503,
      headers: { ...READ_FAILED_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  let oneOffEvents = 0;
  for (const e of events) {
    if (!e._occurrence_date && ++oneOffEvents > MAX_ONE_OFF_EVENTS) continue;
    const venue = e.venue?.name ? ` · ${e.venue.name}` : "";
    const link = e.source_url ?? `${SITE_URL}/`;
    // When we stored the event, not when it starts: a reader may hold back an
    // item until its pubDate (#771). A row can lack the date, and RSS lets us.
    const pub = e.created_at ? `<pubDate>${new Date(e.created_at).toUTCString()}</pubDate>\n` : "";
    const desc = [formatWhenLine(e), (e.description ?? "").slice(0, 400).trim()]
      .filter(Boolean)
      .join(". ");
    xml += `<item>\n<title>${escapeXml(e.title)}${escapeXml(venue)}</title>\n<link>${escapeXml(link)}</link>\n<guid isPermaLink="false">${escapeXml(e.source)}-${escapeXml(e.source_id)}</guid>\n${pub}<description>${escapeXml(desc)}</description>\n</item>\n`;
  }

  xml += `</channel>\n</rss>\n`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
