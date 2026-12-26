import type { Event } from "@sg-today/types";
import { buildEventSchema, buildBreadcrumbSchema, escapeJsonLd } from "@/lib/seo/event-schema";
import type { Locale } from "@/i18n/routing";
import { localeToBCP47 } from "@/lib/format-date";
import { SITE_URL, absoluteUrl } from "@/lib/page-metadata";
import { SOURCE_COUNT } from "@/lib/source-utils";
import { MAX_LISTED_EVENTS } from "@/lib/ssg-constants";

// JSON-LD helpers for Google Rich Results structured data.
// Content is server-generated from our own data (not user input) — no XSS risk.

function JsonLd({ schema }: { schema: object }) {
  // Escape </script> sequences to prevent early tag termination
  const json = escapeJsonLd(JSON.stringify(schema));
  return (
    <script
      type="application/ld+json"
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: json }}
    />
  );
}

export function WebsiteJsonLd({
  locale = "en",
  description = "Discover events happening today across Singapore",
}: { locale?: Locale; description?: string } = {}) {
  const inLanguage = localeToBCP47(locale);
  // No `potentialAction: SearchAction`. Google retired the sitelinks search
  // box in November 2024, and Googlebot kept crawling the urlTemplate as a
  // page (`/?q={search_term_string}`, `/zh?search=…`, `/zh/?search=…` in
  // Search Console, 2026-12-07).
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: "SG Today",
        url: SITE_URL,
        inLanguage,
        description,
        publisher: { "@id": `${SITE_URL}/#organization` },
      }}
    />
  );
}

/** The first {@link MAX_LISTED_EVENTS} of `events`, in the order they come. */
function eventItems(events: Event[]) {
  const items: ReturnType<typeof buildEventSchema>[] = [];
  const inSchedule = new Set<string>();
  for (const event of events) {
    if (items.length === MAX_LISTED_EVENTS) break;
    const item = buildEventSchema(event);
    // A schedule stands for every session of its series, so each session would
    // be the same item again (#783).
    if (item.eventSchedule) {
      if (inSchedule.has(event.id)) continue;
      inSchedule.add(event.id);
    }
    items.push(item);
  }
  return items;
}

/**
 * The list is cut, so the date pages and /exhibitions pass theirs in the order of
 * `firstEventsFirst` (#783, #810).
 */
export function EventListJsonLd({
  events,
  pageTitle,
  locale = "en",
}: {
  events: Event[];
  pageTitle: string;
  locale?: Locale;
}) {
  const items = eventItems(events);
  // Newest event's updated_at acts as the page's freshness signal. When the
  // event list is empty or has no parseable timestamps, OMIT dateModified
  // entirely — falling back to a per-request `new Date()` makes empty cells
  // emit a fresh dateModified on every deploy, which Google reads as
  // a thin-update signal (#109).
  let newest = 0;
  for (const e of events) {
    const t = e.updated_at ? Date.parse(e.updated_at) : NaN;
    if (!isNaN(t) && t > newest) newest = t;
  }
  // Speakable schema flags the citation paragraph rendered by <HeroSummary>
  // (`p[data-speakable]`) so voice assistants and AI overviews can surface
  // the answer-shaped sentence (#102).
  const pageInLanguage = localeToBCP47(locale);
  const schema: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: pageTitle,
    inLanguage: pageInLanguage,
    about: { "@id": `${SITE_URL}/#organization` },
    speakable: {
      "@type": "SpeakableSpecification",
      cssSelector: ["h1", "p[data-speakable]"],
    },
    mainEntity: {
      "@type": "ItemList",
      name: pageTitle,
      numberOfItems: items.length,
      itemListOrder: "https://schema.org/ItemListOrderAscending",
      itemListElement: items.map((item, i) => ({ "@type": "ListItem", position: i + 1, item })),
    },
  };
  if (newest > 0) schema.dateModified = new Date(newest).toISOString();
  return <JsonLd schema={schema} />;
}

export function BreadcrumbListJsonLd({
  date,
  category,
  localized,
}: {
  date: string;
  category?: string;
  localized?: Parameters<typeof buildBreadcrumbSchema>[2];
}) {
  return <JsonLd schema={buildBreadcrumbSchema(date, category, localized)} />;
}

export function StaticBreadcrumbJsonLd({ items }: { items: { name: string; url: string }[] }) {
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: items.map((item, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: item.name,
          item: item.url,
        })),
      }}
    />
  );
}

export function OrganizationJsonLd() {
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: "SG Today",
        url: SITE_URL,
        logo: {
          "@type": "ImageObject",
          url: `${SITE_URL}/apple-icon`,
        },
        description: `Non-commercial Singapore event aggregator. Daily-fresh listings of concerts, exhibitions, workshops, family activities and free events from ${SOURCE_COUNT} official sources.`,
        foundingDate: "2026-04",
        founder: { "@id": `${SITE_URL}/#founder` },
        email: "ops@sgtoday.sg",
        knowsAbout: [
          "Singapore events",
          "concerts in Singapore",
          "exhibitions in Singapore",
          "family activities Singapore",
          "free things to do Singapore",
          "workshops Singapore",
        ],
        areaServed: { "@type": "Country", name: "Singapore" },
        sameAs: [
          "https://www.instagram.com/sgtodaysg/",
          "https://www.facebook.com/profile.php?id=61589266501043",
          "https://www.xiaohongshu.com/user/profile/6990235d000000002101375b",
        ],
        contactPoint: {
          "@type": "ContactPoint",
          email: "ops@sgtoday.sg",
          contactType: "customer support",
          availableLanguage: ["en", "zh"],
        },
      }}
    />
  );
}

// Founder Person schema — referenced by Organization.founder (#104). Adds
// the E-E-A-T "Experience" axis to AI / LLM crawlers and Google's knowledge
// panel: a real human stands behind the aggregator, not just a brand. Mounted
// alongside Organization on /about so the ID resolves on the same page.
export function PersonJsonLd() {
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "Person",
        "@id": `${SITE_URL}/#founder`,
        name: "SG Today Team",
        url: `${SITE_URL}/about`,
        worksFor: { "@id": `${SITE_URL}/#organization` },
        knowsAbout: [
          "Singapore events",
          "event aggregation",
          "Singapore arts and culture",
          "Singapore family activities",
        ],
      }}
    />
  );
}

// Dataset schema (#112) — exposes /feed.xml + /data-sources.txt as machine-
// readable distributions of the underlying events dataset. Helps LLM crawlers
// answer "is this a queryable structured source?" with one fetch and gives
// Google Dataset Search a foothold. Refreshed-every-6-hours cadence matches
// `temporalCoverage` and `creator.url`.
export function DatasetJsonLd() {
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "Dataset",
        "@id": `${SITE_URL}/#dataset`,
        name: "SG Today — Singapore Events Dataset",
        description: `Aggregated factual metadata (title, date, venue, category, price) for public events happening in Singapore. Refreshed daily from ${SOURCE_COUNT} official sources including Eventbrite, SISTIC, NParks, NLB, OnePA, Esplanade, National Gallery and Gardens by the Bay.`,
        url: SITE_URL,
        license: `${SITE_URL}/about`,
        isAccessibleForFree: true,
        keywords: [
          "Singapore events",
          "things to do Singapore",
          "exhibitions Singapore",
          "concerts Singapore",
          "free events Singapore",
          "family activities Singapore",
        ],
        creator: { "@id": `${SITE_URL}/#organization` },
        publisher: { "@id": `${SITE_URL}/#organization` },
        spatialCoverage: { "@type": "Place", name: "Singapore" },
        temporalCoverage: "rolling",
        distribution: [
          {
            "@type": "DataDownload",
            encodingFormat: "application/rss+xml",
            contentUrl: `${SITE_URL}/feed.xml`,
            name: "RSS feed of latest events",
          },
          {
            "@type": "DataDownload",
            encodingFormat: "text/plain",
            contentUrl: `${SITE_URL}/data-sources.txt`,
            name: "Source manifest (flat-text scraper inventory)",
          },
        ],
      }}
    />
  );
}

export function FAQPageJsonLd({
  items,
  locale = "en",
}: {
  items: { id?: string; question: string; plainAnswer: string }[];
  locale?: Locale;
}) {
  const page = absoluteUrl("/faq", locale);
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "@id": `${page}#faq`,
        inLanguage: localeToBCP47(locale),
        about: { "@id": `${SITE_URL}/#organization` },
        mainEntity: items.map((i) => ({
          "@type": "Question",
          ...(i.id ? { "@id": `${page}#${i.id}` } : {}),
          name: i.question,
          acceptedAnswer: {
            "@type": "Answer",
            ...(i.id ? { "@id": `${page}#${i.id}-a` } : {}),
            text: i.plainAnswer,
          },
        })),
      }}
    />
  );
}

export function CollectionPageJsonLd({
  url,
  name,
  description,
  itemCount,
  locale = "en",
}: {
  url: string;
  name: string;
  description: string;
  itemCount: number;
  locale?: Locale;
}) {
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        url,
        name,
        description,
        inLanguage: localeToBCP47(locale),
        isPartOf: { "@type": "WebSite", url: SITE_URL, name: "SG Today" },
        // Speakable schema flags H1 + visible lede paragraph for voice
        // assistants and AI overviews (#102).
        speakable: {
          "@type": "SpeakableSpecification",
          cssSelector: ["h1", "p[data-speakable]"],
        },
        mainEntity: { "@type": "ItemList", numberOfItems: itemCount },
      }}
    />
  );
}
