import type { ScraperEvent } from "@sg-today/types";
import { recordStructureWarning } from "../health/structure-warnings.js";
import { agreesWithConfirmed } from "../store/confirmed-row.js";
import { supabase } from "../store/supabase.js";
import { upsertOccurrences } from "../store/upsert.js";

/**
 * Persist each event's `_pendingOccurrences`, ISOLATED per event so one failing
 * `upsertOccurrences` (which throws when both the atomic RPC and the fallback
 * INSERT fail) cannot abort the occurrences of every LATER event in the batch.
 *
 * occurrences are the ONLY way a recurring event renders on the site (getEvents
 * shows recurring events via event_occurrences), so a mid-loop throw silently
 * drops the rest of the batch's recurring events until the next successful run
 * (up to ~24h for the slow group). The round-1 fault-tolerance fix only reached
 * sistic + gbtb; seven other sources (meetup, sports-hub, heritage, luma,
 * esplanade, eventbrite, national-gallery) still ran a bare
 * `await upsertOccurrences(...)`. This shared helper gives them all one
 * fault-tolerant loop so the fix can't be forgotten again (round-3 H5).
 *
 * All sources use the same shared `supabase` singleton, so it is imported here
 * rather than threaded through every call site.
 */
export async function persistPendingOccurrences(
  source: string,
  events: readonly ScraperEvent[],
): Promise<void> {
  for (const ev of events) {
    if (!ev.source_id) continue;
    const pending = ev._pendingOccurrences;

    // An `is_recurring` event that reaches here with NO occurrences is
    // unreachable on the site: `getEvents` is a dual-path query where Query 1
    // takes `is_recurring = false` and Query 2 renders recurring events FROM
    // `event_occurrences`, so a flagged row with an empty occurrence list
    // appears in neither. Demote it so Query 1 surfaces it as an ordinary
    // ranged event. See `demoteOrphanRecurring` for why demoting beats hiding.
    if (!pending?.length) {
      if (ev.is_recurring) await demoteOrphanRecurring(source, ev);
      continue;
    }

    try {
      // maybeSingle, not single: single answers a missing row with an error
      // (PGRST116), and every error left here is a failed read (#273).
      const { data, error } = await supabase
        .from("events")
        .select("id, review_status, start_time, end_time")
        .eq("source", source)
        .eq("source_id", ev.source_id)
        .maybeSingle();
      if (error) throw error;
      if (!data?.id) continue;
      // The operator can confirm another time after the event was written (#401).
      if (data.review_status === "confirmed" && !agreesWithConfirmed(ev, pending, data)) continue;
      await upsertOccurrences(data.id, pending);
    } catch (err) {
      const message = messageOf(err);
      console.warn(
        `[${source}] persist occurrences failed for ${ev.source_id} (continuing): ${message}`,
      );
      recordStructureWarning({
        source,
        selector: "persist occurrences",
        detail:
          "occurrences not written — a recurring event's dates on the site stay stale or " +
          "missing until a run writes them",
        sample: message,
        kind: "database",
      });
    }
  }
}

/** supabase-js resolves `error` as a plain object, and it is thrown here as is. */
function messageOf(err: unknown): string {
  return err instanceof Error
    ? err.message
    : ((err as { message?: string })?.message ?? String(err));
}

/**
 * Clear `is_recurring` on an event that produced no occurrences, so it renders
 * from its own `start_time`/`end_time` instead of disappearing.
 *
 * WHY THIS IS THE RIGHT TRADE. The flag is set from the raw text by
 * `shouldGenerateOccurrences` (e.g. any span > 14 days), but MATERIALISING the
 * per-day rows is a separate step that can legitimately yield nothing:
 * `parseOccurrenceText` fails on the prose and the DeepSeek backstop declines —
 * correctly, since "Multiple dates" cannot be reduced to a single day. Nothing
 * previously reconciled the flag with reality, so the event was silently
 * dropped from the site. Measured on production 2026-08-24: 3 such rows
 * (sportshub "National Stadium Experience" / sistic "Orchids & Our Heritage" /
 * esplanade "Legally Blonde"), and a live search for the first returned
 * "No events match this view right now."
 *
 * Count that number server-side. A client-side `.in(event_id, ...)` batch
 * lookup is clamped at PostgREST's `db-max-rows` (1000), so a truncated
 * occurrence page makes events that DO have occurrences look like orphans —
 * that mistake produced a phantom count of 139 before the figure was
 * re-derived two independent ways.
 *
 * Losing the per-day breakdown is a strictly smaller fault than the event not
 * existing — the date range is real data either way.
 *
 * Two deliberate limits:
 *   - An event with no usable `start_time` is NOT demoted: Query 1 orders and
 *     renders by `start_time`, so surfacing a dateless row trades an invisible
 *     event for a broken one. Those stay flagged and reach admin review.
 *   - A failure here is reported and does not throw. This is a repair pass; it must
 *     never abort the remaining events in the batch (same reasoning as the loop above).
 */
async function demoteOrphanRecurring(source: string, ev: ScraperEvent): Promise<void> {
  if (!ev.start_time) return;
  try {
    const { error } = await supabase
      .from("events")
      .update({ is_recurring: false })
      .eq("source", source)
      .eq("source_id", ev.source_id!)
      // An event the operator confirmed since the write is listed as confirmed (#401).
      .or("review_status.is.null,review_status.neq.confirmed");
    if (error) throw error;
    console.warn(
      `[${source}] "${ev.title?.slice(0, 60)}" is_recurring with 0 occurrences — demoted to a ranged event (raw_date_text: ${JSON.stringify(ev.raw_date_text ?? null)})`,
    );
  } catch (err) {
    const message = messageOf(err);
    console.warn(
      `[${source}] demote orphan recurring failed for ${ev.source_id} (continuing): ${message}`,
    );
    recordStructureWarning({
      source,
      selector: "demote recurring without occurrences",
      detail:
        "is_recurring not cleared on an event without occurrences — the site lists it on no day, " +
        "or only on the days an earlier run stored, until a run clears it",
      sample: message,
      kind: "database",
    });
  }
}
