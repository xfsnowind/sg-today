import { SOURCE_COUNT } from "@/lib/source-utils";

export const runtime = "edge";

// Flat-text manifest of every scraper backing sgtoday.sg, intended for
// LLM crawlers and curious humans answering "where does the data come from?"
// in a single fetch. Pair this with /llms.txt and /robots.txt.
const BODY = `# SG Today — Data Sources (${SOURCE_COUNT})

Singapore event aggregator at https://sgtoday.sg, refreshed every 6 hours.
Each source below is fetched by a dedicated scraper in apps/scraper/src/sources/.
We follow each source's robots.txt, identify our scraper as
"SGToday/1.0 (+https://sgtoday.sg/about; ops@sgtoday.sg)", retain only factual
metadata (title, date, venue, short description), and link images back to the
source CDN.

## Schema produced by every scraper

title, description, start_time (ISO+SGT), end_time (nullable), venue
(name + address + area), category, price_min, price_max, currency, is_free,
is_sold_out, ticket_url, source, source_id (UNIQUE per source), source_url,
image_url, raw_date_text, is_recurring, recurrence_pattern.

## Sources

| Slug          | Origin                                  | Type                       | Cadence  |
|---------------|-----------------------------------------|----------------------------|----------|
| eventbrite    | https://www.eventbrite.sg               | Public ticketing API       | 6h       |
| sistic        | https://www.sistic.com.sg               | HTML scrape + DeepSeek     | 6h       |
| onepa         | https://www.onepa.gov.sg                | Public list API + detail   | 6h       |
| meetup        | https://www.meetup.com                  | Public GraphQL endpoint    | 6h       |
| luma          | https://luma.com                        | Public hydration JSON      | 6h       |
| reddit        | https://www.reddit.com/r/singapore      | Public JSON listing        | 6h       |
| nparks        | https://www.nparks.gov.sg               | Card scrape                | 24h      |
| nlb           | https://www.nlb.gov.sg                  | Public events API          | 24h      |
| esplanade     | https://www.esplanade.com               | HTML scrape                | 24h      |
| natgallery    | https://www.nationalgallery.sg          | Sitemap + JSON-LD          | 24h      |
| gbtb          | https://www.gardensbythebay.com.sg      | HTML scrape                | 24h      |
| mandai        | https://www.mandai.com                  | HTML scrape                | 24h      |
| sentosa       | https://www.sentosa.com.sg              | Public events API          | 24h      |
| sportshub     | https://www.kallangalive.sg             | HTML scrape + price panel  | 24h      |
| stb           | https://www.visitsingapore.com          | Public events API          | 24h      |
| activesg      | https://www.activesgcircle.gov.sg       | HTML scrape                | 24h      |
| heritage-museum | https://www.heritage.sg               | HTML card scrape           | 24h      |
| heritage-fest | https://www.heritage.sg/sgheritagefest  | HTML scrape + DeepSeek date | 24h     |

## Re-running and freshness

GitHub Actions cron runs every 6 hours (apps/scraper) and POSTs to a Cloudflare
Pages deploy hook on success, so SSG snapshots (homepage, /events/[date],
sitemap.xml, llms.txt, JSON-LD) refresh within ~5 minutes of new data landing.

## Citation, takedown, partnerships

- Cite the canonical page (e.g. https://sgtoday.sg/events/weekend), not the
  individual event titles — they roll over every six hours.
- Takedown / data-source removal: ops@sgtoday.sg or
  https://sgtoday.sg/contact?category=data-source. Reviewed within 48 h on weekdays.
- Partnerships: same inbox, category=partnership.

## Last verified accuracy

- Date / time: ≥ 99% verified against source pages (round 6 audit, 2026-04-20).
- Category: ~ 92.7% precision after the post-scrape DeepSeek correction pass.
`;

export async function GET() {
  return new Response(BODY, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
