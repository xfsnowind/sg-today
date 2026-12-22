/**
 * Per-source recipes for `record.rec.ts`: which hosts the source may reach, and
 * how each response is cut down before the source reads it. A trim keeps the
 * response's own shape (same fields, same markup) and drops events, so the
 * source asks for fewer detail pages; it never edits an event it keeps.
 */

export interface RecordedRequest {
  method: string;
  url: string;
  body?: string;
}

export interface Recipe {
  /** Hostnames the source may request. Anything else is refused. */
  hosts: string[];
  /** Says how the responses were trimmed; saved in the manifest. */
  note: string;
  trim: (req: RecordedRequest, text: string, contentType: string | undefined) => string;
}

/** Email addresses and Singapore phone numbers, which a page may carry beside an event. */
export function redact(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "redacted@example.com")
    .replace(/\+65[\s-]?\d{4}[\s-]?\d{4}/g, "+65 XXXX XXXX")
    .replace(/\b([689]\d{3})[ -](\d{4})\b/g, "XXXX XXXX");
}

/**
 * Markup no source reads: style sheets, inline SVG, comments, `<link>` tags and
 * external scripts. Inline scripts stay, since JSON-LD and `__NEXT_DATA__` live
 * in them.
 */
export function shrinkHtml(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/<script\b[^>]*\bsrc=[^>]*>\s*<\/script>/gi, "");
}

/**
 * Up to `n` items, the first of each distinct `kind` before any repeat, in
 * listing order: a few events that differ beat the first few, which on most
 * listings are one series.
 */
export function pickVaried<T>(items: T[], kind: (item: T) => unknown, n: number): T[] {
  const seen = new Set<unknown>();
  const first = items.filter((it) => !seen.has(kind(it)) && seen.add(kind(it)));
  const picked = new Set([...first, ...items].slice(0, n));
  return items.filter((it) => picked.has(it));
}

function json<T>(text: string, edit: (data: T) => void): string {
  const data = JSON.parse(text) as T;
  edit(data);
  return JSON.stringify(data, null, 2);
}

export const RECIPES: Record<string, Recipe> = {
  nlb: {
    hosts: ["www.nlb.gov.sg"],
    note: "Each month's first EventFilter page cut to 4 results of different event types, hasNextPage set false.",
    trim: (_req, text) =>
      json<{ Results?: { nlbEventType?: { name?: string } }[]; hasNextPage?: boolean }>(
        text,
        (d) => {
          d.Results = pickVaried(d.Results ?? [], (r) => r.nlbEventType?.name, 4);
          d.hasNextPage = false;
        },
      ),
  },
};
