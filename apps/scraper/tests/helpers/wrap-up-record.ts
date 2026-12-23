import type { ScraperEvent } from "@sg-today/types";
import type { ListingCoverage } from "../../src/lib/store/abandoned-rows.js";
import { UpsertEventsError } from "../../src/lib/store/upsert-error.js";

/**
 * Stands in for the three modules that end a source's run, and writes down what
 * they are called with, in order:
 *
 *   vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/wrap-up-record.js"));
 *   vi.mock("../../src/lib/occurrences/persist-occurrences.js", () => import("../helpers/wrap-up-record.js"));
 *   vi.mock("../../src/lib/store/abandoned-rows.js", () => import("../helpers/wrap-up-record.js"));
 *
 * `persistPendingOccurrences` is written down with the events it has work for: those
 * with sessions, and those flagged as recurring without any. For the others it sends
 * nothing (`tests/lib/persist-occurrences*.test.ts`), so a call without work and no
 * call are the same thing, and neither leaves a line.
 */
export const wrapUp = { calls: [] as string[], upsertFails: false };

const list = (ids: Iterable<string>) => [...ids].join(", ") || "none";

export async function upsertEvents(
  events: ScraperEvent[],
  { afterWrite }: { afterWrite?: (written: ScraperEvent[]) => Promise<void> } = {},
): Promise<{ created: number; updated: number }> {
  wrapUp.calls.push(`upsertEvents: ${list(events.map((e) => e.source_id))}`);
  if (events.length === 0) return { created: 0, updated: 0 };
  if (wrapUp.upsertFails) {
    // The first request landed, a later one did not (#186).
    await afterWrite?.(events.slice(0, 1));
    throw new UpsertEventsError("upsertEvents failed: no", events.length, {
      created: 1,
      updated: 0,
    });
  }
  await afterWrite?.(events);
  return { created: events.length, updated: 0 };
}

export async function persistPendingOccurrences(
  source: string,
  events: readonly ScraperEvent[],
): Promise<void> {
  const work = events
    .filter((e) => e._pendingOccurrences?.length || e.is_recurring)
    .map((e) => `${e.source_id} (${e._pendingOccurrences?.length ?? 0} sessions)`);
  if (work.length > 0) {
    wrapUp.calls.push(`persistPendingOccurrences of ${source}: ${work.join(", ")}`);
  }
}

export async function reportAbandonedRows(
  source: string,
  seenIds: Set<string>,
  coverage?: ListingCoverage,
  unwritten: Set<string> = new Set(),
): Promise<void> {
  const read = coverage ? `${coverage.read} of ${coverage.total} ${coverage.unit}` : "all";
  wrapUp.calls.push(
    `reportAbandonedRows of ${source}: listed ${list(seenIds)}; read ${read}; not written ${list(unwritten)}`,
  );
}
