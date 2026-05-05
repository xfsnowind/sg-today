import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import type { Event } from "@sg-today/types";
import { type Locale, buildAlternates } from "@/i18n/routing";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { CollectionPageJsonLd, EventListJsonLd } from "@/components/json-ld";
import { StaticEventsForCrawlers } from "@/components/static-events";
import { isAllDayEvent, dedupExhibitionEvents } from "@/lib/event-utils";
import { ExhibitionsClient } from "./exhibitions-client";

// Cloudflare Pages / next-on-pages requires Edge Runtime for all non-fully-static routes.
// next-intl v4 + supabase-js are both edge-compatible. Revalidation is handled via the
// Cloudflare Pages deploy hook after each scrape (no ISR needed).
export const runtime = "edge";
export const revalidate = 3600;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "exhibitions" });
  return {
    title: t("pageTitle"),
    description: t("metaDescription"),
    alternates: buildAlternates("/exhibitions"),
    openGraph: {
      title: t("pageTitle"),
      description: t("metaDescription"),
      url:
        locale === "en"
          ? "https://sgtoday.sg/exhibitions"
          : `https://sgtoday.sg/${locale}/exhibitions`,
      type: "website",
    },
  };
}

export default async function ExhibitionsPage() {
  let initialEvents: Event[] = [];

  try {
    const supabase = getServerSupabase();
    const { data } = await getEvents(supabase, { date: "week", limit: 200 });
    // Dedup occurrence-expanded rows into one row per event.id BEFORE the rest
    // of the page sees the data. /exhibitions is a campaign-level view; a Daily
    // Mandai event or a year-long NatGallery tour should render once with its
    // true series window, not N times for each occurrence in the week.
    initialEvents = dedupExhibitionEvents(data);
  } catch {
    // Client renders empty-state if SSG prefetch fails
  }

  const exhibitions = initialEvents.filter((e) => isAllDayEvent(e));

  return (
    <>
      <CollectionPageJsonLd
        url="https://sgtoday.sg/exhibitions"
        name="Exhibitions & Attractions in Singapore"
        description="All exhibitions, museums, gardens, and attractions running in Singapore."
        itemCount={exhibitions.length}
      />
      {/*
        Per-event ItemList (#105) — gives /exhibitions the same rich-result
        eligibility as the [date]/[category] cells. CollectionPageJsonLd
        above carries the page-level scaffold; EventListJsonLd here carries
        the actual Event[] payload with venue, organizer, offers, etc.
      */}
      <EventListJsonLd events={exhibitions} pageTitle="Exhibitions in Singapore" />
      <StaticEventsForCrawlers
        events={exhibitions.slice(0, 30)}
        heading="Exhibitions and attractions in Singapore"
      />
      <ExhibitionsClient events={initialEvents} browseAllSlot={<BrowseAllNav />} />
    </>
  );
}
