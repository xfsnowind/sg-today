/**
 * Extract schema.org Event JSON-LD blocks from HTML pages.
 *
 * NatGallery pages embed exactly one `<script type="application/ld+json">`
 * containing a flat array of [Organization, BreadcrumbList, Event]. This module
 * also handles single-object payloads, `@graph` wrappers, and array-typed
 * `@type` defensively in case the CMS shape shifts.
 *
 * Roadmap I2 (2026-06-21): placeholder sanitisation lives in
 * `lib/jsonld/jsonld-event-safe.ts` — callers that need the structured
 * `ParsedEvent` shape (with diagnostic placeholder flags) should import
 * `safeParseEvent` directly. This module preserves the raw-object return
 * shape because national-gallery / sports-hub / stb downstream already
 * carry per-source fallback logic for placeholder dates (e.g.
 * `looksLikePlaceholderEnd` in national-gallery, the labelled-prose
 * fallback in sports-hub). They consult `looksLikePlaceholderInstant`
 * themselves on the date fields, keeping this extractor side-effect-free.
 */

export interface JsonLdEvent {
  "@context"?: string;
  "@type": string | string[];
  name?: string;
  startDate?: string;
  endDate?: string;
  description?: string;
  location?: {
    "@type"?: string;
    name?: string;
    address?: Record<string, unknown>;
  };
  image?: string[];
  // Allow additional fields without type errors
  [key: string]: unknown;
}

const SCRIPT_RE = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

/** `MusicEvent`, `SocialEvent`, `Festival`. `EventSeries` does not match. */
const EVENT_SUBTYPE_RE = /^(?:[A-Z][A-Za-z]*Event|Festival)$/;

function typesOf(node: JsonLdEvent): string[] {
  return [node["@type"]].flat();
}

/** Every object at the top level of a ld+json block or in a `@graph`, in page order. */
function* jsonLdNodes(html: string): Generator<JsonLdEvent> {
  for (const [, body] of html.matchAll(SCRIPT_RE)) {
    let parsed: unknown;
    try {
      // A CMS can write a BOM or a no-break space before the JSON.
      parsed = JSON.parse(body.trim());
    } catch {
      continue;
    }
    yield* nodesIn(parsed);
  }
}

function* nodesIn(value: unknown): Generator<JsonLdEvent> {
  if (Array.isArray(value)) {
    for (const item of value) yield* nodesIn(item);
  } else if (value && typeof value === "object") {
    yield value as JsonLdEvent;
    yield* nodesIn((value as JsonLdEvent)["@graph"]);
  }
}

/**
 * The page's first `Event` node, or else its one node of an Event subtype
 * (#448). Several subtype nodes are the shows of a run or the cities of a tour,
 * and one of them would give the row that show's dates, so they are not read.
 * Neither is a page that holds a run: an `EventSeries`, or any node with shows
 * in its `subEvent[]`, whose own dates and currency are the whole tour's. visitsg
 * picks the Singapore leg of those itself.
 */
export function extractEventJsonLd(html: string): JsonLdEvent | null {
  if (!html) return null;
  const nodes = [...jsonLdNodes(html)];
  const event = nodes.find((node) => typesOf(node).includes("Event"));
  if (event) return event;
  const run = (node: JsonLdEvent) =>
    typesOf(node).includes("EventSeries") ||
    (Array.isArray(node.subEvent) && node.subEvent.length > 0);
  if (nodes.some(run)) return null;
  const shows = nodes.filter((node) => typesOf(node).some((type) => EVENT_SUBTYPE_RE.test(type)));
  return shows.length === 1 ? shows[0] : null;
}
