import type { Event } from "@sg-today/types";
import { byStartAsc } from "@/lib/concert-rail-rank";
import { formatEventCard } from "./format";
import { SITE_URL } from "@/lib/page-metadata";

interface RenderOptions {
  events: ReadonlyArray<Event>;
}

/**
 * SGT month bucket key + label. Reading the month off the UTC string files a
 * 00:30 SGT show under the previous month — `2026-11-01T00:30+08:00` is
 * `2026-10-31T16:30Z`.
 */
function sgtMonth(iso: string): { key: string; label: string } {
  const d = new Date(iso);
  const key = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
  }).format(d);
  const label = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "long",
  }).format(d);
  return { key, label };
}

function sgtDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Singapore",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

/**
 * The markdown twin of /concerts (#60).
 *
 * Grouped by MONTH rather than by the exhibition type taxonomy: every row here
 * is the same "type", and a concert's useful axis is when it plays.
 *
 * The ticket-release line is the reason #60 exists, so it belongs on this
 * surface too — an LLM asked "what just went on sale in Singapore" should be
 * able to answer from this page. Sold-out is stated only when a source actually
 * observed it, the same gate as the badge and the JSON-LD: 13 of 16 scrapers
 * hardcode `is_sold_out` without checking.
 */
export function renderConcertsMarkdown(opts: RenderOptions): string {
  const { events } = opts;
  const lines: string[] = ["# Concerts & Live Music in Singapore", ""];
  lines.push(
    "Every upcoming concert, gig and live-music show in Singapore, including the ticket release moment where the venue publishes it. Curated from official venue and ticketing calendars; refreshed daily.",
  );
  lines.push("");

  if (events.length === 0) {
    lines.push("_No upcoming concerts right now._");
    lines.push("");
    lines.push(`View on the web: ${SITE_URL}/concerts`);
    return lines.join("\n");
  }

  lines.push(`_${events.length} ${events.length === 1 ? "concert" : "concerts"} upcoming._`);
  lines.push("");

  const buckets = new Map<string, { label: string; events: Event[] }>();
  for (const e of events) {
    const { key, label } = sgtMonth(e.start_time);
    const bucket = buckets.get(key) ?? { label, events: [] };
    bucket.events.push(e);
    buckets.set(key, bucket);
  }

  // Chronological — the keys are `YYYY-MM`, so lexicographic order is
  // chronological order.
  for (const [, bucket] of [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    lines.push(`## ${bucket.label}`);
    lines.push("");
    for (const e of bucket.events.sort(byStartAsc)) {
      lines.push(formatEventCard(e));
      // Sold-out is NOT repeated here: formatEventCard already emits it (and
      // gates it on is_sold_out_known). Only the release time is added, since
      // that is specific to this page.
      if (e.on_sale_at) lines.push(`  - Tickets on sale since ${sgtDate(e.on_sale_at)}`);
      lines.push("");
    }
  }

  lines.push("---");
  lines.push("");
  lines.push(`View on the web: ${SITE_URL}/concerts`);
  return lines.join("\n").trimEnd() + "\n";
}
