import type { SupabaseClient } from "@supabase/supabase-js";
import type { DeepSeekResponse } from "@sg-today/types";
import {
  summarizeOccurrences,
  type OccurrenceRow,
  type OccurrenceSummary,
} from "@/lib/occurrence-summary";
import { readErrorMessage } from "@/lib/read-error";

/** The filters of /admin/review, in the order of its buttons. */
export const REVIEW_FILTERS = ["needs_review", "auto_resolved", "confirmed", "all"] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

export interface ReviewEvent {
  id: string;
  title: string;
  source: string;
  source_url: string | null;
  raw_date_text: string | null;
  start_time: string;
  end_time: string | null;
  review_status: string;
  deepseek_response: Partial<DeepSeekResponse> | null;
  is_recurring: boolean | null;
}

type Read<T> = ({ ok: true } & T) | { ok: false; error: string };

/** One page of the events with a review status, newest first, and how many there are in all. */
export async function readReviewPage(
  supabase: SupabaseClient,
  { filter, page, pageSize }: { filter: ReviewFilter; page: number; pageSize: number },
): Promise<Read<{ events: ReviewEvent[]; total: number }>> {
  const from = page * pageSize;
  let query = supabase
    .from("events")
    .select(
      "id, title, source, source_url, raw_date_text, start_time, end_time, review_status, deepseek_response, is_recurring",
      // The exact count is what makes the backlog size visible. Without it the
      // previous `.limit(100)` made 512 pending rows and 100 pending rows render
      // identically, so an admin working the queue would see it go empty and
      // conclude the backlog was clear.
      { count: "exact" },
    )
    .not("review_status", "is", null)
    // Only rows that are actually live. Without this, a `cancelled` row (the
    // upstream listing went away) or a `duplicate` row (dedup already chose a
    // keeper) renders next to its live twin and reads as a duplicate the
    // pipeline failed to catch — which is exactly how the 2026-08-10 "three
    // identical BNI Ambitious sessions" report arose: the organiser had
    // published two Eventbrite listings for the same slot, one was delisted
    // and correctly marked `cancelled`, and this page showed it anyway.
    .eq("status", "active")
    .order("created_at", { ascending: false })
    // One upsert batch shares a created_at, and ties have no stable order
    // between pages (#466).
    .order("id");

  if (filter !== "all") {
    query = query.eq("review_status", filter);
  }

  // Replaces a hard `.limit(100)`: rows past the ceiling were not merely
  // un-rendered, they were never fetched, and nothing on the page said so.
  const { data, count, error, status } = await query.range(from, from + pageSize - 1);
  // The list ends before this page starts. PostgREST refuses that range (416) and
  // gives no count with it.
  if (error?.code === "PGRST103") {
    const first = await readReviewPage(supabase, { filter, page: 0, pageSize });
    return first.ok ? { ...first, events: [] } : first;
  }
  if (error) return { ok: false, error: readErrorMessage(error, status) };
  return { ok: true, events: (data ?? []) as ReviewEvent[], total: count ?? 0 };
}

/** The dates of recurring events, summarised for each, also for one that has none. A failed read gives no summary. */
export async function readOccurrences(
  supabase: SupabaseClient,
  eventIds: string[],
): Promise<Read<{ byEvent: Record<string, OccurrenceSummary> }>> {
  if (eventIds.length === 0) return { ok: true, byEvent: {} };
  // PostgREST clamps every response at db-max-rows (1000). A page of 100
  // long-running series can exceed that, and a truncated read would make
  // events that DO have occurrences look like they have fewer — the same
  // clamp that produced a phantom orphan count in the scraper audit. Page
  // explicitly and stop on a short page.
  const rows = new Map<string, OccurrenceRow[]>(eventIds.map((id) => [id, []]));
  const CHUNK = 1000;
  for (let offset = 0; ; offset += CHUNK) {
    const { data, error, status } = await supabase
      .from("event_occurrences")
      .select("event_id, date, start_time, end_time")
      .in("event_id", eventIds)
      .order("date", { ascending: true })
      .order("id")
      .range(offset, offset + CHUNK - 1);
    // A failed chunk comes back with data null. Read as an empty batch, it
    // ended the loop and the dates read so far showed as the whole series.
    if (error) return { ok: false, error: readErrorMessage(error, status) };
    const batch = (data ?? []) as Array<OccurrenceRow & { event_id: string }>;
    for (const row of batch) rows.get(row.event_id)?.push(row);
    if (batch.length < CHUNK) break;
  }
  const byEvent: Record<string, OccurrenceSummary> = {};
  for (const [eventId, list] of rows) byEvent[eventId] = summarizeOccurrences(list);
  return { ok: true, byEvent };
}
