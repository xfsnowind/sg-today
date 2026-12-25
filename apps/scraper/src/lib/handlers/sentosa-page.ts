/**
 * What a sentosa event page (`/en/things-to-do/events/<slug>/`) says about its
 * event, as our row.
 *
 * The page's own event is at `sitecore.context.pageData.dataSourceFields` of
 * the `__JSS_STATE__` it embeds. The dates under `associatedEvents` in the same
 * state are those of OTHER events ("You may also like"): never read them.
 */
import type { ScraperEvent } from "@sg-today/types";
import { categorizeEvent } from "../categorize.js";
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

/** The named entities of the site's 74 event pages on 2026-12-25; numeric ones are decoded by code. */
const ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  bull: "•",
  reg: "®",
  eacute: "é",
  agrave: "à",
};

/** The text a reader sees. Editors leave old copy in HTML comments, which is not text. */
function plainText(html: unknown): string {
  if (typeof html !== "string") return "";
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole)
    .replace(/\s+/g, " ")
    .trim();
}

/** An instant with a real year: an unset date ships as `0001-01-01T00:00:00Z`. */
function instant(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) || new Date(ms).getUTCFullYear() < 2000 ? null : ms;
}

/**
 * Free to enter, in the page's own words. Narrower than the listing's test,
 * which takes any "complimentary": a page holds the whole description, where
 * that word is an extra of a paid event ("1 complimentary entry with 3 tickets
 * purchased", "a complimentary silhouette card").
 */
const FREE_ENTRY_RE = /\bfree\s+(?:admission|entry)\b|\bno\s+tickets?\s+required\b/i;

function isFreeEntry(fields: PageFields, description: string): boolean {
  const sellsTickets = (fields.ticketOptions ?? []).some(
    (option) => Number(option.fields?.price?.value) > 0,
  );
  return (
    !sellsTickets && FREE_ENTRY_RE.test(`${plainText(fields.hoursDetails?.value)} ${description}`)
  );
}

const HOUR_MS = 3_600_000;
/** An end before this hour is that of the night before: "31 Dec: 10pm to 2am". */
const NIGHT_ENDS_AT_HOUR = 6;

/**
 * The end of the event's last day, 23:59. Not that day's midnight, which the
 * site reads as already over all through the last day (#182).
 */
function endOfLastDay(start: number, end: number): string {
  const lastEvening = Math.max(start, end - NIGHT_ENDS_AT_HOUR * HOUR_MS);
  const lastDay = Date.parse(parseSentosaDate(new Date(lastEvening).toISOString()));
  return new Date(lastDay + 24 * HOUR_MS - 60_000).toISOString();
}

/**
 * The page's event, its slug as `source_id`, or null when the page gives no
 * name or no dates. Days only, as for the listing (`parseSentosaDate`): the
 * clock time in these fields is not the one the page tells its readers.
 */
export function parseSentosaPage(html: string, url: string): ScraperEvent | null {
  const fields = readJssState<PageState>(html)?.sitecore?.context?.pageData?.dataSourceFields;
  const slug = sentosaEventSlug(url);
  const title = plainText(fields?.eventName?.value);
  const start = instant(fields?.startDate?.value);
  const end = instant(fields?.endDate?.value);
  if (!fields || !slug || !title || start === null || end === null) return null;

  const description = plainText(fields.description?.value).slice(0, 500);
  const hint = [
    plainText(fields.locationTagging?.[0]?.fields?.title?.value),
    plainText(fields.categoryTagging?.fields?.title?.value),
  ]
    .filter(Boolean)
    .join(" ");
  const image = fields.image?.value?.src;

  return {
    title,
    description: description || null,
    start_time: parseSentosaDate(new Date(start).toISOString()),
    end_time: endOfLastDay(start, end),
    category: categorizeEvent(title, [title, description, hint].filter(Boolean).join(" ")),
    _categoryHint: hint,
    is_free: isFreeEntry(fields, description),
    is_sold_out: false,
    ticket_url: url,
    image_url: typeof image === "string" && image.startsWith("http") ? image : null,
    source: "sentosa",
    source_id: slug,
    source_url: url,
  };
}
