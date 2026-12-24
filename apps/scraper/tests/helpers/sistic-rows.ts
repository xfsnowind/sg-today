import type { ScraperEvent } from "@sg-today/types";
import type { RunBounds } from "../../src/lib/handlers/sistic-listing.js";
import type { SisticRow } from "../../src/sources/sistic.js";

/** The rows that `sources/sistic.ts` makes of its listing, for events that a test writes. */
export function sisticRows(events: ScraperEvent[], bounds: RunBounds = {}): SisticRow[] {
  return events.map((event) => ({ event, bounds, needsAutoFix: false }));
}

/** A row for a test that needs no more of it than the id. */
export function sisticRow(sourceId: string, bounds?: RunBounds): SisticRow {
  return sisticRows([{ source_id: sourceId } as ScraperEvent], bounds)[0];
}
