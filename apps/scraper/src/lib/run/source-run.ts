/**
 * How the run of a source ends, once for every source. A source collects its events
 * and says what it read of the listing. `defineSource` does the rest: the upsert, the
 * sessions of the rows that were written, and the abandoned-row report. While every
 * source did that itself, two kept a session loop of their own (round-4 L4), and all
 * but one ran without the report (#75).
 *
 * `ALL_SOURCES` takes only what `defineSource` made, so no source can skip it.
 */
import type { ScraperEvent } from "@sg-today/types";
import type { ScraperFn } from "../../runner.js";
import { persistPendingOccurrences } from "../occurrences/persist-occurrences.js";
import { type ListingCoverage, reportAbandonedRows } from "../store/abandoned-rows.js";
import { upsertEvents } from "../store/upsert.js";

/** What one run of a `partial` source read from the site. */
export interface PartlyCollected {
  /** The rows to write. */
  events: ScraperEvent[];
  /** Ids whose stored sessions stay as they are, because this run did not read them. */
  keepSessionsOf?: Set<string>;
  /** What the run counts as found, when that is not every event. */
  found?: number;
  /** What the source itself still does, once its rows are written. */
  afterwards?: () => Promise<void>;
  /** For the report that a partial listing does not get. */
  unwritten?: never;
  repeated?: never;
  leftOut?: never;
  listedIds?: never;
  coverage?: never;
}

/** The same of a `complete` source, and what its abandoned-row report needs. */
export interface Collected extends Omit<
  PartlyCollected,
  "unwritten" | "repeated" | "leftOut" | "listedIds" | "coverage"
> {
  /**
   * Ids that the listing names and this run writes no row for, such as a card whose
   * date we cannot read. Their stored rows are not abandoned, only out of date.
   */
  unwritten?: Set<string>;
  /**
   * Ids that the listing names for an event this run writes under another id. A row
   * stored under one shows the event a second time.
   */
  repeated?: Set<string>;
  /**
   * Ids that the listing names for an event that is not for the site: a show in Tokyo. A row
   * stored under one is still on the site.
   */
  leftOut?: Set<string>;
  /**
   * Every id that the listing names. Needed only when it names more than `events`,
   * `unwritten`, `repeated` and `leftOut` together.
   */
  listedIds?: Set<string>;
  /** How much of the listing was read. Left out when one page holds all of it. */
  coverage?: ListingCoverage;
}

/**
 * `null` when there is nothing to write and nothing to compare: the run ends with 0
 * found. `args` are for a test that brings its own `fetch` or clock.
 */
type Collect<Args extends unknown[], Read> = (...args: Args) => Promise<Read | null>;

/**
 * `complete`: the listing names every event of the source that is not over, so an
 * active row that it no longer names is reported as abandoned. `partial`: it names
 * only some of them (a search, a feed, the next two months), or we read only some of
 * its pages by design, so nothing is reported.
 */
export type SourceSpec<Args extends unknown[] = []> = {
  /** The key of its rows, and of its lines in the digest. */
  source: string;
} & (
  | { listing: "complete"; collect: Collect<Args, Collected> }
  | { listing: "partial"; collect: Collect<Args, PartlyCollected> }
);

/** A scraper that `defineSource` made. */
export type Source<Args extends unknown[] = []> = ((...args: Args) => ReturnType<ScraperFn>) & {
  readonly spec: SourceSpec<Args>;
};

export function defineSource<Args extends unknown[]>(spec: SourceSpec<Args>): Source<Args> {
  const { source, listing } = spec;

  const run = async (...args: Args) => {
    const collected = await spec.collect(...args);
    if (!collected) return { found: 0, created: 0, updated: 0 };
    const { events, coverage, keepSessionsOf } = collected;
    const { unwritten = new Set<string>(), repeated = new Set<string>() } = collected;
    const { leftOut = new Set<string>() } = collected;

    // `upsertEvents` looks for the stored rows of all events under the first one's source.
    const foreign = events.find((e) => e.source !== source);
    if (foreign) {
      throw new Error(`[${source}] collected an event of ${foreign.source}: ${foreign.source_id}`);
    }

    const { created, updated } = await upsertEvents(events, {
      afterWrite: (written) =>
        persistPendingOccurrences(
          source,
          written.filter((e) => !keepSessionsOf?.has(e.source_id)),
        ),
    });

    if (listing === "complete") {
      const listedIds =
        collected.listedIds ??
        new Set([...events.map((e) => e.source_id), ...unwritten, ...repeated, ...leftOut]);
      await reportAbandonedRows(source, listedIds, coverage, unwritten, repeated, leftOut);
    }
    await collected.afterwards?.();

    return { found: collected.found ?? events.length, created, updated };
  };
  return Object.assign(run, { spec });
}
