import type { Event } from "@sg-today/types";
import { classify, EXHIBITION_TYPE_META, type ExhibitionType } from "@/lib/exhibition-types";
import { formatEventCard } from "./format";
import { SITE_URL } from "@/lib/page-metadata";

const SPARSE_THRESHOLD = 3;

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

  // Group → fold sparse types into other_experiences
  const buckets = new Map<ExhibitionType, Event[]>();
  for (const e of events) {
    const { type } = classify(e);
    const list = buckets.get(type) ?? [];
    list.push(e);
    buckets.set(type, list);
  }

  const folded: Event[] = buckets.get("other_experiences") ?? [];
  for (const [type, list] of buckets) {
    if (type === "other_experiences") continue;
    if (list.length < SPARSE_THRESHOLD) {
      folded.push(...list);
      buckets.delete(type);
    }
  }
  if (folded.length > 0) buckets.set("other_experiences", folded);

  // Render in canonical order
  const ordered = [...buckets.entries()].sort(
    (a, b) => EXHIBITION_TYPE_META[a[0]].order - EXHIBITION_TYPE_META[b[0]].order,
  );

  for (const [type, list] of ordered) {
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
