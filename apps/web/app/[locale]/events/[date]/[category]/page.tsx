import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import { fetchHomeConcerts } from "@/lib/fetch-home-concerts";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "@/app/[locale]/home-client";
import { EventListJsonLd, BreadcrumbListJsonLd } from "@/components/json-ld";
import { StaticEventsForCrawlers } from "@/components/static-events";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { RelatedLinks } from "@/components/related-links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  DATES,
  CATEGORIES,
  DATE_LABELS,
  DATE_MESSAGE_KEYS,
  CATEGORY_LABELS,
  type DateParam,
  type CategoryParam,
} from "@/lib/ssg-constants";
import { routing, type Locale } from "@/i18n/routing";
import { pageMetadata } from "@/lib/page-metadata";

// Cloudflare Pages / next-on-pages: use force-static so Vercel emits pre-rendered HTML
// (no serverless ISR function) that next-on-pages can serve as static assets.
export const dynamic = "force-static";
export const revalidate = 1800;

function isValidDate(d: string): d is DateParam {
  return DATES.includes(d as DateParam);
}

function isValidCategory(c: string): c is CategoryParam {
  return CATEGORIES.includes(c as CategoryParam);
}

export function generateStaticParams() {
  // Include locale so next-on-pages recognises all [locale]/events/[date]/[category] paths
  // as truly pre-rendered static HTML (required for Cloudflare Pages / next-on-pages).
  const params: { locale: string; date: string; category: string }[] = [];
  for (const locale of routing.locales) {
    for (const date of DATES) {
      for (const category of CATEGORIES) {
        params.push({ locale, date, category });
      }
    }
  }
  return params;
}

/** Translated labels and SEO strings for one cell (`seo` messages). */
async function cellCopy(locale: Locale, date: DateParam, category: CategoryParam) {
  const t = await getTranslations({ locale, namespace: "seo" });
  const dateLabel = t(`dates.${DATE_MESSAGE_KEYS[date]}`);
  const categoryLabel = t(`categories.${category}`);
  return {
    t,
    dateLabel,
    categoryLabel,
    title: t("categoryTitle", { category: categoryLabel, date: dateLabel }),
    description: t("categoryDescription", {
      category: categoryLabel,
      categoryLower: categoryLabel.toLowerCase(),
      date: dateLabel,
      dateLower: dateLabel.toLowerCase(),
      keywords: t(`categoryKeywords.${category}`),
    }),
  };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale; date: string; category: string }>;
}): Promise<Metadata> {
  const { locale, date, category } = await params;
  if (!isValidDate(date) || !isValidCategory(category)) return {};

  const { title, description } = await cellCopy(locale, date, category);
  return pageMetadata({ locale, path: `/events/${date}/${category}`, title, description });
}

export default async function DateCategoryPage({
  params,
}: {
  params: Promise<{ locale: string; date: string; category: string }>;
}) {
  const { locale, date, category } = await params;
  if (!isValidDate(date) || !isValidCategory(category)) notFound();

  let initialEvents: Event[] = [];
  let initialCount = 0;
  let initialConcerts: Event[] = [];
  let initialConcertCount = 0;
  let initialHasMore = false;

  try {
    const supabase = getServerSupabase();
    // The rail needs its own read: the main query is date-windowed and
    // concerts run months out, so none of them appear in it. `category` is
    // inherited so a category page does not show an unrelated rail.
    const [{ data, count, hasMore }, concertResult] = await Promise.all([
      getEvents(supabase, {
        date,
        category,
        limit: 200,
      }),
      fetchHomeConcerts(supabase, { category }),
    ]);
    initialEvents = data;
    initialCount = count;
    initialHasMore = hasMore;
    initialConcerts = concertResult.concerts;
    initialConcertCount = concertResult.count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  const copy = await cellCopy(locale as Locale, date, category);
  const { dateLabel, categoryLabel } = copy;

  return (
    <>
      <EventListJsonLd events={initialEvents} pageTitle={copy.title} locale={locale as Locale} />
      <BreadcrumbListJsonLd
        date={date}
        category={category}
        localized={{
          locale: locale as Locale,
          home: copy.t("breadcrumbHome"),
          dateLabel,
          categoryLabel,
        }}
      />
      {/* English on every locale by design (i18n spec, Decision 7.4). */}
      <StaticEventsForCrawlers
        events={initialEvents}
        heading={`${CATEGORY_LABELS[category]} Events in Singapore ${DATE_LABELS[date]}`}
      />
      <HomeClient
        initialEvents={initialEvents}
        initialCount={initialCount}
        initialConcerts={initialConcerts}
        initialConcertCount={initialConcertCount}
        initialHasMore={initialHasMore}
        initialDate={date}
        initialCategory={category}
        heroVariant="date-category"
        heroDateLabel={dateLabel}
        heroCategoryLabel={categoryLabel}
      />
      <RelatedLinks date={date} category={category} locale={locale as Locale} />
      <BrowseAllNav locale={locale as Locale} />
    </>
  );
}
