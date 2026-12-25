/**
 * What the event page of a Kallang show changes about the row that its card gave: the days,
 * the hours, the price and the text of the ticket release, or a row per match.
 *
 * The readers of the single parts are in files of their own (`sportshub.ts`,
 * `sportshub-dates-panel.ts`, `sportshub-price.ts`, `kallang-detail.ts` and so on). This one
 * has their order, and what is done with what they find. `sportshub-time.ts` lists every step
 * that writes `start_time`.
 */
import { DateTime } from "luxon";
import type { ScraperEvent } from "@sg-today/types";
import { fromISO, SGT, sgtDate } from "../dates/sgt-time.js";
import { recordStructureWarning } from "../health/structure-warnings.js";
import { sessionEndIso } from "../occurrences/occurrence-generator.js";
import {
  assertSignatureConsistent,
  detailToText,
  dropEscapedDataLayer,
  kallangOwnPart,
  onsaleSignature,
  type OwnPart,
} from "./kallang-detail.js";
import { extractKallangDatesPanel, type KallangDatesPanel } from "./sportshub-dates-panel.js";
import {
  kallangRunClocks,
  kallangShowsByDay,
  splitKallangSeries,
} from "./sportshub-match-split.js";
import { extractKallangPriceTable, namesTicketPrices } from "./sportshub-price-table.js";
import { extractKallangLowestPrice, extractKallangPrice } from "./sportshub-price.js";
import { applyKallangTime, type ClocklessRun } from "./sportshub-time.js";
import { extractKallangDate, needsTimeEnrichment } from "./sportshub.js";

/** What a show is after its page was read. */
export interface KallangDetail {
  /** The show itself, or its matches. */
  rows: ScraperEvent[];
  /**
   * Set when the show is a run of days and its Dates panel has no hour. Such a run is
   * finished by `settleClocklessRun`, after the last step that can still find one.
   */
  run: ClocklessRun | null;
}

/**
 * Reads the page into `event`, part by part. It is changed in place, so that when a part
 * throws, what the parts before it wrote stays. The run is lost then, as it is handed back:
 * a part that can throw belongs before the Dates panel.
 *
 * No part sees the cards of other events that end the page (#836). `prose` is for a part that
 * reads sentences, as those cards have some too.
 */
export function applyKallangDetail(event: ScraperEvent, page: string): KallangDetail {
  const own = kallangOwnPart(page, event.source_url ?? undefined);
  const { html, prose } = own;
  // Asked first, as the day of the page can take the end of the card's days away.
  const cardHasDays = hasSeveralDays(event);
  moveToDayOfPage(event, prose);
  keepReleaseText(event, prose);
  const panel = extractKallangDatesPanel(html);
  const run = panel && applyDatesPanel(event, html, panel);
  if (cardHasDays && panel?.dates.length === 1) becomeOneDay(event, panel.dates[0]);
  applyPrice(event, own);

  const matches = splitKallangSeries(event, html, panel);
  if (matches) {
    console.log(
      `[sportshub] Split "${event.title?.slice(0, 40)}" into ${matches.length} per-match rows`,
    );
    return { rows: matches, run: null };
  }

  // An hour of the panel is the event's own, even 8AM, which `needsTimeEnrichment` takes for
  // no hour. The rest of the page is less sure.
  if (!panel?.startTime && needsTimeEnrichment(event.start_time)) {
    applyKallangTime(event, own, run);
  }
  return { rows: [event], run };
}

/**
 * The day of the card sometimes drifts from the schedule (audit 2026-05-01: Dragon Boat
 * Sprint by 1 day, PGL Major by 3). The structured data or the date line of the page
 * corrects it.
 */
function moveToDayOfPage(event: ScraperEvent, html: string): void {
  const page = extractKallangDate(html);
  if (!page) return;
  const cardDay = fromISO(event.start_time).setZone(SGT).startOf("day");
  const pageDay = DateTime.fromISO(page.start, { zone: SGT }).startOf("day");
  // Not true either for a card whose day is not on the calendar.
  if (Math.abs(pageDay.diff(cardDay, "days").days) >= 1) {
    event.start_time = mergeDateWithTime(event.start_time, page.start);
    event.end_time = page.end
      ? mergeDateWithTime(event.end_time ?? event.start_time, page.end)
      : null;
    console.log(
      `[sportshub] Date corrected for "${event.title?.slice(0, 40)}" → ${event.start_time}`,
    );
  }
}

/**
 * `iso` on the day `date` (YYYY-MM-DD), with its clock. A bare day, which is an SGT midnight
 * with its `+08:00`, stays one in that form. The rest comes out in UTC.
 */
function mergeDateWithTime(iso: string, date: string): string {
  const native = fromISO(iso);
  // The offset is asked, because Luxon names the zone of a `+08:00` text "UTC+8".
  if (native.offset === 480 && native.hour === 0 && native.minute === 0 && native.second === 0) {
    return `${date}T00:00:00+08:00`;
  }
  const merged = native.set({
    year: parseInt(date.slice(0, 4), 10),
    month: parseInt(date.slice(5, 7), 10),
    day: parseInt(date.slice(8, 10), 10),
  });
  return merged.toUTC().toISO()!;
}

/**
 * Keeps the part of the page about the ticket release (#61). The source reads it once the
 * start of the show has settled, from the page it already has: no further request.
 *
 * Order is load-bearing: the escaped-duplicate strip is HTML-layer, then text. Reversed, it
 * is inert.
 */
function keepReleaseText(event: ScraperEvent, html: string): void {
  const body = detailToText(dropEscapedDataLayer(html));
  const signature = onsaleSignature(body);
  // Warns ONLY when the signature drops markers the body carries — never on an empty
  // signature, which 21% of pages legitimately produce and which would pin a warning into
  // every digest subject.
  assertSignatureConsistent(body, signature, event.source_url ?? undefined);
  if (signature) event._pendingOnSaleText = signature;
}

/**
 * The Dates panel is the AUTHORITATIVE schedule. Measured over all 31 live detail pages
 * (2026-08-26), the card's machine `dates[]` is wrong on ~10%, and the panel is right every
 * time: BIGBANG's `dates[]` said 2027-02-20 for a 17 Oct 2026 show, Fan Swap Zone's put
 * 28/29 Nov in OCTOBER and dropped 20 Dec, Pickleball's carried two long-expired May days.
 * Without a panel the days of the card stay, and the panel's reader has told the digest.
 *
 * 🚨 NEVER synthesise an end time. A last day padded with 23:59 put "8:00 pm – 11:59 pm" on
 * the live site for The Weeknd's "2 - 3 Oct 2026": two separate 8pm shows, advertised as 52
 * continuous hours. Kallang states no end for a concert (verified on the live Avenged
 * Sevenfold and The Weeknd pages 2026-09-04), and the UI renders a bare start time for a
 * null end.
 */
function applyDatesPanel(
  event: ScraperEvent,
  html: string,
  panel: KallangDatesPanel,
): ClocklessRun | null {
  const { dates, startTime, endTime, laterEnds } = panel;
  const lastDay = dates[dates.length - 1];
  const laterEnd = laterEnds?.get(lastDay);
  event.start_time = `${dates[0]}T${startTime ?? "00:00"}:00+08:00`;
  event.end_time = endTime ? `${lastDay}T${endTime}:00+08:00` : null;
  if (startTime && laterEnd) event.end_time = sessionEndIso(lastDay, startTime, laterEnd);
  if (dates.length === 1) return null;

  // Days in a row without an hour are one long event (a fair, a race, the 23-day National
  // Stadium Experience). `dates[]` of the card must not contradict them.
  if (panel.contiguous && startTime === null) {
    event.is_recurring = false;
    delete event._pendingOccurrences;
    const clocks = kallangRunClocks(html, dates);
    const shows = clocks?.size === 0 ? kallangShowsByDay(html, dates) : null;
    return shows ? { days: [...shows.keys()], clocks: shows } : { days: dates, clocks };
  }

  // Days with an hour are separate shows ("Sat & Sun, 6 & 7 Mar" at 6PM is two), and so are
  // days with a gap between them. As one event they would claim the time in between. BIGBANG,
  // Westlife and Stray Kids each lost a night from the site that way.
  event.is_recurring = true;
  event._pendingOccurrences = dates.map((date) => ({
    date,
    ...(startTime ? { start_time: startTime } : {}),
    ...(endTime ? { end_time: laterEnds?.get(date) ?? endTime } : {}),
  }));
  return null;
}

/** Days with a gap are sessions, and days in a row end on the last one. */
function hasSeveralDays({ start_time, end_time, _pendingOccurrences }: ScraperEvent): boolean {
  return Boolean(_pendingOccurrences || (end_time && sgtDate(end_time) !== sgtDate(start_time)));
}

/**
 * The page has one day left of a card that lists several: the others are over or called off
 * (#779). The text of the card names them too, and DeepSeek, asked for the hour, moved the
 * show to one of them.
 */
function becomeOneDay(event: ScraperEvent, day: string): void {
  event.is_recurring = false;
  event.raw_date_text = DateTime.fromISO(day, { zone: SGT }).toFormat("d LLL yyyy");
  delete event._pendingOccurrences;
}

/**
 * The price line before the category table: a range that a page states is the editor's own
 * summary, and the table has every seat category, with the restricted views and packages.
 * The table is a reader of its own (#61), so that the fee rules of the first one
 * (audit 2026-04-29) stay as they are. A sentence with the lowest price alone comes last.
 *
 * An event page that names no price takes the stored one away: without the keys, the row
 * would keep it for good. A page whose sentences are not trusted, or whose prices we cannot
 * read, says nothing about it.
 */
function applyPrice(event: ScraperEvent, { html, prose }: OwnPart): void {
  const price =
    extractKallangPrice(prose) ??
    extractKallangPriceTable(html) ??
    extractKallangLowestPrice(prose);
  if (price) {
    event.price_min = price.min;
    event.price_max = price.max;
    event.currency = price.currency;
  } else if (namesTicketPrices(prose)) {
    recordStructureWarning({
      source: "sportshub",
      selector: "Ticket Prices",
      detail:
        "an event page has amounts under Ticket Prices that no price reader takes, so the " +
        "event keeps its stored price",
      url: event.source_url ?? undefined,
    });
  } else if (prose) {
    event.price_min = null;
    event.price_max = null;
    event.currency = "SGD";
  }
}
