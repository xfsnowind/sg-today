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
import { ConcertsClient } from "./concerts-client";

// Cloudflare Pages / next-on-pages requires Edge Runtime for all non-fully-static
// routes. Revalidation is handled by the Cloudflare Pages deploy hook after each
// scrape — there is no ISR, so the `now` this page renders with is the last BUILD
// time. That is why the client re-filters against a live clock (see
// concerts-client.tsx); this fetch exists for SEO and first paint.
export const runtime = "edge";
export const revalidate = 3600;

/**
 * Server-side ceiling. `fetchAll` is deliberately NOT set: `EventFilters`
 * documents that bounded server surfaces should not use it because the payload
 * is embedded in the rendered output, and this page's HTML ships to every
 * visitor. The client refetches the complete set on mount.
 */
const SSR_LIMIT = 100;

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

export default async function ConcertsPage() {
  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = getServerSupabase();
    const { data, count } = await getEvents(supabase, {
      concertsOnly: true,
      orderBy: "on_sale_at",
      limit: SSR_LIMIT,
    });
    initialEvents = data;
    initialCount = count;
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
      <ConcertsClient events={initialEvents} browseAllSlot={<BrowseAllNav />} />
    </>
  );
}
