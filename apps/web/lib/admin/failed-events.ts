/**
 * What the two AI routes do with the failed events in the report of a run: which ones they
 * ask DeepSeek about, and what they write for each answer.
 */
import { formatSgtIso, type ExtractionReport, type FailedEvent } from "@sg-today/types";
import { askDateAnswer, type DateAnswer, type UnavailableReason } from "@/lib/admin/admin-deepseek";
import type { getAdminSupabase } from "@/lib/admin/supabase-admin";
import { updateUnlessConfirmed } from "@/lib/admin/unconfirmed-events";

const CONFIDENCE_THRESHOLD = 80;

export interface ReportedRun {
  id: string;
  source: string;
  extraction_report: ExtractionReport | null;
}

export interface WorkItem {
  runId: string;
  source: string;
  event: FailedEvent;
  /** The date text of `event`, which has one. */
  text: string;
}

/** The first `cap` events that DeepSeek can be asked about, and how many more there are. */
export function collectWork(
  runs: readonly ReportedRun[],
  cap: number,
): { items: WorkItem[]; skipped: number } {
  const all: WorkItem[] = [];
  for (const { id, source, extraction_report } of runs) {
    for (const event of extraction_report?.failed_events ?? []) {
      const text = event.raw_date_text;
      if (text && event.issue !== "no_time_in_source") all.push({ runId: id, source, event, text });
    }
  }
  const items = all.slice(0, cap);
  return { items, skipped: all.length - items.length };
}

/** What an answer changes about its event. An unsure one, or one without a day, moves no time. */
function decideFix(answer: DateAnswer): {
  status: "resolved" | "failed";
  update: Record<string, unknown>;
} {
  const { start_date, start_time, end_date, end_time, confidence } = answer;
  if (confidence < CONFIDENCE_THRESHOLD || !start_date) {
    return { status: "failed", update: { review_status: "needs_review" } };
  }
  return {
    status: "resolved",
    update: {
      start_time: formatSgtIso(start_date, start_time),
      ...(end_date && { end_time: formatSgtIso(end_date, end_time) }),
      review_status: "auto_resolved",
      deepseek_response: { extracted: answer, confidence },
    },
  };
}

/** What became of a failed event. Only `resolved` and `failed` have changed it. */
export type EventFix =
  | { status: "resolved" | "failed" | "gone"; answer: DateAnswer }
  /** `answer` is null when the event was confirmed before anything was asked. */
  | { status: "skipped_confirmed"; answer: DateAnswer | null }
  | { status: "unavailable"; reason: UnavailableReason }
  | { status: "write_failed"; answer: DateAnswer; error: string };

/** Asks DeepSeek about one event, unless it is among the `confirmed`, and writes what follows. */
export async function fixFailedEvent(
  supabase: ReturnType<typeof getAdminSupabase>,
  apiKey: string,
  { source, event, text }: WorkItem,
  confirmed: ReadonlySet<string>,
): Promise<EventFix> {
  if (confirmed.has(event.id)) return { status: "skipped_confirmed", answer: null };

  const answer = await askDateAnswer(apiKey, source, text);
  if ("unavailable" in answer) return { status: "unavailable", reason: answer.unavailable };

  const { status, update } = decideFix(answer);
  const write = await updateUnlessConfirmed(supabase, event.id, update);
  // An event that was not written is as it was, so it says why instead of resolved or
  // failed (#287).
  return write.status === "written" ? { status, answer } : { ...write, answer };
}
