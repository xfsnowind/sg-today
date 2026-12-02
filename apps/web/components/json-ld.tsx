import type { Event } from "@sg-today/types";
import { buildEventSchema, buildBreadcrumbSchema, escapeJsonLd } from "@/lib/event-utils";
import type { Locale } from "@/i18n/routing";
import { localeToBCP47 } from "@/lib/format-date";
import { absoluteUrl } from "@/lib/page-metadata";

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
  const searchPathPrefix = locale === "en" ? "" : `/${locale}`;
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: "SG Today",
        url: "https://sgtoday.sg",
        inLanguage,
        description,
        publisher: { "@id": "https://sgtoday.sg/#organization" },
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: `https://sgtoday.sg${searchPathPrefix}/?search={search_term_string}`,
          },
          "query-input": "required name=search_term_string",
        },
      }}
    />
  );
}

export function EventListJsonLd({
  events,
  pageTitle,
  locale = "en",
}: {
  events: Event[];
  pageTitle: string;
  locale?: Locale;
}) {
  const items = events.slice(0, 50);
  // Newest event's updated_at acts as the page's freshness signal. When the
  // event list is empty or has no parseable timestamps, OMIT dateModified
  // entirely — falling back to a per-request `new Date()` makes empty cells
  // emit a fresh dateModified every revalidate cycle, which Google reads as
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
    about: { "@id": "https://sgtoday.sg/#organization" },
    speakable: {
      "@type": "SpeakableSpecification",
      cssSelector: ["h1", "p[data-speakable]"],
    },
    mainEntity: {
      "@type": "ItemList",
      name: pageTitle,
      numberOfItems: items.length,
      itemListOrder: "https://schema.org/ItemListOrderAscending",
      itemListElement: items.map((event, i) => ({
        "@type": "ListItem",
        position: i + 1,
        item: buildEventSchema(event),
      })),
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
        "@id": "https://sgtoday.sg/#organization",
        name: "SG Today",
        url: "https://sgtoday.sg",
        logo: {
          "@type": "ImageObject",
          url: "https://sgtoday.sg/apple-icon",
        },
        description:
          "Non-commercial Singapore event aggregator. Daily-fresh listings of concerts, exhibitions, workshops, family activities and free events from 20+ official sources.",
        foundingDate: "2026-04",
        founder: { "@id": "https://sgtoday.sg/#founder" },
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
        "@id": "https://sgtoday.sg/#founder",
        name: "SG Today Team",
        url: "https://sgtoday.sg/about",
        worksFor: { "@id": "https://sgtoday.sg/#organization" },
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
        "@id": "https://sgtoday.sg/#dataset",
        name: "SG Today — Singapore Events Dataset",
        description:
          "Aggregated factual metadata (title, date, venue, category, price) for public events happening in Singapore. Refreshed daily from 20+ official sources including Eventbrite, SISTIC, NParks, NLB, OnePA, Esplanade, National Gallery and Gardens by the Bay.",
        url: "https://sgtoday.sg",
        license: "https://sgtoday.sg/about",
        isAccessibleForFree: true,
        keywords: [
          "Singapore events",
          "things to do Singapore",
          "exhibitions Singapore",
          "concerts Singapore",
          "free events Singapore",
          "family activities Singapore",
        ],
        creator: { "@id": "https://sgtoday.sg/#organization" },
        publisher: { "@id": "https://sgtoday.sg/#organization" },
        spatialCoverage: { "@type": "Place", name: "Singapore" },
        temporalCoverage: "rolling",
        distribution: [
          {
            "@type": "DataDownload",
            encodingFormat: "application/rss+xml",
            contentUrl: "https://sgtoday.sg/feed.xml",
            name: "RSS feed of latest events",
          },
          {
            "@type": "DataDownload",
            encodingFormat: "text/plain",
            contentUrl: "https://sgtoday.sg/data-sources.txt",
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
        about: { "@id": "https://sgtoday.sg/#organization" },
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
        isPartOf: { "@type": "WebSite", url: "https://sgtoday.sg", name: "SG Today" },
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
