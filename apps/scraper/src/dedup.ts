import { supabase } from "./lib/supabase.js";
import { areDuplicates, canonicalUrl } from "./lib/dedup-utils.js";

// Source priority — higher index = higher priority (keep this one when duplicating).
//
// Rule: canonical organiser / venue source > visitsg syndicator.
// visitsg (STB) aggregates events surfaced from venues; whenever the same row
// is published by the venue's own canonical source, the canonical row wins
// because it has richer / more accurate metadata (real start_time, ticket-tier
// price ranges, structured occurrences). The 2026-06-20 audit captured two
// concrete natgallery vs visitsg matches via the same canonical URL where
// visitsg was still winning — this ordering closes that gap.
//
// activesg / onepa / nparks stay below visitsg because they tend to surface
// only when STB doesn't, so cross-overlap is rare and the visitsg row often
// carries a curated description we'd rather keep. Revisit if real-world data
// surfaces overlaps where the canonical source is clearly better.
const SOURCE_PRIORITY: string[] = [
  "activesg",
  "onepa",
  "nparks",
  "visitsg",
  "sentosa",
  "mandai",
  "natgallery",
  "esplanade",
  "heritage-museum",
  "heritage-fest",
  "gbtb",
  "sportshub",
  "nlb",
  "meetup",
  "eventbrite",
  "luma",
  "sistic",
];

export function sourcePriority(source: string): number {
  return SOURCE_PRIORITY.indexOf(source);
}

interface ActiveEvent {
  id: string;
  title: string;
  source: string;
  start_time: string;
  status: string;
  source_url: string | null;
}

/** Extract date string (YYYY-MM-DD) from ISO timestamp */
export function dateKey(isoTime: string): string {
  return isoTime.slice(0, 10);
}

export async function dedup(): Promise<void> {
  console.log("[dedup] Starting cross-source deduplication...");

  // Fetch all active (non-duplicate) events
  const { data: events, error } = await supabase
    .from("events")
    .select("id, title, source, start_time, status, source_url")
    .neq("status", "duplicate")
    .order("start_time", { ascending: true });

  if (error) {
    console.error(`[dedup] Failed to fetch events: ${error.message}`);
    return;
  }

  if (!events || events.length === 0) {
    console.log("[dedup] No events to deduplicate");
    return;
  }

  // Group events by date
  const byDate = new Map<string, ActiveEvent[]>();
  for (const ev of events as ActiveEvent[]) {
    const key = dateKey(ev.start_time);
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key)!.push(ev);
  }

  const toMark: string[] = []; // ids to mark as duplicate

  for (const [date, group] of byDate) {
    if (group.length < 2) continue;

    // Compare every pair in the same date group
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];

        // For same-source: dedup venue-suffix variants OR same-time near-duplicates
        // e.g. "Workshop @ Tampines" vs "Workshop @ Novena" (multi-venue series),
        // or organizer-republished listings at the exact same start_time with
        // near-identical titles (e.g. "Painting with Watercolour" vs
        // "Painting w. Watercolour"). Same start_time rules out genuine
        // multi-session series, which is what the venue-suffix path covers.
        if (a.source === b.source) {
          const stripVenue = (t: string) =>
            t
              .replace(/\s*[@]\s*.+$/, "")
              .replace(/\s+at\s+\w.+$/i, "")
              .trim()
              .toLowerCase();
          const sa = stripVenue(a.title);
          const sb = stripVenue(b.title);
          const venueVariant = sa.length >= 15 && sa === sb;
          const sameTimeFuzzy = a.start_time === b.start_time && areDuplicates(a.title, b.title);
          if (!venueVariant && !sameTimeFuzzy) continue;
          console.log(
            `[dedup] Same-source ${venueVariant ? "series" : "republish"} on ${date}: "${a.title}" ≈ "${b.title}" — keeping first`,
          );
          toMark.push(b.id);
          continue;
        }

        // Skip if either is already queued for marking
        if (toMark.includes(a.id) || toMark.includes(b.id)) continue;

        // Cross-source: same canonical URL (after stripping utm_*/fbclid/etc.)
        // is the strongest signal. Two sources can publish the same event
        // under wildly different titles ("Tulipmania at Gardens by the Bay"
        // vs "Tulipmania 2026") that defeat title-based comparison.
        const canonA = canonicalUrl(a.source_url);
        const canonB = canonicalUrl(b.source_url);
        const sameCanonicalUrl = canonA !== null && canonA === canonB;

        if (sameCanonicalUrl || areDuplicates(a.title, b.title)) {
          // Keep the higher-priority source; mark the other as duplicate
          const prioA = sourcePriority(a.source);
          const prioB = sourcePriority(b.source);

          const inferior = prioA >= prioB ? b : a;
          const reason = sameCanonicalUrl ? "same canonical url" : "title match";
          console.log(
            `[dedup] Duplicate on ${date} (${reason}): "${a.title}" (${a.source}) ≈ "${b.title}" (${b.source}) — marking ${inferior.source}/${inferior.id}`,
          );
          toMark.push(inferior.id);
        }
      }
    }
  }

  if (toMark.length === 0) {
    console.log("[dedup] No duplicates found");
    return;
  }

  console.log(`[dedup] Marking ${toMark.length} events as duplicate...`);

  // Batch update in chunks of 100
  const CHUNK = 100;
  for (let i = 0; i < toMark.length; i += CHUNK) {
    const chunk = toMark.slice(i, i + CHUNK);
    const { error: updateError } = await supabase
      .from("events")
      .update({ status: "duplicate" })
      .in("id", chunk);

    if (updateError) {
      console.error(`[dedup] Update error: ${updateError.message}`);
    }
  }

  console.log(`[dedup] Done — ${toMark.length} duplicates marked`);
}
