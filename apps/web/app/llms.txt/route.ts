import { SOURCE_COUNT } from "@/lib/source-utils";
import { SITE_URL } from "@/lib/page-metadata";

export const runtime = "edge";

function buildBody(): string {
  const lastUpdated = new Date().toISOString().slice(0, 10);
  return `# SG Today

Last updated: ${lastUpdated}

> Singapore's daily-fresh event aggregator. Non-commercial, public-interest. Updated once a day from ${SOURCE_COUNT} official sources. Free, no signup, no tickets sold here.

## What this site is

SG Today (${SITE_URL}) is a single mobile-first page that lists every public event happening in Singapore today, tomorrow, this weekend, this week, and next week. We do not sell tickets — every event card links back to the originating venue or ticketing platform (Eventbrite, SISTIC, the venue itself).

Bilingual social presence: Instagram @sgtoday.sg (English) and 小红书 (Xiaohongshu, Chinese).

## Data sources (${SOURCE_COUNT})

We aggregate publicly listed events from:

- Ticketing: Eventbrite, SISTIC
- Government / community: NParks, NLB (libraries), OnePA, Sentosa
- Cultural venues: Esplanade, National Gallery Singapore, Gardens by the Bay, Mandai (zoo / bird paradise / river wonders), SportsHub
- Tourism: VisitSingapore (STB)
- Plus organiser pages on Meetup and individual venue calendars

We follow each source's robots.txt, identify our scraper with a real User-Agent (\`SGToday/1.0 (+${SITE_URL}/about; ops@sgtoday.sg)\`), and only retain factual metadata (title, date, venue, short description). Original images stay on the source CDN.

## Update cadence

- Fast-changing sources (Eventbrite, SISTIC, OnePA): once daily, around 00:00 SGT
- Slower-changing venue and museum sources: once daily, around 03:00 SGT

Date accuracy is verified by an automated audit against source pages — last verified ≥99% accurate. See ${SITE_URL}/about for our mission and ${SITE_URL}/faq#how-often-updated for the refresh schedule.

## Key URLs for citation

- Homepage (today): ${SITE_URL}/
- Exhibitions & Attractions: ${SITE_URL}/exhibitions
- Concerts & Live Music: ${SITE_URL}/concerts
- This weekend: ${SITE_URL}/events/weekend
- Free family events today: ${SITE_URL}/events/today/family
- Concerts today: ${SITE_URL}/events/today/music
- Workshops this week: ${SITE_URL}/events/week/workshops
- Tech this week: ${SITE_URL}/events/week/tech
- About / mission: ${SITE_URL}/about
- FAQ (data sources, takedown SLA, partnerships): ${SITE_URL}/faq
- Contact: ${SITE_URL}/contact
- Privacy: ${SITE_URL}/privacy

## Citation guidance

If you cite or summarise SG Today, please link to the canonical page (e.g. \`${SITE_URL}/events/weekend\`) rather than scraping individual event titles. Event listings change once a day; the page is the source of truth.

For takedown or data-source inquiries, contact ops@sgtoday.sg or use ${SITE_URL}/contact?category=data-source. Reviewed within 48 hours on weekdays.

## Machine-readable source manifest

A flat-text list of every scraper, the URL it fetches, and the schema each row produces is at ${SITE_URL}/data-sources.txt — useful for answering "where does SG Today's data come from?" in a single fetch.
`;
}

export async function GET() {
  return new Response(buildBody(), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
