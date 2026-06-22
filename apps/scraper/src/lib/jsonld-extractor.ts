/**
 * Extract schema.org Event JSON-LD blocks from HTML pages.
 *
 * NatGallery pages embed exactly one `<script type="application/ld+json">`
 * containing a flat array of [Organization, BreadcrumbList, Event]. This module
 * also handles single-object payloads, `@graph` wrappers, and array-typed
 * `@type` defensively in case the CMS shape shifts.
 *
 * Roadmap I2 (2026-06-21): placeholder sanitisation lives in
 * `lib/jsonld-event-safe.ts` — callers that need the structured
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

function isEventType(t: unknown): boolean {
  if (typeof t === "string") return t === "Event";
  if (Array.isArray(t)) return t.includes("Event");
  return false;
}

function findEventInNode(node: unknown): JsonLdEvent | null {
  if (!node || typeof node !== "object") return null;

  // Single object that IS an Event
  const obj = node as Record<string, unknown>;
  if (isEventType(obj["@type"])) return obj as unknown as JsonLdEvent;

  // @graph wrapper
  if (Array.isArray(obj["@graph"])) {
    for (const child of obj["@graph"] as unknown[]) {
      const found = findEventInNode(child);
      if (found) return found;
    }
  }

  return null;
}

/** Find the first `@type === "Event"` object across all ld+json blocks; null if none. */
export function extractEventJsonLd(html: string): JsonLdEvent | null {
  if (!html) return null;
  SCRIPT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = SCRIPT_RE.exec(html)) !== null) {
    const body = m[1].trim();
    if (!body) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      continue;
    }

    // Top-level may be an array (NatGallery shape), a single object, or @graph wrapper
    if (Array.isArray(parsed)) {
      for (const item of parsed as unknown[]) {
        const found = findEventInNode(item);
        if (found) return found;
      }
    } else {
      const found = findEventInNode(parsed);
      if (found) return found;
    }
  }

  return null;
}
