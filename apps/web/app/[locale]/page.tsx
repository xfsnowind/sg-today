import { getServerSupabase } from "@/lib/supabase-server";
import type { Event } from "@sg-today/types";
import { EMPTY_PREFETCH, eventsForCrawlers, prefetchHome } from "@/lib/prefetch-home";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import HomeClient from "./home-client";
import { DatasetJsonLd, EventListJsonLd } from "@/components/json-ld";
import { StaticEventsForCrawlers } from "@/components/static-events";
import { BrowseAllNav } from "@/components/browse-all-nav";
import type { Locale } from "@/i18n/routing";
import { pageMetadata } from "@/lib/page-metadata";
import { stopDeployOnFailedRead } from "@/lib/prerender-read";

// Prerendered at build time, never per request (Workers Free-plan CPU cap).
// Rules, the next-on-pages patch and the build gate: docs/deployment-and-ops.md
// → "Prerendered pages".
export const dynamic = "force-static";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "seo" });
  return pageMetadata({
    locale,
    path: "/",
    title: t("home.title"),
    ogTitle: t("home.ogTitle"),
    description: t("home.description"),
  });
}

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
  const tSeo = await getTranslations({ locale, namespace: "seo" });

  let prefetched = EMPTY_PREFETCH;
  let forCrawlers: Event[] = [];
  let lastRefreshedISO: string | null = null;

  try {
    const supabase = getServerSupabase();
    prefetched = await prefetchHome(supabase, { date: "today" });
    forCrawlers = await eventsForCrawlers(supabase, { date: "today" }, prefetched);
    // Most recent successful scraper run's finished_at — wired through to
    // <HeroSummary> for the inline "Updated NNm ago" tail (#108-MIN). Best
    // effort: any error keeps lastRefreshedISO null and the tail hides. It does
    // not stop a deploy either, because the page still has its events.
    const { data: runRow } = await supabase
      .from("scraper_runs")
      .select("finished_at")
      .eq("status", "success")
      .order("finished_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    lastRefreshedISO = runRow?.finished_at ?? null;
  } catch (error) {
    stopDeployOnFailedRead(error);
    // Client will fetch on mount if server-side prefetch fails
  }

  return (
    <>
      <EventListJsonLd events={forCrawlers} pageTitle={tSeo("home.ogTitle")} locale={locale} />
      <DatasetJsonLd />
      <StaticEventsForCrawlers events={forCrawlers} />
      <HomeClient
        {...prefetched}
        heroVariant="home"
        heroDateLabel={heroDateLabel}
        lastRefreshedISO={lastRefreshedISO}
      />
      <BrowseAllNav locale={locale} />
    </>
  );
}
