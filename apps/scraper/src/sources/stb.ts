import { fetchTextRecorded } from "../lib/fetch/fetch-recorded.js";
import { type FetchFailure, recordSweepFailures } from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { type Collected, defineSource } from "../lib/run/source-run.js";
import { ID_CHUNK } from "../lib/store/ended-rows.js";
import { supabase } from "../lib/store/supabase.js";
import {
  CARD_MARKER,
  cardEnd,
  cardSourceIds,
  cardToEvent,
  decodeEntities,
  extractCards,
  hasUnreadableEnd,
  linkOf,
  siteSourceId,
  type StoredCard,
  toSourceId,
  type VisitSGCard,
} from "../lib/handlers/visitsg-cards.js";
import { applyVenuePatch, readVenuePage, venueOf } from "../lib/handlers/visitsg-venue.js";
import { SGTODAY_UA } from "../lib/fetch/fetch.js";
import type { ScraperEvent } from "@sg-today/types";
import { extractPriceProse } from "../lib/price/price-prose.js";
import { tryPricePatterns } from "../lib/price/price-runner.js";
import { applyPriceAutoFix } from "../lib/autofix/inline-autofix.js";
import { hydratePriceAskState } from "../lib/price/price-ask-state.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";

const PAGE_URL = "https://www.visitsingapore.com/whats-happening/all-happenings/";

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent": SGTODAY_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
};

export const scrapeVisitSG = defineSource({
  source: "visitsg",
  listing: "complete",
  collect: collectVisitSG,
});

async function collectVisitSG(): Promise<Collected | null> {
  const page = await fetchTextRecorded("visitsg", PAGE_URL, {
    headers: BROWSER_HEADERS,
    record: recordListingFailure,
  });
  if (!page.ok) {
    const why = page.status
      ? `HTTP ${page.status} fetching ${PAGE_URL}`
      : `Failed to fetch page: ${page.error}`;
    console.error(`[visitsg] ${why}`);
    return null;
  }
  const html = page.body;

  const decoded = decodeEntities(html);
  const cards = extractCards(decoded);
  const listed = decoded.split(CARD_MARKER).length - 1;
  console.log(`[visitsg] Found ${cards.length} event cards`);

  // The all-happenings page always lists events, so a 200 with no readable
  // card is a broken page or a redesign, never a quiet day (CLAUDE.md rule 1).
  if (cards.length === 0) {
    throw new Error(
      `[visitsg] 0 of ${listed} cards read from a ${html.length}-byte listing: ` +
        `expected JSON card objects keyed ${CARD_MARKER}`,
    );
  }

  // A card with no readable start is not written: stored at scrape time, it
  // showed as starting today on every run (#264). One that links to a venue
  // page is read from that page first, and kept if the page dates it.
  const ids = cardSourceIds(cards, await storedCards(cards.map(linkOf)));
  const built = cards.map((card, i) => ({ card, id: ids[i], event: cardToEvent(card, ids[i]) }));
  await enrichFromVenueJsonLd(built.flatMap(({ event }) => (event ? [event] : [])));
  const inserts = built.flatMap(({ event }) => (event?.start_time ? [event] : []));
  const undated = built.filter(({ event }) => !event?.start_time);
  reportUndatedCards(
    undated.map(({ card }) => card),
    cards.length,
  );
  reportUnreadableEnds(
    built.flatMap(({ card, event }) =>
      event?.start_time && hasUnreadableEnd(card) && event.end_time === cardEnd(card) ? [card] : [],
    ),
    cards.length,
  );

  await enrichPriceFromPatterns(inserts);

  // One page holds the whole listing, but a card whose JSON did not parse has
  // no id we can read, so its row would read as abandoned. An undated card is
  // still listed, so its stored row is not a slug change but an unwritten one,
  // which the digest names with its stored date.
  const written = new Set(inserts.map((e) => e.source_id));
  return {
    events: inserts,
    unwritten: new Set(undated.map(({ id }) => id).filter((id) => !written.has(id))),
    coverage: { read: cards.length, total: listed, unit: "cards" },
  };
}

/** The rows stored under the ids these links can have. Throws when they cannot be read: written blind, a card could take another event's row. */
async function storedCards(links: string[]): Promise<Map<string, StoredCard>> {
  const stored = new Map<string, StoredCard>();
  const ids = [...new Set(links.flatMap((link) => [toSourceId(link), siteSourceId(link)]))];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error, status } = await supabase
      .from("events")
      .select("source_id, source_url, title")
      .eq("source", "visitsg")
      .in("source_id", ids.slice(i, i + ID_CHUNK));
    if (error) {
      throw new Error(
        `[visitsg] reading the stored ids failed: ${error.message || `HTTP ${status}`}`,
      );
    }
    for (const row of data) stored.set(row.source_id, row);
  }
  return stored;
}

/** Up to four cards, each with its title and the date it gives in `field`. */
function sampleCards(cards: VisitSGCard[], field: "eventStartDate" | "eventEndDate"): string {
  return cards
    .slice(0, 4)
    .map((c) => {
      const raw = c[field] === undefined ? "none" : JSON.stringify(c[field]);
      return `${c.cardTitle_t!.trim()} (${field}: ${raw})`;
    })
    .join("; ");
}

/**
 * Name the cards left out for an unreadable start date. Up to half is a Watch
 * line. More than half is a date format change at STB that left a few cards
 * readable, so it escalates; none readable fails the run (CLAUDE.md rule 1),
 * as a page with no readable card does.
 */
function reportUndatedCards(undated: VisitSGCard[], total: number): void {
  if (undated.length === 0) return;
  const expected = "eventStartDate (expected MM-DD-YYYY)";
  const sample = sampleCards(undated, "eventStartDate");
  if (undated.length === total) {
    throw new Error(`[visitsg] 0 of ${total} cards have a readable ${expected}: ${sample}`);
  }
  const counted = `${undated.length} of ${total} cards have no readable ${expected}`;
  const formatChanged = undated.length * 2 > total;
  const detail = formatChanged
    ? `${counted}, more than half, so the date format likely changed at STB and this run did not write them`
    : `${counted}, so this run did not write them`;
  recordUnreadableDates("eventStartDate", detail, sample, formatChanged);
}

/** Name the cards written with an end that is not the one STB gave (#269), by the same rule. */
function reportUnreadableEnds(cards: VisitSGCard[], total: number): void {
  if (cards.length === 0) return;
  const counted = `${cards.length} of ${total} cards have no readable eventEndDate (expected MM-DD-YYYY)`;
  const formatChanged = cards.length * 2 > total;
  const detail =
    `${counted}, ${formatChanged ? "more than half, so the date format likely changed at STB and" : "so"} ` +
    "they end on the last day of that month, or have no end";
  recordUnreadableDates("eventEndDate", detail, sampleCards(cards, "eventEndDate"), formatChanged);
}

function recordUnreadableDates(
  selector: "eventStartDate" | "eventEndDate",
  detail: string,
  sample: string,
  formatChanged: boolean,
): void {
  console.error(`[visitsg] ${detail}: ${sample}`);
  recordStructureWarning({
    source: "visitsg",
    selector,
    detail,
    url: PAGE_URL,
    sample,
    ...(formatChanged ? {} : { kind: "unwritten" as const }),
  });
}

/**
 * Issue #6 — for events still missing price after JSON-LD enrichment,
 * try learned price patterns from `price_patterns` table. PR 6a of
 * inline-autofix-removal: when the learned-pattern miss too, hand the
 * snippet to `applyPriceAutoFix` (DeepSeek runs during the scrape,
 * subject to throttle + scrape-session dedup) instead of writing
 * `raw_price_text` and waiting for the 5:00 SGT cron.
 *
 * Both visitsg and mandai are wired this way as the MVP for #6 (the
 * two sources with the largest price-missing audit gaps). Other
 * sources still rely on their hardcoded extractors and will be
 * migrated incrementally.
 */
export async function enrichPriceFromPatterns(inserts: ScraperEvent[]): Promise<void> {
  // Bounded parallelism: independent per event, and a `for await` here let one
  // 5-minute DeepSeek timeout stall every remaining priceless card.
  const priceTargets = inserts.flatMap((ev) => {
    if (ev.price_min != null || ev.is_free || !ev.description) return [];
    const prose = extractPriceProse(ev.description);
    return prose ? [{ ev, prose }] : [];
  });

  // Load "already asked DeepSeek about this prose" from the DB before the
  // autofix runs. These `ScraperEvent`s were just built from the source page, so
  // `price_asked_at` is undefined on all of them until this point — without it
  // the skip inside applyPriceAutoFix can never fire and the same card is
  // re-billed every run (measured: 2,293 tokens on two consecutive slow runs
  // even after the stamp was landing in the DB). One request for the batch.
  await hydratePriceAskState(
    "visitsg",
    priceTargets.map(({ ev }) => ev),
  );

  await mapWithConcurrency(priceTargets, DEEPSEEK_CONCURRENCY, async ({ ev, prose }) => {
    const learned = await tryPricePatterns("visitsg", prose);
    if (learned) {
      ev.price_min = learned.min;
      ev.price_max = learned.max;
      ev.currency = learned.currency;
      if (learned.isFree) ev.is_free = true;
    } else {
      await applyPriceAutoFix(ev, "visitsg", prose);
    }
  });
}

const ENRICH_FETCH_LIMIT = 50;
const ENRICH_FETCH_TIMEOUT_MS = 10_000;

/**
 * VisitSG's API often returns the editorial "feature window" rather than the
 * actual event run for events that link out to third-party venues. When the
 * ctaUrl points to a venue with reliable schema.org JSON-LD, refetch and
 * override start_time/end_time (and price when offered) with the source-of-
 * truth values from the venue page. Reads at most ENRICH_FETCH_LIMIT venue
 * pages per run, failed ones included, and reports the rest as a budget
 * truncation. A page that fails to load is skipped and recorded through
 * `recordSweepFailures` under `visitsg`, whichever venue's domain refused (#126).
 */
export async function enrichFromVenueJsonLd(
  inserts: ScraperEvent[],
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  const candidates = inserts.flatMap((ev) => {
    const venue = ev.source_url ? venueOf(ev.source_url) : null;
    return ev.source_url && venue ? [{ ev, venue, fetchUrl: ev.source_url.split("?")[0] }] : [];
  });
  if (candidates.length > ENRICH_FETCH_LIMIT) {
    const detail =
      `${candidates.length} venue pages to read but the fetch budget is ` +
      `${ENRICH_FETCH_LIMIT} — ${candidates.length - ENRICH_FETCH_LIMIT} not read this run, ` +
      "so those events are not enriched from their venue page";
    console.error(`[visitsg] ${detail}`);
    recordStructureWarning({
      source: "visitsg",
      selector: "venue ctaUrl pages (ENRICH_FETCH_LIMIT)",
      detail,
      url: PAGE_URL,
      truncation: "budget",
    });
  }

  let count = 0;
  const toRead = candidates.slice(0, ENRICH_FETCH_LIMIT);
  const failed: Array<Omit<FetchFailure, "count">> = [];
  for (const { ev, venue, fetchUrl } of toRead) {
    const page = await fetchTextRecorded(
      "visitsg",
      fetchUrl,
      {
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(ENRICH_FETCH_TIMEOUT_MS),
        record: (failure) => failed.push(failure),
      },
      fetchFn,
    );
    if (!page.ok) continue;
    try {
      if (applyVenuePatch(ev, readVenuePage(page.body, venue, ev.title))) count++;
    } catch {
      // best-effort enrichment — skip a page that will not parse
    }
  }
  recordSweepFailures(failed, new Set(toRead.map(({ fetchUrl }) => fetchUrl)).size);
  if (count > 0) {
    console.log(`[visitsg] Enriched ${count} venue events from JSON-LD`);
  }
  return count;
}
