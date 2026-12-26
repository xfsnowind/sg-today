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
import { parseSentosaDate, parseSentosaEnd } from "./sentosa.js";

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

const stringOf = (value: unknown): string => (typeof value === "string" ? value : "");

/** The HTML a reader sees. Editors leave old copy in HTML comments. */
const shownHtml = (html: unknown): string => stringOf(html).replace(/<!--[\s\S]*?-->/g, " ");
const textOf = (html: unknown): string => htmlToText(shownHtml(html));

export const pageTitle = (page: SentosaPage) => textOf(page.eventName?.value);
/** The dates as the page writes them, "" for one it does not have. */
export const pageStart = (page: SentosaPage) => stringOf(page.startDate?.value);
export const pageEnd = (page: SentosaPage) => stringOf(page.endDate?.value);

/**
 * Free to enter, in the page's own words. Narrower than the listing's test, which
 * takes any "complimentary": a page holds the whole description, where that word is
 * an extra of a paid event ("1 complimentary entry with 3 tickets purchased", "a
 * complimentary silhouette card").
 */
const FREE_ENTRY_RE = /\bfree\s+(?:admission|entry)\b|\bno\s+tickets?\s+required\b/i;

/**
 * A paragraph or a list item, which counts as free admission when "Free" is all it says and
 * the page names no price: in a list of prices it is the one of "Child below 3".
 */
const BLOCK_RE = /<(p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
const PRICE_RE = /(?:\$|\bSGD)\s*\d/i;

function isFreeEntry(page: SentosaPage, description: string): boolean {
  const sellsTickets = (page.ticketOptions ?? []).some(
    (option) => Number(option.fields?.price?.value) > 0,
  );
  if (sellsTickets) return false;
  const details = shownHtml(page.hoursDetails?.value);
  if (FREE_ENTRY_RE.test(`${htmlToText(details)} ${description}`)) return true;
  if (PRICE_RE.test(`${htmlToText(details)} ${textOf(page.description?.value)}`)) return false;
  return [...details.matchAll(BLOCK_RE)].some((block) => /^free$/i.test(htmlToText(block[2])));
}

/**
 * The page's event, its slug as `source_id`, or null when the page gives no name or
 * no start (the digest names it). Days only, as for the listing
 * (`parseSentosaDate`): the clock time in these fields is not the one the page tells
 * its readers.
 */
export function pageToEvent(page: SentosaPage): ScraperEvent | null {
  const slug = sentosaEventSlug(page.url);
  const title = pageTitle(page);
  if (!slug || !title) return null;
  const startTime = parseSentosaDate(pageStart(page), title);
  if (startTime === null) return null;
  const description = textOf(page.description?.value).slice(0, 500);
  const image = page.image?.value?.src;

  return {
    title,
    description: description || null,
    start_time: startTime,
    end_time: parseSentosaEnd(pageEnd(page), title, startTime),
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
