import type { Event } from "@sg-today/types";
import { buildEventSchema, buildBreadcrumbSchema, escapeJsonLd } from "@/lib/event-utils";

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

export function WebsiteJsonLd() {
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: "SG Today",
        url: "https://sgtoday.sg",
        description: "Discover events happening today across Singapore",
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: "https://sgtoday.sg/?q={search_term_string}",
          },
          "query-input": "required name=search_term_string",
        },
      }}
    />
  );
}

export function EventListJsonLd({ events, pageTitle }: { events: Event[]; pageTitle: string }) {
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "ItemList",
        name: pageTitle,
        itemListElement: events.slice(0, 10).map((event, i) => ({
          "@type": "ListItem",
          position: i + 1,
          item: buildEventSchema(event),
        })),
      }}
    />
  );
}

export function BreadcrumbListJsonLd({ date, category }: { date: string; category?: string }) {
  return <JsonLd schema={buildBreadcrumbSchema(date, category)} />;
}

export function OrganizationJsonLd() {
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "Organization",
        name: "SG Today",
        url: "https://sgtoday.sg",
        logo: "https://sgtoday.sg/apple-icon",
        sameAs: [
          "https://www.instagram.com/sgtoday.sg",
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

export function FAQPageJsonLd({ items }: { items: { question: string; plainAnswer: string }[] }) {
  return (
    <JsonLd
      schema={{
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: items.map((i) => ({
          "@type": "Question",
          name: i.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: i.plainAnswer,
          },
        })),
      }}
    />
  );
}
