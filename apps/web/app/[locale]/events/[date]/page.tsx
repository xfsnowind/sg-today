import { getServerSupabase } from "@/lib/supabase-server";
import type { Event } from "@sg-today/types";
import { EMPTY_PREFETCH, eventsForCrawlers, prefetchHome } from "@/lib/prefetch-home";
import type { Metadata } from "next";
import HomeClient from "@/app/[locale]/home-client";
import { EventListJsonLd, BreadcrumbListJsonLd } from "@/components/json-ld";
import { StaticEventsForCrawlers } from "@/components/static-events";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { RelatedLinks } from "@/components/related-links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { DATES, DATE_LABELS, DATE_MESSAGE_KEYS, isDateParam } from "@/lib/ssg-constants";
import { routing, type Locale } from "@/i18n/routing";
import { pageMetadata } from "@/lib/page-metadata";
import { stopDeployOnFailedRead } from "@/lib/prerender-read";

// Cloudflare Pages / next-on-pages: use force-static so Vercel emits pre-rendered HTML
// (no serverless ISR function) that next-on-pages can serve as static assets.
export const dynamic = "force-static";
export const revalidate = 1800;

export function generateStaticParams() {
  // Include locale so next-on-pages recognises all [locale]/events/[date] paths as
  // truly pre-rendered static HTML (required for Cloudflare Pages / next-on-pages).
  return routing.locales.flatMap((locale) => DATES.map((date) => ({ locale, date })));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale; date: string }>;
}): Promise<Metadata> {
  const { locale, date } = await params;
  if (!isDateParam(date)) return {};

  const t = await getTranslations({ locale, namespace: "seo" });
  const key = DATE_MESSAGE_KEYS[date];
  return pageMetadata({
    locale,
    path: `/events/${date}`,
    title: t("dateTitle", { date: t(`dates.${key}`) }),
    description: t(`dateDescriptions.${key}`),
  });
}

export default async function DatePage({
  params,
}: {
  params: Promise<{ locale: string; date: string }>;
}) {
  const { locale, date } = await params;
  if (!isDateParam(date)) notFound();

  let prefetched = EMPTY_PREFETCH;
  let forCrawlers: Event[] = [];
  try {
    const supabase = getServerSupabase();
    prefetched = await prefetchHome(supabase, { date });
    forCrawlers = await eventsForCrawlers(supabase, { date }, prefetched);
  } catch (error) {
    stopDeployOnFailedRead(error);
    // Client will fetch on mount if server-side prefetch fails
  }

  const t = await getTranslations({ locale: locale as Locale, namespace: "seo" });
  const dateLabel = t(`dates.${DATE_MESSAGE_KEYS[date]}`);
  const pageTitle = t("dateTitle", { date: dateLabel });

  return (
    <>
      <EventListJsonLd events={forCrawlers} pageTitle={pageTitle} locale={locale as Locale} />
      <BreadcrumbListJsonLd
        date={date}
        localized={{ locale: locale as Locale, home: t("breadcrumbHome"), dateLabel }}
      />
      {/* English on every locale by design (i18n spec, Decision 7.4). */}
      <StaticEventsForCrawlers
        events={forCrawlers}
        heading={`Singapore Events ${DATE_LABELS[date]}`}
      />
      <HomeClient {...prefetched} initialDate={date} heroVariant="date" heroDateLabel={dateLabel} />
      <RelatedLinks date={date} locale={locale as Locale} />
      <BrowseAllNav locale={locale as Locale} />
    </>
  );
}
