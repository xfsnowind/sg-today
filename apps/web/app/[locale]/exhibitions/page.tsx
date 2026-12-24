import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { getServerSupabase } from "@/lib/supabase-server";
import { fetchExhibitionWeek } from "@/lib/fetch-exhibition-week";
import { firstEventsFirst } from "@/lib/fetch-first-events";
import type { Event } from "@sg-today/types";
import type { Locale } from "@/i18n/routing";
import { absoluteUrl, pageMetadata } from "@/lib/page-metadata";
import { stopDeployOnFailedRead } from "@/lib/prerender-read";
import { BrowseAllNav } from "@/components/browse-all-nav";
import {
  CollectionPageJsonLd,
  EventListJsonLd,
  StaticBreadcrumbJsonLd,
} from "@/components/json-ld";
import { StaticEventsForCrawlers } from "@/components/static-events";
import { isAllDayEvent } from "@/lib/events/classify";
import { ExhibitionsClient } from "./exhibitions-client";

// Prerendered at build time, never per request (Workers Free-plan CPU cap).
// Rules, the next-on-pages patch and the build gate: docs/deployment-and-ops.md
// → "Prerendered pages".
export const dynamic = "force-static";

// Inert on Cloudflare (no ISR) — freshness comes from redeploys.
export const revalidate = 3600;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "exhibitions" });
  return pageMetadata({
    locale,
    path: "/exhibitions",
    title: t("pageTitle"),
    description: t("metaDescription"),
  });
}

export default async function ExhibitionsPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  const tSeo = await getTranslations({ locale, namespace: "seo" });
  const tNav = await getTranslations({ locale, namespace: "nav" });
  let initialEvents: Event[] = [];

  try {
    initialEvents = await fetchExhibitionWeek(getServerSupabase());
  } catch (error) {
    stopDeployOnFailedRead(error);
    // Client renders empty-state if SSG prefetch fails
  }

  // For the two lists that are cut. A crawler reads what opens this week, then what
  // closes first, and not the shows that have run longest (#783).
  const exhibitions = firstEventsFirst(
    initialEvents.filter((e) => isAllDayEvent(e)),
    "week",
  );

  return (
    <>
      {/* Home → Exhibitions trail (#12) — parity with the [date]/[category]
          cells, which all emit BreadcrumbList via BreadcrumbListJsonLd. */}
      <StaticBreadcrumbJsonLd
        items={[
          { name: "SG Today", url: absoluteUrl("/", locale) },
          { name: tNav("exhibitions"), url: absoluteUrl("/exhibitions", locale) },
        ]}
      />
      <CollectionPageJsonLd
        url={absoluteUrl("/exhibitions", locale)}
        name={tSeo("exhibitionsCollection")}
        description={tSeo("exhibitionsCollectionDescription")}
        itemCount={exhibitions.length}
        locale={locale}
      />
      {/*
        Per-event ItemList (#105) — gives /exhibitions the same rich-result
        eligibility as the [date]/[category] cells. CollectionPageJsonLd
        above carries the page-level scaffold; EventListJsonLd here carries
        the actual Event[] payload with venue, organizer, offers, etc.
      */}
      <EventListJsonLd events={exhibitions} pageTitle={tSeo("exhibitionsList")} locale={locale} />
      <StaticEventsForCrawlers
        events={exhibitions.slice(0, 30)}
        heading="Exhibitions and attractions in Singapore"
        allDay
      />
      <ExhibitionsClient events={initialEvents} browseAllSlot={<BrowseAllNav locale={locale} />} />
    </>
  );
}
