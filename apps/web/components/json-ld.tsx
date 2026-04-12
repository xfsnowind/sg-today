import type { Event } from "@sg-today/types";

// JSON-LD helpers for Google Rich Results structured data.
// Content is server-generated from our own data (not user input) — no XSS risk.

function JsonLd({ schema }: { schema: object }) {
  // Escape </script> sequences to prevent early tag termination
  const json = JSON.stringify(schema).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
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
          item: {
            "@type": "Event",
            name: event.title,
            startDate: event.start_time,
            ...(event.end_time ? { endDate: event.end_time } : {}),
            location: {
              "@type": "Place",
              name: event.venue?.name ?? "Singapore",
              address: { "@type": "PostalAddress", addressCountry: "SG" },
            },
            ...(event.source_url ? { url: event.source_url } : {}),
            eventStatus: "https://schema.org/EventScheduled",
            eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
            organizer: { "@type": "Organization", name: event.source },
            ...(event.is_free
              ? {
                  isAccessibleForFree: true,
                  offers: { "@type": "Offer", price: 0, priceCurrency: "SGD" },
                }
              : {}),
          },
        })),
      }}
    />
  );
}
