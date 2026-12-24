import type { Event } from "@sg-today/types";
import { classify, EXHIBITION_TYPE_META, groupByExhibitionType } from "@/lib/exhibition-types";
import { formatEventCard } from "./format";
import { SITE_URL } from "@/lib/page-metadata";

interface RenderOptions {
  events: ReadonlyArray<Event>;
}

export function renderExhibitionsMarkdown(opts: RenderOptions): string {
  const { events } = opts;
  const lines: string[] = ["# Exhibitions & Attractions in Singapore", ""];
  lines.push(
    "Long-running exhibitions, performances, gardens, wildlife parks, heritage sites, and immersive experiences across Singapore. Curated from official venue calendars; refreshed daily.",
  );
  lines.push("");

  if (events.length === 0) {
    lines.push("_No exhibitions match this view right now._");
    lines.push("");
    lines.push(`View on the web: ${SITE_URL}/exhibitions`);
    return lines.join("\n");
  }

  const venueCount = new Set(events.map((e) => e.venue?.id ?? e.venue?.name ?? e.id)).size;
  lines.push(
    `_${events.length} ${events.length === 1 ? "exhibition" : "exhibitions"} across ${venueCount} ${venueCount === 1 ? "venue" : "venues"}._`,
  );
  lines.push("");

  // Folded in the order the types come here, where the page folds them in section order.
  const foldOrder = events.map((e) => classify(e).type);
  for (const [type, list] of groupByExhibitionType(events, foldOrder)) {
    const meta = EXHIBITION_TYPE_META[type];
    lines.push(`## ${meta.emoji} ${meta.label}`);
    lines.push("");
    for (const e of list) {
      lines.push(formatEventCard(e, { allDay: true }));
      lines.push("");
    }
  }

  lines.push("---");
  lines.push("");
  lines.push(`View on the web: ${SITE_URL}/exhibitions`);
  return lines.join("\n").trimEnd() + "\n";
}
