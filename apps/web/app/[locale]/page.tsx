import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import { fetchHomeConcerts } from "@/lib/fetch-home-concerts";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import { getTranslations } from "next-intl/server";
import HomeClient from "./home-client";
import { DatasetJsonLd, EventListJsonLd } from "@/components/json-ld";
import { StaticEventsForCrawlers } from "@/components/static-events";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { buildAlternates, type Locale } from "@/i18n/routing";

// Prerendered at build time, never per request (Workers Free-plan CPU cap).
// Rules, the next-on-pages patch and the build gate: docs/deployment-and-ops.md
// → "Prerendered pages".
export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Things to Do in Singapore Today — 20+ Sources",
  description:
    "Find things to do in Singapore today — concerts, exhibitions, family events, free workshops. Refreshed daily from 20+ official sources.",
  alternates: buildAlternates("/"),
  openGraph: {
    title: "Things to Do in Singapore Today",
    description:
      "Find things to do in Singapore today — concerts, exhibitions, family events, free workshops. Refreshed daily from 20+ official sources.",
  },
};

// Inert on Cloudflare — next-on-pages has no ISR, so this does NOT refresh the
// page (#94's hope). Freshness comes from redeploys; HomeClient also refetches
// on mount.
export const revalidate = 1800;

export default async function Home({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  // The hero greeting in HeroSummary takes a literal date label and
  // lower-cases it, so we resolve "today" through the same `filters`
  // namespace the date pills use. Without this the zh page renders
  // "What's on in Singapore today" with the English suffix.
  const tFilters = await getTranslations({ locale, namespace: "filters" });
  const heroDateLabel = tFilters("today");

  let initialEvents: Event[] = [];
  let initialCount = 0;
  let initialConcerts: Event[] = [];
  let initialConcertCount = 0;
  let initialHasMore = false;
  let lastRefreshedISO: string | null = null;

  try {
    const supabase = getServerSupabase();
    // Concerts run months out, so the rail needs its OWN read — the main
    // query is date-windowed and contains none of them. Prefetched here so
    // the rail is on the first paint instead of appearing after the client
    // query resolves.
    const [{ data, count, hasMore }, concertResult] = await Promise.all([
      getEvents(supabase, { date: "today", limit: 200 }),
      fetchHomeConcerts(supabase),
    ]);
    initialConcerts = concertResult.concerts;
    initialConcertCount = concertResult.count;
    initialEvents = data;
    initialCount = count;
    initialHasMore = hasMore;
    // Most recent successful scraper run's finished_at — wired through to
    // <HeroSummary> for the inline "Updated NNm ago" tail (#108-MIN). Best
    // effort: any error keeps lastRefreshedISO null and the tail hides.
    const { data: runRow } = await supabase
      .from("scraper_runs")
      .select("finished_at")
      .eq("status", "success")
      .order("finished_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    lastRefreshedISO = runRow?.finished_at ?? null;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  return (
    <>
      <EventListJsonLd events={initialEvents} pageTitle="Things to Do in Singapore Today" />
      <DatasetJsonLd />
      <StaticEventsForCrawlers events={initialEvents} />
      <HomeClient
        initialEvents={initialEvents}
        initialCount={initialCount}
        initialConcerts={initialConcerts}
        initialConcertCount={initialConcertCount}
        initialHasMore={initialHasMore}
        heroVariant="home"
        heroDateLabel={heroDateLabel}
        lastRefreshedISO={lastRefreshedISO}
      />
      <BrowseAllNav locale={locale} />
    </>
  );
}
