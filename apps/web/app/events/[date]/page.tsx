import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "@/app/home-client";
import { EventListJsonLd, BreadcrumbListJsonLd } from "@/components/json-ld";
import { StaticEventsForCrawlers } from "@/components/static-events";
import { HeroSummary } from "@/components/hero-summary";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { RelatedLinks } from "@/components/related-links";
import { notFound } from "next/navigation";
import { DATES, DATE_LABELS, type DateParam } from "@/lib/ssg-constants";

export const revalidate = 1800;

const DATE_DESCRIPTIONS: Record<DateParam, string> = {
  today:
    "Discover events happening in Singapore today — concerts, exhibitions, markets, workshops, sports and more. Refreshed every 6 hours from 20+ official sources.",
  tomorrow:
    "Plan ahead with events happening in Singapore tomorrow — concerts, exhibitions, workshops, food events and more. Refreshed every 6 hours.",
  weekend:
    "Discover the best events happening this weekend in Singapore — concerts, exhibitions, markets, outdoor activities and more. Refreshed every 6 hours.",
  week: "Browse all events happening in Singapore this week — concerts, exhibitions, workshops, food festivals and more. Refreshed every 6 hours.",
  "next-week":
    "Plan ahead with events happening in Singapore next week — concerts, exhibitions, workshops, food events and more. Refreshed every 6 hours.",
};

function isValidDate(d: string): d is DateParam {
  return DATES.includes(d as DateParam);
}

export function generateStaticParams() {
  return DATES.map((date) => ({ date }));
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
    alternates: { canonical: `/events/${date}` },
    openGraph: { title, description },
  };
}

export default async function DatePage({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params;
  if (!isValidDate(date)) notFound();

  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = getServerSupabase();
    const { data, count } = await getEvents(supabase, { date, limit: 200 });
    initialEvents = data;
    initialCount = count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  const pageTitle = `Singapore Events ${DATE_LABELS[date]}`;

  return (
    <>
      <EventListJsonLd events={initialEvents} pageTitle={pageTitle} />
      <BreadcrumbListJsonLd date={date} />
      <HeroSummary
        events={initialEvents}
        totalCount={initialCount}
        variant="date"
        dateLabel={DATE_LABELS[date]}
      />
      <StaticEventsForCrawlers events={initialEvents} heading={pageTitle} />
      <HomeClient initialEvents={initialEvents} initialCount={initialCount} initialDate={date} />
      <RelatedLinks date={date} />
      <BrowseAllNav />
    </>
  );
}
