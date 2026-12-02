import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import type { Event } from "@sg-today/types";
import { type Locale, buildAlternates } from "@/i18n/routing";
import { BrowseAllNav } from "@/components/browse-all-nav";
import {
  CollectionPageJsonLd,
  EventListJsonLd,
  StaticBreadcrumbJsonLd,
} from "@/components/json-ld";
import { StaticEventsForCrawlers } from "@/components/static-events";
import { isAllDayEvent, dedupExhibitionEvents } from "@/lib/event-utils";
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

export default async function ExhibitionsPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  let initialEvents: Event[] = [];

  try {
    const supabase = getServerSupabase();
    // Walk the full week of events in pages — /exhibitions is a campaign-
    // level view and must not silently drop rows when the week's
    // non-recurring event count exceeds a fixed page size. The previous
    // `limit: 200` starved sportshub midnight-start attractions whose
    // start_time sorted past the cutoff (G.E.M. on 23 May 2026).
    //
    // `offset` here paginates the non-recurring query (q1) inside
    // `getEvents`; the recurring-occurrences query (q2) now returns rows only
    // on the first page (offset 0) and runs count-only on later pages
    // (round-3 H4), so occurrences appear exactly once — no cross-page
    // duplicates to collapse. `dedupExhibitionEvents` below still folds the
    // multiple occurrences of one recurring event into a single row. The stop
    // condition is "this page added fewer than PAGE_SIZE NEW non-recurring
    // ids", driven purely by q1's pagination.
    //
    // MAX_PAGES is a safety valve, not a feature cap.
    const PAGE_SIZE = 200;
    const MAX_PAGES = 50;
    const all: Event[] = [];
    const seenNonRecurringIds = new Set<string>();
    for (let page = 0; page < MAX_PAGES; page++) {
      const { data } = await getEvents(supabase, {
        date: "week",
        offset: page * PAGE_SIZE,
        limit: PAGE_SIZE,
      });
      let newIds = 0;
      for (const e of data) {
        all.push(e);
        if (!e._occurrence_date && !seenNonRecurringIds.has(e.id)) {
          seenNonRecurringIds.add(e.id);
          newIds++;
        }
      }
      if (newIds < PAGE_SIZE) break;
    }
    // Dedup occurrence-expanded rows into one row per event.id BEFORE the rest
    // of the page sees the data. /exhibitions is a campaign-level view; a Daily
    // Mandai event or a year-long NatGallery tour should render once with its
    // true series window, not N times for each occurrence in the week.
    initialEvents = dedupExhibitionEvents(all);
  } catch {
    // Client renders empty-state if SSG prefetch fails
  }

  const exhibitions = initialEvents.filter((e) => isAllDayEvent(e));

  return (
    <>
      {/* Home → Exhibitions trail (#12) — parity with the [date]/[category]
          cells, which all emit BreadcrumbList via BreadcrumbListJsonLd. */}
      <StaticBreadcrumbJsonLd
        items={[
          { name: "SG Today", url: "https://sgtoday.sg" },
          { name: "Exhibitions", url: "https://sgtoday.sg/exhibitions" },
        ]}
      />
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
      <ExhibitionsClient events={initialEvents} browseAllSlot={<BrowseAllNav locale={locale} />} />
    </>
  );
}
