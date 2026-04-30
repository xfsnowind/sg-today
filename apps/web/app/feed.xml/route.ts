import { getServerSupabase } from "@/lib/supabase-server";
import { getEvents } from "@sg-today/supabase-client";

export const runtime = "edge";

const BASE_URL = "https://sgtoday.sg";

// Today's events in RSS 2.0. Indexed by Bing/Brave/Kagi feed crawlers and
// reusable as a poor-man's API for newsreaders. We cap at 50 items, mirror
// the homepage's `today` filter, and let CDN cache for 1h to keep costs low.
export async function GET() {
  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n<channel>\n<title>SG Today — What's on in Singapore today</title>\n<link>${BASE_URL}/</link>\n<atom:link href="${BASE_URL}/feed.xml" rel="self" type="application/rss+xml"/>\n<description>Today's events in Singapore from 20+ official sources. Refreshed every 6 hours.</description>\n<language>en-SG</language>\n`;

  try {
    const supabase = getServerSupabase();
    const { data } = await getEvents(supabase, { date: "today", limit: 50 });
    for (const e of data) {
      const venue = e.venue?.name ? ` · ${e.venue.name}` : "";
      const link = e.source_url ?? `${BASE_URL}/`;
      const pub = new Date(e.start_time).toUTCString();
      const desc = (e.description ?? "").slice(0, 400).trim();
      xml += `<item>\n<title>${esc(e.title)}${esc(venue)}</title>\n<link>${esc(link)}</link>\n<guid isPermaLink="false">${esc(e.source)}-${esc(e.source_id)}</guid>\n<pubDate>${pub}</pubDate>\n<description>${esc(desc)}</description>\n</item>\n`;
    }
  } catch {
    // Empty feed on Supabase failure rather than 500 — feed crawlers will retry.
  }

  xml += `</channel>\n</rss>\n`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
