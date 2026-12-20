/**
 * Thrown by `upsertEvents` when the write is rejected. Carries how many events
 * the scraper had already fetched, so `runScraper` can record that count on the
 * failed `scraper_runs` row.
 *
 * Before this, a failed row always read `events_found: 0`. On 2026-11-05/06
 * meetup fetched 93 events and lost all of them to one malformed row ("invalid
 * input syntax for type json"), and the run history made it look like an empty
 * listing instead of a lost batch. Kept in its own leaf module so `runner.ts`
 * does not import the whole upsert dependency graph.
 *
 * `written` counts the rows that did land: the batch goes out one request per
 * key set (#186), so a failed group can follow groups that committed.
 */
export class UpsertEventsError extends Error {
  constructor(
    message: string,
    readonly eventsFound: number,
    readonly written: { created: number; updated: number } = { created: 0, updated: 0 },
  ) {
    super(message);
    this.name = "UpsertEventsError";
  }
}
