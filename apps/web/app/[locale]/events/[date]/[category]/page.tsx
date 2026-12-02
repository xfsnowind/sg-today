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
import {
  DATES,
  CATEGORIES,
  DATE_LABELS,
  CATEGORY_LABELS,
  type DateParam,
  type CategoryParam,
} from "@/lib/ssg-constants";
import { buildAlternates, routing, type Locale } from "@/i18n/routing";

// Cloudflare Pages / next-on-pages: use force-static so Vercel emits pre-rendered HTML
// (no serverless ISR function) that next-on-pages can serve as static assets.
export const dynamic = "force-static";
export const revalidate = 1800;

const CATEGORY_KEYWORDS: Record<CategoryParam, string> = {
  music: "concerts, live music, gigs, jazz, DJs, nightlife",
  arts: "exhibitions, galleries, theatre, dance, performances",
  food: "food festivals, markets, dining, tastings, cooking classes",
  sports: "fitness, runs, tournaments, outdoor activities, yoga",
  family: "kids activities, family fun, playgrounds, shows, workshops",
  workshops: "classes, workshops, learning, courses, masterclasses",
  tech: "tech meetups, AI, coding, hackathons, developer talks, robotics",
  others: "events, activities, happenings",
};

function isValidDate(d: string): d is DateParam {
  return DATES.includes(d as DateParam);
}

function isValidCategory(c: string): c is CategoryParam {
  return CATEGORIES.includes(c as CategoryParam);
}

export function generateStaticParams() {
  // Include locale so next-on-pages recognises all [locale]/events/[date]/[category] paths
  // as truly pre-rendered static HTML (required for Cloudflare Pages / next-on-pages).
  const params: { locale: string; date: string; category: string }[] = [];
  for (const locale of routing.locales) {
    for (const date of DATES) {
      for (const category of CATEGORIES) {
        params.push({ locale, date, category });
      }
    }
  }
  return params;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ date: string; category: string }>;
}): Promise<Metadata> {
  const { date, category } = await params;
  if (!isValidDate(date) || !isValidCategory(category)) return {};

  const dateLabel = DATE_LABELS[date];
  const catLabel = CATEGORY_LABELS[category];
  const keywords = CATEGORY_KEYWORDS[category];

  const title = `${catLabel} Events in Singapore ${dateLabel}`;
  const description = `Discover ${catLabel.toLowerCase()} events happening in Singapore ${dateLabel.toLowerCase()} — ${keywords}. Refreshed daily.`;

  return {
    title,
    description,
    alternates: buildAlternates(`/events/${date}/${category}`),
    openGraph: { title, description },
  };
}

export default async function DateCategoryPage({
  params,
}: {
  params: Promise<{ locale: string; date: string; category: string }>;
}) {
  const { locale, date, category } = await params;
  if (!isValidDate(date) || !isValidCategory(category)) notFound();

  let initialEvents: Event[] = [];
  let initialCount = 0;
  let initialConcerts: Event[] = [];
  let initialConcertCount = 0;
  let initialHasMore = false;

  try {
    const supabase = getServerSupabase();
    // The rail needs its own read: the main query is date-windowed and
    // concerts run months out, so none of them appear in it. `category` is
    // inherited so a category page does not show an unrelated rail.
    const [{ data, count, hasMore }, concertResult] = await Promise.all([
      getEvents(supabase, {
        date,
        category,
        limit: 200,
      }),
      fetchHomeConcerts(supabase, { category }),
    ]);
    initialEvents = data;
    initialCount = count;
    initialHasMore = hasMore;
    initialConcerts = concertResult.concerts;
    initialConcertCount = concertResult.count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  const dateLabel = DATE_LABELS[date];
  const catLabel = CATEGORY_LABELS[category];
  const pageTitle = `${catLabel} Events in Singapore ${dateLabel}`;

  return (
    <>
      <EventListJsonLd events={initialEvents} pageTitle={pageTitle} />
      <BreadcrumbListJsonLd date={date} category={category} />
      <StaticEventsForCrawlers events={initialEvents} heading={pageTitle} />
      <HomeClient
        initialEvents={initialEvents}
        initialCount={initialCount}
        initialConcerts={initialConcerts}
        initialConcertCount={initialConcertCount}
        initialHasMore={initialHasMore}
        initialDate={date}
        initialCategory={category}
        heroVariant="date-category"
        heroDateLabel={dateLabel}
        heroCategoryLabel={catLabel}
      />
      <RelatedLinks date={date} category={category} locale={locale as Locale} />
      <BrowseAllNav locale={locale as Locale} />
    </>
  );
}
