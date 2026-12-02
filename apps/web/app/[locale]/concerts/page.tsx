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
import { HEADLINER_SOURCE, rankConcertList } from "@/lib/concert-rail-rank";
import { ConcertsClient } from "./concerts-client";

// Prerendered at build time, never per request (Workers Free-plan CPU cap).
// Rules, the next-on-pages patch and the build gate: docs/deployment-and-ops.md
// → "Prerendered pages".
export const dynamic = "force-static";

// There is no ISR, so the `now` this page renders with is the last BUILD time.
// That is why the client re-filters against a live clock (see
// concerts-client.tsx); this fetch exists for SEO and first paint.
export const revalidate = 3600;

/**
 * Server-side ceiling. `fetchAll` is deliberately NOT set: `EventFilters`
 * documents that bounded server surfaces should not use it because the payload
 * is embedded in the rendered output, and this page's HTML ships to every
 * visitor. The client refetches the complete set on mount.
 *
 * 🚨 A LIMIT interacts badly with `orderBy: "on_sale_at"`. Every thekallang
 * headliner has `on_sale_at = null`, so a release-time sort with nulls last
 * puts all of them at the TAIL of ~250 rows — and at limit 100 the SSR payload
 * contained ZERO of them (measured). First paint, the JSON-LD and
 * `StaticEventsForCrawlers` all showed community karaoke instead of Post
 * Malone, so crawlers and LLMs saw the wrong page entirely. `rankConcertList`
 * therefore has to run on the SERVER too, not just after hydration — but
 * ordering alone cannot fix a truncated fetch, so the headliners are fetched
 * explicitly (see `fetchConcertsForSsr`).
 */
const SSR_LIMIT = 100;

/** Headliner rows are few (measured 19) and must never be truncated away. */
const HEADLINER_SSR_LIMIT = 40;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "concerts" });
  return {
    title: t("pageTitle"),
    description: t("metaDescription"),
    alternates: buildAlternates("/concerts"),
    openGraph: {
      title: t("pageTitle"),
      description: t("metaDescription"),
      url:
        locale === "en" ? "https://sgtoday.sg/concerts" : `https://sgtoday.sg/${locale}/concerts`,
      type: "website",
    },
  };
}

export default async function ConcertsPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = getServerSupabase();
    // Two reads, because one bounded read cannot carry both. The release-time
    // page is what makes "just on sale" meaningful; the source-scoped read
    // guarantees the headliners are present regardless of where a null
    // release time sorts.
    const [main, headliners] = await Promise.all([
      getEvents(supabase, {
        concertsOnly: true,
        orderBy: "on_sale_at",
        limit: SSR_LIMIT,
      }),
      getEvents(supabase, {
        concertsOnly: true,
        source: HEADLINER_SOURCE,
        limit: HEADLINER_SSR_LIMIT,
      }),
    ]);
    const seen = new Set(main.data.map((e) => e.id));
    const merged = [...main.data, ...headliners.data.filter((e) => !seen.has(e.id))];
    // Same ranking the client applies, so first paint and post-hydration agree.
    initialEvents = rankConcertList(merged);
    initialCount = main.count;
  } catch {
    // Client renders the empty state if the prefetch fails.
  }

  return (
    <>
      <StaticBreadcrumbJsonLd
        items={[
          { name: "SG Today", url: "https://sgtoday.sg" },
          { name: "Concerts", url: "https://sgtoday.sg/concerts" },
        ]}
      />
      <CollectionPageJsonLd
        url="https://sgtoday.sg/concerts"
        name="Concerts & Live Music in Singapore"
        description="Upcoming concerts, gigs and live music in Singapore, with ticket release times."
        itemCount={initialCount}
      />
      {/* Concerts emit MusicEvent (a schema.org subtype of Event) via
          buildEventSchema's performer-derived type, so this list is eligible
          for music-specific rich results. */}
      <EventListJsonLd events={initialEvents} pageTitle="Concerts in Singapore" />
      <StaticEventsForCrawlers
        events={initialEvents.slice(0, 30)}
        heading="Upcoming concerts and live music in Singapore"
      />
      <ConcertsClient events={initialEvents} browseAllSlot={<BrowseAllNav locale={locale} />} />
    </>
  );
}
