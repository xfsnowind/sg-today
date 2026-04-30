import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "./home-client";
import { EventListJsonLd } from "@/components/json-ld";
import { StaticEventsForCrawlers } from "@/components/static-events";
import { HeroSummary } from "@/components/hero-summary";
import { BrowseAllNav } from "@/components/browse-all-nav";

export const metadata: Metadata = {
  title: "Things to Do in Singapore Today — 20+ Sources",
  description:
    "Find things to do in Singapore today — concerts, exhibitions, family events, free workshops. Refreshed every 6 hours from 20+ official sources.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Things to Do in Singapore Today",
    description:
      "Find things to do in Singapore today — concerts, exhibitions, family events, free workshops. Refreshed every 6 hours from 20+ official sources.",
  },
};

export default async function Home() {
  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = getServerSupabase();
    const { data, count } = await getEvents(supabase, { date: "today", limit: 200 });
    initialEvents = data;
    initialCount = count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  return (
    <>
      <EventListJsonLd events={initialEvents} pageTitle="Things to Do in Singapore Today" />
      <HeroSummary
        events={initialEvents}
        totalCount={initialCount}
        variant="home"
        dateLabel="today"
      />
      <StaticEventsForCrawlers events={initialEvents} />
      <HomeClient initialEvents={initialEvents} initialCount={initialCount} />
      <BrowseAllNav />
    </>
  );
}
