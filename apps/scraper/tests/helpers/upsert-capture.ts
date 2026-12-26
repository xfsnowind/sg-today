import type { ScraperEvent } from "@sg-today/types";

/**
 * Stands in for `src/lib/store/upsert.js` in a recorded-page test: it keeps the
 * `ScraperEvent[]` a source hands over, which is the source's output, and runs
 * the source's `afterWrite` as the real one does. Everything after the hand-over
 * (venue lookup, the no-clobber merge, the write) belongs to `upsert.ts`'s own
 * tests.
 *
 *   vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));
 */
const batches: ScraperEvent[][] = [];

export async function upsertEvents(
  events: ScraperEvent[],
  { afterWrite }: { afterWrite?: (written: ScraperEvent[]) => Promise<void> } = {},
): Promise<{ created: number; updated: number }> {
  if (events.length === 0) return { created: 0, updated: 0 };
  batches.push(structuredClone(events));
  await afterWrite?.(events);
  return { created: events.length, updated: 0 };
}

export async function upsertOccurrences(): Promise<{ created: number }> {
  return { created: 0 };
}

/** Every row handed to `upsertEvents` since the last call, in hand-over order. */
export function takeUpserted(): ScraperEvent[] {
  return batches.splice(0).flat();
}
