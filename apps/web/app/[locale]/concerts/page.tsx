import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { getServerSupabase } from "@/lib/supabase-server";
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
import { EMPTY_CONCERTS, prefetchConcerts } from "@/lib/prefetch-concerts";
import { ConcertsClient } from "./concerts-client";

// Prerendered at build time, never per request (Workers Free-plan CPU cap).
// Rules, the next-on-pages patch and the build gate: docs/deployment-and-ops.md
// → "Prerendered pages".
//
// The `now` this page renders with is the last BUILD time. That is why the
// client re-filters against a live clock (see concerts-client.tsx); this fetch
// exists for SEO and first paint.
export const dynamic = "force-static";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "concerts" });
  return pageMetadata({
    locale,
    path: "/concerts",
    title: t("pageTitle"),
    description: t("metaDescription"),
  });
}

export default async function ConcertsPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  const tSeo = await getTranslations({ locale, namespace: "seo" });
  const tNav = await getTranslations({ locale, namespace: "nav" });
  let concerts = EMPTY_CONCERTS;
  try {
    concerts = await prefetchConcerts(getServerSupabase());
  } catch (error) {
    stopDeployOnFailedRead(error);
    // Client renders the empty state if the prefetch fails.
  }

  return (
    <>
      <StaticBreadcrumbJsonLd
        items={[
          { name: "SG Today", url: absoluteUrl("/", locale) },
          { name: tNav("concerts"), url: absoluteUrl("/concerts", locale) },
        ]}
      />
      <CollectionPageJsonLd
        url={absoluteUrl("/concerts", locale)}
        name={tSeo("concertsCollection")}
        description={tSeo("concertsCollectionDescription")}
        itemCount={concerts.count}
        locale={locale}
      />
      {/* Concerts emit MusicEvent (a schema.org subtype of Event) via
          buildEventSchema's performer-derived type, so this list is eligible
          for music-specific rich results. */}
      <EventListJsonLd events={concerts.events} pageTitle={tSeo("concertsList")} locale={locale} />
      <StaticEventsForCrawlers
        events={concerts.events.slice(0, 30)}
        heading="Upcoming concerts and live music in Singapore"
      />
      <ConcertsClient
        events={concerts.events}
        leftOut={concerts.leftOut}
        browseAllSlot={<BrowseAllNav locale={locale} />}
      />
    </>
  );
}
