import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import { fetchHomeConcerts } from "@/lib/fetch-home-concerts";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "@/app/[locale]/home-client";
import { EventListJsonLd, BreadcrumbListJsonLd } from "@/components/json-ld";
import { StaticEventsForCrawlers } from "@/components/static-events";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { RelatedLinks } from "@/components/related-links";
import { notFound } from "next/navigation";
import { DATES, DATE_LABELS, type DateParam } from "@/lib/ssg-constants";
import { buildAlternates, routing, type Locale } from "@/i18n/routing";

// Cloudflare Pages / next-on-pages: use force-static so Vercel emits pre-rendered HTML
// (no serverless ISR function) that next-on-pages can serve as static assets.
export const dynamic = "force-static";
export const revalidate = 1800;

const DATE_DESCRIPTIONS: Record<DateParam, string> = {
  today:
    "Discover events happening in Singapore today — concerts, exhibitions, markets, workshops, sports and more. Refreshed daily from 20+ official sources.",
  tomorrow:
    "Plan ahead with events happening in Singapore tomorrow — concerts, exhibitions, workshops, food events and more. Refreshed daily.",
  weekend:
    "Discover the best events happening this weekend in Singapore — concerts, exhibitions, markets, outdoor activities and more. Refreshed daily.",
  week: "Browse all events happening in Singapore this week — concerts, exhibitions, workshops, food festivals and more. Refreshed daily.",
  "next-week":
    "Plan ahead with events happening in Singapore next week — concerts, exhibitions, workshops, food events and more. Refreshed daily.",
};

function isValidDate(d: string): d is DateParam {
  return DATES.includes(d as DateParam);
}

export function generateStaticParams() {
  // Include locale so next-on-pages recognises all [locale]/events/[date] paths as
  // truly pre-rendered static HTML (required for Cloudflare Pages / next-on-pages).
  return routing.locales.flatMap((locale) => DATES.map((date) => ({ locale, date })));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ date: string }>;
}): Promise<Metadata> {
  const { date } = await params;
  if (!isValidDate(date)) return {};

  const title = `Singapore Events ${DATE_LABELS[date]}`;
  const description = DATE_DESCRIPTIONS[date];

  return {
    title,
    description,
    alternates: buildAlternates(`/events/${date}`),
    openGraph: { title, description },
  };
}

export default async function DatePage({
  params,
}: {
  params: Promise<{ locale: string; date: string }>;
}) {
  const { locale, date } = await params;
  if (!isValidDate(date)) notFound();

  let initialEvents: Event[] = [];
  let initialCount = 0;
  let initialConcerts: Event[] = [];
  let initialConcertCount = 0;
  let initialHasMore = false;

  try {
    const supabase = getServerSupabase();
    // Concerts run months out, so the rail needs its OWN read — the main
    // query is date-windowed and contains none of them. Prefetched here so
    // the rail is on the first paint instead of appearing after the client
    // query resolves.
    const [{ data, count, hasMore }, concertResult] = await Promise.all([
      getEvents(supabase, { date, limit: 200 }),
      fetchHomeConcerts(supabase),
    ]);
    initialConcerts = concertResult.concerts;
    initialConcertCount = concertResult.count;
    initialEvents = data;
    initialCount = count;
    initialHasMore = hasMore;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  const pageTitle = `Singapore Events ${DATE_LABELS[date]}`;

  return (
    <>
      <EventListJsonLd events={initialEvents} pageTitle={pageTitle} />
      <BreadcrumbListJsonLd date={date} />
      <StaticEventsForCrawlers events={initialEvents} heading={pageTitle} />
      <HomeClient
        initialEvents={initialEvents}
        initialCount={initialCount}
        initialConcerts={initialConcerts}
        initialConcertCount={initialConcertCount}
        initialHasMore={initialHasMore}
        initialDate={date}
        heroVariant="date"
        heroDateLabel={DATE_LABELS[date]}
      />
      <RelatedLinks date={date} locale={locale as Locale} />
      <BrowseAllNav locale={locale as Locale} />
    </>
  );
}
