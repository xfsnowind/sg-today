import { politeFetch } from "../lib/fetch/fetch.js";
import { fetchRecorded, fetchTextRecorded } from "../lib/fetch/fetch-recorded.js";
import { type Collected, defineSource } from "../lib/run/source-run.js";
import { extractKallangDatesPanel } from "../lib/handlers/sportshub-dates-panel.js";
import {
  BASE_URL,
  parseCardListingJson,
  showsOnCards,
  type NamedShow,
} from "../lib/handlers/sportshub-listing.js";
import { decodeEntities } from "../lib/fetch/html-utils.js";
import { extractDateTime, scheduleToISO } from "../lib/dates/date-handler.js";
import { needsTimeEnrichment } from "../lib/handlers/sportshub.js";
import { applyKallangDetail, type KallangDetail } from "../lib/handlers/sportshub-detail.js";
import { settleClocklessRun } from "../lib/handlers/sportshub-time.js";
import { splitKallangSeries } from "../lib/handlers/sportshub-match-split.js";
import type { LiveListing, UpstreamListing } from "../lib/store/abandoned-rows.js";
import { attachPendingOccurrences } from "../lib/occurrences/pending-occurrences.js";
import { applyDateAutoFix } from "../lib/autofix/date-backstop.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";
import { DateTime } from "luxon";
import { fromISO, SGT } from "../lib/dates/sgt-time.js";
import { withinBudget } from "../lib/health/budget-cap.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { extractOnSale } from "../lib/onsale/onsale-extract.js";
import { onSaleTiersColumnEnabled } from "../lib/onsale/on-sale-tiers-column.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { supabase } from "../lib/store/supabase.js";
import { fetchAllPages, readErrorMessage } from "@sg-today/supabase-client";
import { isEventOver, type ScraperEvent } from "@sg-today/types";

/**
 * AEM listing URL (2026-08-24). The pre-rebuild `${BASE_URL}/events` still
 * answers HTTP 200 with a content-less shell — no event cards, no
 * `href="/events/<slug>"` links — so pointing at the wrong path here fails as
 * a SILENT `{found: 0, status: success}`, which is exactly how this scraper
 * went unnoticed for 60 days. Exported so a test can pin it.
 */
export const EVENTS_URL = `${BASE_URL}/en/things-to-do/events.html`;
/** The listing before the site was rebuilt. See `showsOnCards`. */
const LEGACY_EVENTS_URL = `${BASE_URL}/events`;
const MAX_PAGES = 3;
// Cap how many detail pages we fetch per scraper run (price + time).
const MAX_DETAIL_FETCHES = 100;
const DETAIL_CONCURRENCY = 5;

async function fetchListing(url: string, label: string): Promise<string | null> {
  const page = await fetchTextRecorded("sportshub", url, {
    acceptHtml: true,
    record: recordListingFailure,
  });
  if (page.ok) return page.body;
  if (page.status) console.warn(`[sportshub] HTTP ${page.status} on ${label}`);
  else console.error(`[sportshub] Fetch error on ${label}: ${page.error}`);
  return null;
}

/** The shows on the cards of the listing, or else on those of the listing before the rebuild. */
async function readCards(aemHtml: string | null): Promise<NamedShow[]> {
  const shows = showsOnCards(aemHtml ?? "");
  if (shows.length === 0) {
    console.warn(`[sportshub] AEM listing yielded 0 events — trying legacy ${LEGACY_EVENTS_URL}`);
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = page === 0 ? LEGACY_EVENTS_URL : `${LEGACY_EVENTS_URL}?page=${page}`;
      const html = await fetchListing(url, `legacy page ${page}`);
      if (!html) break;
      const cards = showsOnCards(html);
      console.log(`[sportshub] Legacy page ${page}: ${cards.length} event cards`);
      if (cards.length === 0) break;
      shows.push(...cards);
    }
  }
  return [...new Map(shows.map((show) => [show.source_id, show])).values()];
}

/** A title without case, punctuation and entities: each listing spells a show in its own way. */
const titleKey = (title: string): string =>
  decodeEntities(title)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * The ids and the titles of the stored shows. A series is stored as a row per match, whose
 * id is that of the series and the day. A cancelled row is not on the site, so its show
 * counts as not stored. A show that is over lends its title to nobody: next year's edition
 * has the same one and another id.
 */
async function readStoredShows(): Promise<{ ids: Set<string>; titles: Set<string> }> {
  const { rows } = await fetchAllPages(async (offset, pageSize) => {
    const { data, count, error, status } = await supabase
      .from("events")
      .select("source_id, title, start_time, end_time", { count: "exact" })
      .eq("source", "sportshub")
      .neq("status", "cancelled")
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) {
      const reason = readErrorMessage(error, status);
      throw new Error(`[sportshub] reading the stored shows failed: ${reason}`);
    }
    return { rows: data, total: count };
  });
  const ids = rows.flatMap(({ source_id }) => [
    source_id,
    source_id.replace(/-\d{4}-\d{2}-\d{2}(-.+)?$/, ""),
  ]);
  const now = Date.now();
  const titles = rows.filter((row) => !isEventOver(row, now)).map(({ title }) => titleKey(title));
  return { ids: new Set(ids), titles: new Set(titles) };
}

/**
 * A run whose blob holds no event writes nothing. The cards of a page name shows as well,
 * but a stored show can have another id there, and a card says less than the stored row: it
 * would become a second row of the show, or take away its hours and its price (#293). So
 * the digest says how many shows the cards name and which of them have no stored row. They
 * are written when the blob can be read again.
 *
 * The Kallang always has a show coming, so no event is a broken scraper. After the rebuild
 * this went unnoticed for 60 days.
 */
async function withoutBlob(aemHtml: string | null): Promise<Collected> {
  const shows = await readCards(aemHtml);
  if (aemHtml === null) {
    // The digest has the failed request already.
    console.error(`[sportshub] ZERO events: the AEM listing ${EVENTS_URL} could not be fetched.`);
  } else {
    console.error(
      `[sportshub] ZERO events parsed from ${EVENTS_URL} — the listing markup has likely changed again. ` +
        `Expected an AEM cardListing data-props blob with a cardList array.`,
    );
    recordStructureWarning({
      source: "sportshub",
      selector: "cardListing data-props cardList",
      // The day count keys on this text, so what the cards say goes in the sample.
      detail: "the AEM listing answered but its cardListing blob yielded 0 events",
      sample:
        shows.length === 0
          ? "no fallback parser found any either"
          : `cards on a page name ${shows.length} shows`,
      url: EVENTS_URL,
    });
  }
  // Nothing was read, so the check for abandoned rows is skipped and says so.
  const nothingRead = {
    events: [],
    coverage: { read: 0, total: 1, unit: "AEM cardListing blob" },
  };
  if (shows.length === 0) return nothingRead;

  const stored = await readStoredShows();
  const isStored = ({ source_id, title }: NamedShow) =>
    stored.ids.has(source_id) || stored.titles.has(titleKey(title));
  const missing = shows.filter((show) => !isStored(show)).map(({ title }) => title);
  for (const title of missing) console.warn(`[sportshub] Not written, no stored row: "${title}"`);
  recordStructureWarning({
    source: "sportshub",
    selector: "event-card",
    detail:
      `this run updated no show, because the AEM listing could not be read; cards on a page ` +
      `name ${shows.length} shows, and ${missing.length} of them have no stored row`,
    sample: missing.join("; "),
    kind: "unwritten",
  });
  return nothingRead;
}

export const scrapeSportsHub = defineSource({
  source: "sportshub",
  listing: "complete",
  collect: collectSportsHub,
});

async function collectSportsHub(): Promise<Collected | null> {
  const unwritten: string[] = [];
  const aemHtml = await fetchListing(EVENTS_URL, "AEM listing");
  if (!aemHtml) return withoutBlob(aemHtml);
  const cards = parseCardListingJson(aemHtml, unwritten);
  console.log(
    `[sportshub] AEM cardListing: ${cards.length} events, ` +
      `${unwritten.length} listed cards skipped (no dates or no title)`,
  );
  if (cards.length === 0) return withoutBlob(aemHtml);
  const listed = firstOfEachId(cards);

  // Try extractDateTime pipeline (DB rules → shared parsers → source handler).
  // PR 4 of inline-autofix-removal: when the pipeline returns null we hand
  // the event over to applyDateAutoFix directly. applyDateAutoFix runs
  // inline before upsertEvents (in lib/autofix/date-backstop.ts) — DeepSeek runs
  // during the scrape, subject to throttle + scrape-session dedup, so the
  // row lands in DB with its corrected start_time/end_time on the same
  // scrape tick.
  // Events with no raw_date_text have nothing to feed DeepSeek; leave
  // review_status null.
  //
  // Run ONLY the deterministic extractDateTime pipeline here. The DeepSeek
  // `applyDateAutoFix` fallback is deferred until AFTER detail enrichment
  // (below) — for sportshub the card prose carries only a date (no clock
  // time), so feeding it to DeepSeek pre-enrichment just produced a midnight
  // answer + a midnight rule that I8 rightly rejected, while the detail-page
  // JSON-LD supplies the authoritative time anyway (audit 2026-06-23). Autofix
  // now fires only as a genuine last resort for events the detail page can't
  // resolve.
  for (const event of listed) {
    if (!event.raw_date_text) continue;
    const extracted = await extractDateTime(event.raw_date_text, "sportshub");
    const fromPipeline = extracted ? scheduleToISO(extracted) : null;
    if (fromPipeline && extracted?.start) {
      [event.start_time, event.end_time] = [fromPipeline[0], fromPipeline[1]];
    }
  }

  const details = await readDetailPages(listed);
  const inserts = firstOfEachId(details.flatMap((detail) => detail.rows));

  // Deferred DeepSeek fallback (audit 2026-06-23). Detail enrichment above is
  // the authoritative time source for sportshub; only events it could NOT
  // resolve — still at a date-only midnight placeholder — fall through to
  // applyDateAutoFix. This is what keeps the daily digest free of midnight
  // snapshots + I8 rule-rejection noise for concerts whose real time the
  // detail JSON-LD already supplied.
  // Bounded parallelism: independent per event, and a `for await` here let one
  // 5-minute DeepSeek timeout stall every remaining unresolved concert.
  const autoFixTargets = inserts.filter(
    (event) => event.raw_date_text && needsTimeEnrichment(event.start_time),
  );
  await mapWithConcurrency(autoFixTargets, DEEPSEEK_CONCURRENCY, (event) =>
    applyDateAutoFix(event, "sportshub"),
  );

  // A run has one row. DeepSeek was the last that could find its hour.
  for (const { rows, run } of details) if (run) settleClocklessRun(rows[0], run);

  // #61 — ticket-release extraction.
  //
  // 🚨 HERE, NOT IN THE DETAIL LOOP. Every step up to here can still move
  // `event.start_time` (the list is in `lib/handlers/sportshub-time.ts`). The
  // listing card's date can be four months wrong (BIGBANG's `dates[]` said
  // 2027-02-20 for a 17 Oct 2026 show), so gating mid-loop reads a value that
  // has not settled.
  //
  // Note this is an argument, not something today's fixtures prove: on the
  // current listing an earlier drift correction happens to fix the date before
  // the signature is stashed, so both placements pass. The hazard is real
  // regardless of whether a fixture exposes it.
  //
  // Category is safe to read either side — it is assigned at parse time.
  //
  // The main path is a regex over the stashed signature and costs nothing; the
  // DeepSeek fallback only fires for label-free prose (1 of 8 sampled pages),
  // so `mapWithConcurrency` here is about bounding that rare case rather than
  // the common one.
  const onSaleTargets = inserts.filter(
    (event) =>
      event._pendingOnSaleText &&
      event.category?.includes("music") &&
      fromISO(event.start_time) > DateTime.now().setZone(SGT),
  );

  await mapWithConcurrency(onSaleTargets, DEEPSEEK_CONCURRENCY, async (event) => {
    try {
      const result = await extractOnSale("sportshub", event._pendingOnSaleText!, {
        title: event.title,
        sourceId: event.source_id,
        url: event.source_url ?? undefined,
      });
      if (result.onSaleAt) event.on_sale_at = result.onSaleAt;
      if (result.tiers.length > 0 && onSaleTiersColumnEnabled()) {
        event.on_sale_tiers = result.tiers;
      }
    } catch (err) {
      // A release time we could not read is a missing badge; letting this
      // throw would abort the scrape and lose the whole batch.
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[sportshub] on-sale extraction failed for "${event.title?.slice(0, 40)}": ${message}`,
      );
      recordStructureWarning({
        source: "sportshub",
        selector: "on-sale extraction",
        detail:
          "the on-sale extraction threw — a music event gets no release time from it this run",
        sample: message,
        kind: "database",
      });
    }
  });

  // Generate occurrences for recurring events
  for (const event of inserts) attachPendingOccurrences(event);

  return { events: inserts, unwritten: new Set(unwritten) };
}

/**
 * What the page of each show says, in the order of the listing. A show whose page was not
 * read keeps its card.
 */
async function readDetailPages(events: ScraperEvent[]): Promise<KallangDetail[]> {
  const toRead = withinBudget(events, MAX_DETAIL_FETCHES, (listed) => ({
    source: "sportshub",
    selector: "event detail pages (MAX_DETAIL_FETCHES)",
    detail:
      `${listed} event pages to read but the fetch budget is ${MAX_DETAIL_FETCHES} — ` +
      `${listed - MAX_DETAIL_FETCHES} not read this run, so those events get no date, time, ` +
      "price or ticket release from their page",
    url: EVENTS_URL,
  }));
  console.log(`[sportshub] Fetching detail pages for ${toRead.length} events...`);
  const details = new Map<ScraperEvent, KallangDetail>();
  await mapWithConcurrency(toRead, DETAIL_CONCURRENCY, async (event) => {
    if (!event.source_url) return;
    // The whole reading of the page is inside, so what a parser throws is
    // recorded too instead of being lost here.
    await fetchRecorded("sportshub", event.source_url, {}, async (res) => {
      details.set(event, applyKallangDetail(event, await res.text()));
    });
  });
  return events.map((event) => details.get(event) ?? { rows: [event], run: null });
}

/**
 * The first event of each id. The listing can feature a card twice, and the `<slug>-<date>`
 * id of a match could be the slug of another card.
 */
function firstOfEachId(events: ScraperEvent[]): ScraperEvent[] {
  const seen = new Set<string>();
  return events.filter(({ source_id }) => !seen.has(source_id) && seen.add(source_id));
}

/**
 * The CURRENT set of sportshub ids upstream, as the scraper would produce them
 * — for `scripts/retire-abandoned-rows.ts`.
 *
 * 🚨 The listing alone is not enough since the per-match split (2026-11-06):
 * the listing still carries the SERIES slug, so a listing-only reader keeps
 * the stale series row "seen" and the cleanup can never retire it. So each
 * detail page is fetched and the same `splitKallangSeries` applied. Shares the
 * scraper's parser and splitter on purpose: a second implementation would
 * produce a different id set, and every difference is a wrongly-retired row.
 *
 * Fails safe: a detail page that cannot be fetched keeps its LISTING id, so a
 * 403 can only make a row look live (not retired), never abandoned. A failed
 * listing fetch throws — an empty listing would make every row look abandoned.
 * A card with no dates yet is seen but not live (`UpstreamListing`).
 */
export async function readSportsHubLiveListing(): Promise<UpstreamListing> {
  const res = await politeFetch(EVENTS_URL, { acceptHtml: true });
  if (!res.ok) throw new Error(`upstream listing returned HTTP ${res.status}`);
  const unwritten: string[] = [];
  const events = parseCardListingJson(await res.text(), unwritten);
  // A blob that yields no event is a parser break, and the scrape skips its
  // check on one. Return nothing so the cleanup still refuses it.
  if (events.length === 0) return { seenIds: new Set(), live: [] };

  const expanded = await mapWithConcurrency(
    events,
    DETAIL_CONCURRENCY,
    async (event): Promise<ScraperEvent[]> => {
      if (!event.source_url) return [event];
      try {
        const detail = await politeFetch(event.source_url);
        if (!detail.ok) {
          console.warn(
            `[sportshub] detail HTTP ${detail.status} for ${event.source_id} — keeping its listing id`,
          );
          return [event];
        }
        const html = await detail.text();
        return splitKallangSeries(event, html, extractKallangDatesPanel(html)) ?? [event];
      } catch (err) {
        console.warn(
          `[sportshub] detail fetch failed for ${event.source_id} — keeping its listing id: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return [event];
      }
    },
  );
  const live: LiveListing[] = [];
  for (const rows of expanded) {
    if (rows instanceof Error) throw rows;
    for (const { source_id, title, start_time } of rows) {
      live.push({ source_id, title, start_time });
    }
  }
  return { seenIds: new Set([...live.map((l) => l.source_id), ...unwritten]), live };
}
