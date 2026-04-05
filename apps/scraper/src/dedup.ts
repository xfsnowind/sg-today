import { supabase } from "./lib/supabase.js";

// Source priority — higher index = higher priority (keep this one when duplicating)
const SOURCE_PRIORITY: string[] = [
  "activesg",
  "sentosa",
  "mandai",
  "zouk",
  "natgallery",
  "esplanade",
  "onepa",
  "nparks",
  "visitsg",
  "gbtb",
  "sportshub",
  "nlb",
  "meetup",
  "eventbrite",
  "sistic",
];

function sourcePriority(source: string): number {
  return SOURCE_PRIORITY.indexOf(source);
}

/** Normalise a title for comparison: lowercase, remove punctuation, collapse spaces */
function normalise(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Split into a set of non-trivial words */
function wordSet(s: string): Set<string> {
  const STOP = new Set(["a", "an", "the", "at", "in", "on", "of", "and", "or", "for", "to", "by"]);
  return new Set(s.split(" ").filter((w) => w.length > 1 && !STOP.has(w)));
}

/** Jaccard similarity of word sets */
function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  const intersection = new Set([...a].filter((w) => b.has(w)));
  const union = new Set([...a, ...b]);
  return intersection.size / union.size;
}

/** Return true if the two titles are likely duplicates */
function areDuplicates(titleA: string, titleB: string): boolean {
  const na = normalise(titleA);
  const nb = normalise(titleB);

  // Both must have at least 3 words to be comparable
  const wordsA = na.split(" ").filter(w => w.length > 1);
  const wordsB = nb.split(" ").filter(w => w.length > 1);
  if (wordsA.length < 3 || wordsB.length < 3) {
    // For short titles, require exact match only
    return na === nb;
  }

  // Exact match after normalisation
  if (na === nb) return true;

  // One contains the other — but only if the shorter one is at least 10 chars
  if (na.length >= 10 && nb.length >= 10) {
    if (na.includes(nb) || nb.includes(na)) return true;
  }

  // Jaccard word similarity — strict threshold
  const wa = wordSet(na);
  const wb = wordSet(nb);
  return jaccard(wa, wb) >= 0.8;
}

interface ActiveEvent {
  id: string;
  title: string;
  source: string;
  start_time: string;
  status: string;
}

/** Extract date string (YYYY-MM-DD) from ISO timestamp */
function dateKey(isoTime: string): string {
  return isoTime.slice(0, 10);
}

export async function dedup(): Promise<void> {
  console.log("[dedup] Starting cross-source deduplication...");

  // Fetch all active (non-duplicate) events
  const { data: events, error } = await supabase
    .from("events")
    .select("id, title, source, start_time, status")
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

        // Only deduplicate across different sources
        if (a.source === b.source) continue;

        // Skip if either is already queued for marking
        if (toMark.includes(a.id) || toMark.includes(b.id)) continue;

        if (areDuplicates(a.title, b.title)) {
          // Keep the higher-priority source; mark the other as duplicate
          const prioA = sourcePriority(a.source);
          const prioB = sourcePriority(b.source);

          const inferior = prioA >= prioB ? b : a;
          console.log(
            `[dedup] Duplicate on ${date}: "${a.title}" (${a.source}) ≈ "${b.title}" (${b.source}) — marking ${inferior.source}/${inferior.id}`,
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
