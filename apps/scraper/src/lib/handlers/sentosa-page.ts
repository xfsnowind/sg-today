/**
 * What a sentosa event page (`/en/things-to-do/events/<slug>/`) says about its
 * event, as our row.
 *
 * The page's own event is at `sitecore.context.pageData.dataSourceFields` of the
 * `__JSS_STATE__` it embeds. The dates under `associatedEvents` in the same state
 * are those of OTHER events ("You may also like"): never read them.
 */
import type { ScraperEvent } from "@sg-today/types";
import { htmlToText } from "../fetch/html-utils.js";
import { parseSentosaDate } from "./sentosa.js";

const EVENT_PAGE_RE =
  /^https:\/\/www\.sentosa\.com\.sg\/en\/things-to-do\/events\/([^/?#]+)\/?(?:[?#].*)?$/i;

/** The page's name in its address, or null for any other address. A stored url carries utm tags. */
export function sentosaEventSlug(url: string | null | undefined): string | null {
  return EVENT_PAGE_RE.exec(url ?? "")?.[1].toLowerCase() ?? null;
}

/** The state a sentosa page embeds, or null when it has none we can parse. */
export function readJssState<T>(html: string): T | null {
  const script = /<script[^>]*id="__JSS_STATE__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  try {
    return script ? (JSON.parse(script[1]) as T) : null;
  } catch {
    return null;
  }
}

interface Titled {
  fields?: { title?: { value?: unknown } };
}

interface PageFields {
  eventName?: { value?: unknown };
  description?: { value?: unknown };
  startDate?: { value?: unknown };
  endDate?: { value?: unknown };
  hoursDetails?: { value?: unknown };
  image?: { value?: { src?: unknown } };
  ticketOptions?: Array<{ fields?: { price?: { value?: unknown } } }> | null;
  locationTagging?: Titled[] | null;
  categoryTagging?: Titled | null;
}

interface PageState {
  sitecore?: { context?: { pageData?: { dataSourceFields?: PageFields } } };
}

/** One event page: its address, and the fields of its own event, none when it holds none. */
export type SentosaPage = PageFields & { url: string };

export const readSentosaPage = (url: string, html: string): SentosaPage => ({
  ...readJssState<PageState>(html)?.sitecore?.context?.pageData?.dataSourceFields,
  url,
});

/** The text a reader sees. Editors leave old copy in HTML comments, which is not text. */
const textOf = (html: unknown): string =>
  typeof html === "string" ? htmlToText(html.replace(/<!--[\s\S]*?-->/g, " ")) : "";

/** The instant of a date we can read: not the 0001 of an unset one, nor a 30 February. */
function instantOf(raw: unknown): number | null {
  return typeof raw === "string" && parseSentosaDate(raw) !== null ? Date.parse(raw) : null;
}

export const pageTitle = (page: SentosaPage) => textOf(page.eventName?.value);
export const pageStart = (page: SentosaPage) => instantOf(page.startDate?.value);
export const pageEnd = (page: SentosaPage) => instantOf(page.endDate?.value);

/**
 * Free to enter, in the page's own words. Narrower than the listing's test, which
 * takes any "complimentary": a page holds the whole description, where that word is
 * an extra of a paid event ("1 complimentary entry with 3 tickets purchased", "a
 * complimentary silhouette card").
 */
const FREE_ENTRY_RE = /\bfree\s+(?:admission|entry)\b|\bno\s+tickets?\s+required\b/i;

function isFreeEntry(page: SentosaPage, description: string): boolean {
  const sellsTickets = (page.ticketOptions ?? []).some(
    (option) => Number(option.fields?.price?.value) > 0,
  );
  return !sellsTickets && FREE_ENTRY_RE.test(`${textOf(page.hoursDetails?.value)} ${description}`);
}

/** An end before 6 am is that of the night before: "31 Dec: 10pm to 2am". */
const NIGHT_MS = 6 * 3_600_000;

/**
 * The page's event, its slug as `source_id`, or null when the page gives no name or
 * no day (`reportMissingFields` names it). Days only, as for the listing
 * (`parseSentosaDate`): the clock time in these fields is not the one the page tells
 * its readers.
 */
export function pageToEvent(page: SentosaPage): ScraperEvent | null {
  const slug = sentosaEventSlug(page.url);
  const title = pageTitle(page);
  const start = pageStart(page);
  const end = pageEnd(page);
  if (!slug || !title || start === null || end === null) return null;

  const dayOf = (instant: number) => parseSentosaDate(new Date(instant).toISOString());
  const startTime = dayOf(start);
  if (startTime === null) return null;
  const description = textOf(page.description?.value).slice(0, 500);
  const image = page.image?.value?.src;

  return {
    title,
    description: description || null,
    start_time: startTime,
    end_time: dayOf(Math.max(start, end - NIGHT_MS)),
    _categoryHint: [page.locationTagging?.[0], page.categoryTagging]
      .map((tag) => textOf(tag?.fields?.title?.value))
      .filter(Boolean)
      .join(" "),
    is_free: isFreeEntry(page, description),
    is_sold_out: false,
    ticket_url: page.url,
    image_url: typeof image === "string" && image.startsWith("http") ? image : null,
    source: "sentosa",
    source_id: slug,
    source_url: page.url,
  } satisfies ScraperEvent;
}
