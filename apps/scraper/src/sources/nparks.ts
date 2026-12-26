import { fetchTextRecorded } from "../lib/fetch/fetch-recorded.js";
import { pauseBetweenPages } from "../lib/fetch/page-pause.js";
import { reportCutShort, reportPageCap, withinBudget } from "../lib/health/budget-cap.js";
import {
  type FetchFailure,
  isRefusal,
  recordSweepFailures,
} from "../lib/health/fetch-failure-stats.js";
import { recordListingFailure } from "../lib/health/listing-failure.js";
import { BASE_URL, parseEventCards, parseLastPage } from "../lib/handlers/nparks-listing.js";
import { extractNparksDetailPrice } from "../lib/handlers/nparks-price.js";
import { type Collected, defineSource } from "../lib/run/source-run.js";
import { extractDateTime, scheduleToISO } from "../lib/dates/date-handler.js";
import { applyDateAutoFix } from "../lib/autofix/date-backstop.js";
import { recordStructureWarning } from "../lib/health/structure-warnings.js";
import { mapWithConcurrency, DEEPSEEK_CONCURRENCY } from "../lib/fetch/map-with-concurrency.js";
import type { ScraperEvent } from "@sg-today/types";

const API_URL = `${BASE_URL}/visit/events/EventList/`;
/** A guard, not a sample: the listing had 17 pages of 9 on 2026-12-22 (#262). */
const MAX_PAGES = 30;
// I6 (audit 2026-06-21) — detail-page price enrichment loop. Mirrors the
// sportshub pattern (MAX_DETAIL_FETCHES + DETAIL_CONCURRENCY) so we cap
// outbound HTTP per scrape run and never block the whole pipeline on one
// slow detail page. Above what MAX_PAGES can list, as 43 of 45 cards had
// no amount on 2026-12-23 and so need their page.
const MAX_DETAIL_FETCHES = 300;
const DETAIL_CONCURRENCY = 5;

/**
 * Fetch one listing page. `html` is null when the upstream rejected the
 * request (non-OK status or a network/timeout error) — recorded for the
 * digest, because a rejection and an empty listing need opposite fixes.
 */
async function fetchPage(
  page: number,
): Promise<{ html: string } | { html: null; refused: boolean }> {
  const body = new URLSearchParams({
    searchQuery: "",
    DateFrom: "",
    DateTo: "",
    DateType: "time-anytime",
    FreePrice: "false",
    SelectedOpenRegistration: "false",
    currentPage: String(page),
  });

  const listing = await fetchTextRecorded("nparks", API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-SF-ANTIFORGERY-REQUEST": "1",
      Accept: "text/html, */*",
      Referer: `${BASE_URL}/visit/events`,
    },
    body: body.toString(),
    record: recordListingFailure,
  });
  if (!listing.ok) {
    const why = listing.status
      ? `HTTP ${listing.status} on page ${page}`
      : `Fetch error on page ${page}: ${listing.error}`;
    console.error(`[nparks] ${why}`);
    return { html: null, refused: isRefusal(listing.status) };
  }
  const raw = listing.body;
  // Response may be JSON-encoded HTML string — unescape it
  try {
    const parsed = JSON.parse(raw);
    return { html: typeof parsed === "string" ? parsed : raw };
  } catch {
    return { html: raw };
  }
}

/**
 * Report the detail pages that answered but named neither a fee nor "Free" in
 * their ticket panel (#441). Every event page has the panel (49 of 49 on
 * 2026-12-23), so a page without one is a "Page not found" or a maintenance
 * page served with a 200, and the site keeps what an earlier run stored. A few
 * are listed under Watch. More than half, and at least 5, means that the page
 * changed.
 */
function reportPagesWithoutPrice(events: ScraperEvent[], read: number): void {
  if (events.length === 0) return;
  const counted = `${events.length} of ${read} detail pages named no fee and no "Free" in a ticket panel`;
  const changed = events.length >= 5 && events.length * 2 > read;
  const detail = changed
    ? `${counted}, more than half, so the page has probably changed`
    : `${counted}, so a price stored earlier is not cleared`;
  console.error(`[nparks] ${detail}`);
  recordStructureWarning({
    source: "nparks",
    selector: "ticket.png + <strong>",
    detail,
    url: events[0].source_url ?? undefined,
    sample: events
      .slice(0, 4)
      .map((e) => e.source_id)
      .join("; "),
    ...(changed ? {} : { kind: "unwritten" as const }),
  });
}

export const scrapeNParks = defineSource({
  source: "nparks",
  listing: "complete",
  collect: collectNParks,
});

async function collectNParks(): Promise<Collected | null> {
  const allInserts: ScraperEvent[] = [];
  const seen = new Set<string>();
  // How far the walk got against the pager's page count: the abandoned-row
  // check runs only when it reached the end (PR #194 review).
  let pagesRead = 0;
  let lastPage: number | null = null;
  let listingRefused = false;
  // A 200 with no cards on a page the pager names (a maintenance answer) is a
  // gap in the listing, not its end.
  const warnIfGap = (page: number) => {
    if (lastPage === null || page > lastPage) return;
    recordStructureWarning({
      source: "nparks",
      selector: "div.event-card",
      detail: `page ${page} of ${lastPage} had no event cards, so the listing has a gap`,
      url: API_URL,
    });
  };

  for (let page = 1; ; page++) {
    const answer = await fetchPage(page);
    if (answer.html === null) {
      listingRefused = answer.refused;
      break;
    }
    const { html } = answer;
    lastPage = parseLastPage(html) ?? lastPage;

    // Stop if no event cards in response
    if (!/<div[^>]*class="[^"]*event-card[^"]*"/i.test(html)) {
      console.log(`[nparks] No event cards on page ${page}, stopping`);
      warnIfGap(page);
      break;
    }

    const cards = parseEventCards(html);
    console.log(`[nparks] Page ${page}: ${cards.length} events`);

    if (cards.length === 0) {
      warnIfGap(page);
      break;
    }
    pagesRead = page;

    for (const card of cards) {
      if (!card.source_id || seen.has(card.source_id)) continue;
      seen.add(card.source_id);
      allInserts.push(card);
    }

    if (lastPage !== null && page >= lastPage) break;
    if (page === MAX_PAGES) {
      reportPageCap({ source: "nparks", url: API_URL, read: page, total: lastPage });
      break;
    }
    await pauseBetweenPages();
  }

  console.log(`[nparks] Total events collected: ${allInserts.length}`);

  if (allInserts.length === 0) {
    return null;
  }

  // Try extractDateTime pipeline (DB rules → shared parsers → source handler)
  // for events that have raw_date_text. PR 3 of inline-autofix-removal:
  // when the pipeline returns null we hand the event over to
  // `applyDateAutoFix` directly. applyDateAutoFix runs inline before
  // upsertEvents (in lib/autofix/date-backstop.ts) — DeepSeek runs during the
  // scrape, subject to throttle + scrape-session dedup, so the row lands
  // in DB with its corrected start_time/end_time on the same scrape tick.
  // Events with no raw_date_text have nothing to feed DeepSeek; skip them.
  // Bounded parallelism: each card's pipeline + DeepSeek fallback is
  // independent, and a `for await` here let one 5-minute DeepSeek timeout stall
  // every remaining card.
  const dateTargets = allInserts.filter((event) => event.raw_date_text);
  await mapWithConcurrency(dateTargets, DEEPSEEK_CONCURRENCY, async (event) => {
    const extracted = await extractDateTime(event.raw_date_text!, "nparks");
    const fromPipeline = extracted ? scheduleToISO(extracted) : null;
    // P0c (audit 2026-06-21): the pipeline can return `extracted.start === "00:00"`
    // when a poisoned `date_format_rules` row matches but its extract_logic only
    // derives the date (not the time). `resolveNparksCardTimes` may already
    // have set a real time from the HH:MMAM regex; in that case the
    // pipeline's midnight would overwrite the card-parser's good time. Only
    // accept the pipeline result when it carries a non-midnight time.
    // Affects: Fort Canning Heritage Tour, Heritage Guided Walk Rail Corridor,
    // Plants & their Superpowers Sounds of Nature S2 (3 events). When the card
    // had no time, the card-parser left start_time at midnight UTC and the
    // pipeline's real time is welcome — that case still flows through as before.
    const pipelineHasRealTime = extracted?.start && extracted.start !== "00:00";
    if (fromPipeline && pipelineHasRealTime) {
      [event.start_time, event.end_time] = [fromPipeline[0], fromPipeline[1]];
    } else if (!fromPipeline || !extracted?.start) {
      await applyDateAutoFix(event, "nparks");
    }
  });

  // I6 (audit 2026-06-21) — detail-page price enrichment.
  // The listing card's `event-card-type-cost` pill is sometimes optimistic
  // ("Free" tag even when the real fee lives in the detail-page ticket
  // panel — audit P2a Pattern B: "June School Holiday Programmes" $60-$72,
  // "Cyanotype Printing" $300). We fetch detail pages for two cohorts:
  //   1. Card said Free → maybe the panel has a real fee that overrides
  //   2. Card has no price at all → look for one
  // Events with a card-level numeric price are left untouched (audit
  // didn't flag those; ADD-only discipline).
  //
  // Best-effort and capped, as sportshub's loop. A page that fails to load is
  // skipped and recorded through `recordSweepFailures`, so a block reaches the
  // digest (#346). A refusal ends the loop, and one of a listing page keeps it
  // from starting. An event whose page was not read, for whatever reason, keeps
  // its stored fee.
  const unpriced = allInserts.filter(
    (e) => e.source_url && (e.is_free === true || e.price_min == null),
  );
  const feeUnread = (event: ScraperEvent) => {
    if (event.price_min == null) event._feeUnread = true;
  };
  const capped = (listed: number) => ({
    source: "nparks",
    selector: "event pages (MAX_DETAIL_FETCHES)",
    detail:
      `read ${MAX_DETAIL_FETCHES} of ${listed} event pages, so the prices of the other ` +
      `${listed - MAX_DETAIL_FETCHES} are not checked this run`,
    url: API_URL,
  });
  const toEnrich = listingRefused ? [] : withinBudget(unpriced, MAX_DETAIL_FETCHES, capped);
  unpriced.slice(toEnrich.length).forEach(feeUnread);
  if (listingRefused && unpriced.length > 0) {
    reportCutShort({
      source: "nparks",
      selector: "event pages",
      detail:
        `the site refused a listing page, so none of the ${unpriced.length} event pages was asked ` +
        "for and their prices are not checked this run",
      url: API_URL,
    });
  }

  if (toEnrich.length > 0) {
    console.log(`[nparks] Fetching detail pages for ${toEnrich.length} events...`);
    let enrichedCount = 0;
    let asked = 0;
    let refused = false;
    const failed: Array<Omit<FetchFailure, "count">> = [];
    const noPrice: ScraperEvent[] = [];
    await mapWithConcurrency(toEnrich, DETAIL_CONCURRENCY, async (event) => {
      if (!event.source_url) return;
      if (refused) return feeUnread(event);
      asked++;
      const page = await fetchTextRecorded("nparks", event.source_url, {
        timeoutMs: 10_000,
        record: (failure) => failed.push(failure),
      });
      if (!page.ok) {
        if (isRefusal(page.status)) refused = true;
        feeUnread(event);
        return;
      }
      const price = extractNparksDetailPrice(page.body);
      if (!price) {
        noPrice.push(event);
        feeUnread(event);
        return;
      }
      if (price.is_free) {
        // Confirmed-free — don't stamp price_min/max for a free event
        // (leave them null so the UI doesn't render "$0"); just ensure
        // is_free remains true.
        event.is_free = true;
        return;
      }
      // Real fee — override the card-level free fallback.
      event.price_min = price.min;
      event.price_max = price.max;
      event.currency = price.currency;
      event.is_free = false;
      enrichedCount++;
    });
    const read = asked - failed.length;
    recordSweepFailures(failed, asked, { fewEscalate: refused });
    if (refused) {
      reportCutShort({
        source: "nparks",
        selector: "event pages",
        detail:
          `read ${read} of ${toEnrich.length} event pages before the site refused one, so the ` +
          "prices of the rest are not checked this run",
        url: API_URL,
      });
    }
    reportPagesWithoutPrice(noPrice, read);
    console.log(`[nparks] Detail-page price enrichment: ${enrichedCount} events updated`);
  }

  return { events: allInserts, coverage: { read: pagesRead, total: lastPage, unit: "pages" } };
}
