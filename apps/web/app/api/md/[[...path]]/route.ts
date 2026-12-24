import { getConcerts, getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import { fetchExhibitionWeek } from "@/lib/fetch-exhibition-week";
import { isAllDayEvent } from "@/lib/event-utils";
import { estimateTokens } from "@/lib/markdown/tokens";
import { SITE_URL } from "@/lib/page-metadata";
import { READ_FAILED_HEADERS } from "@/lib/read-error";
import {
  renderAboutMarkdown,
  renderFaqMarkdown,
  renderContactMarkdown,
  renderPrivacyMarkdown,
} from "@/lib/markdown/static";
import { renderEventsMarkdown } from "@/lib/markdown/events";
import { renderExhibitionsMarkdown } from "@/lib/markdown/exhibitions";
import { renderConcertsMarkdown } from "@/lib/markdown/concerts";
import { DATE_LABELS, CATEGORY_LABELS, isDateParam, isCategoryParam } from "@/lib/ssg-constants";
import type { DateParam, CategoryParam } from "@/lib/ssg-constants";
import { parseDayRange } from "@sg-today/types";
import type { DayRange, Event } from "@sg-today/types";

export const runtime = "edge";

const CACHE_HEADER = "public, max-age=3600, s-maxage=3600";

function markdownResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": CACHE_HEADER,
      Vary: "Accept",
      "x-markdown-tokens": String(estimateTokens(body)),
    },
  });
}

/** A page made from rows. Apart, so that only a failed read asks for a retry. */
interface ReadPage<T> {
  read: () => Promise<T>;
  render: (rows: T) => string;
}

interface EventRows {
  events: Event[];
  truncated: boolean;
}

/**
 * A failed read must not look like a day without events: an assistant would
 * tell its user that nothing is on, and the CDN would repeat it for an hour.
 */
async function readMarkdown<T>(path: string, { read, render }: ReadPage<T>): Promise<Response> {
  let rows: T;
  try {
    rows = await read();
  } catch (error) {
    console.error(`[api/md] ${path} could not be read:`, error);
    return new Response(
      `# Temporarily unavailable\n\nThe event list could not be read just now. Try again in a minute, or open [${SITE_URL}](${SITE_URL}).\n`,
      {
        status: 503,
        headers: {
          ...READ_FAILED_HEADERS,
          "Content-Type": "text/markdown; charset=utf-8",
          Vary: "Accept",
        },
      },
    );
  }
  return markdownResponse(render(rows));
}

function notFoundMarkdown(slug: string): Response {
  const body = `# Not found

The path \`${slug}\` doesn't have a markdown view. The HTML site is the source of truth — try [${SITE_URL}](${SITE_URL}) or one of the canonical pages:

- [/](${SITE_URL}/) — today's events
- [/about](${SITE_URL}/about)
- [/faq](${SITE_URL}/faq)
- [/contact](${SITE_URL}/contact)
- [/privacy](${SITE_URL}/privacy)
- [/exhibitions](${SITE_URL}/exhibitions)
- [/concerts](${SITE_URL}/concerts)
- [/events/today](${SITE_URL}/events/today)
- [/events/{date}/{category}](${SITE_URL}/events/today/music) — date ∈ today / tomorrow / weekend / week / next-week, category ∈ music / arts / food / sports / family / workshops / tech / others
`;
  return markdownResponse(body, 404);
}

async function fetchEventsForDate(
  date: DateParam,
  category?: CategoryParam,
  search?: string,
  range?: DayRange,
): Promise<EventRows> {
  const { data, hasMore } = await getEvents(getServerSupabase(), {
    date,
    category,
    search,
    from: range?.from ?? undefined,
    to: range?.to ?? undefined,
    limit: 200,
  });
  return { events: data, truncated: hasMore };
}

async function fetchExhibitions(): Promise<Event[]> {
  // The rows and the filter the HTML /exhibitions page lists (#79).
  const week = await fetchExhibitionWeek(getServerSupabase());
  return week.filter((e) => isAllDayEvent(e));
}

async function fetchConcerts(): Promise<Event[]> {
  // A bounded server read, since this body is the response. The HTML page's
  // client refetches; a markdown consumer gets only this, so the bound sits
  // above the whole catalogue (276 on 2026-12-23, recurring concerts included).
  const { data } = await getConcerts(getServerSupabase(), {
    orderBy: "start_time",
    limit: 400,
  });
  return data;
}

function homepage(searchParams: URLSearchParams): ReadPage<EventRows> {
  const dateParam = searchParams.get("date");
  const categoryParam = searchParams.get("category");
  const search = searchParams.get("search") ?? undefined;
  const date = dateParam && isDateParam(dateParam) ? dateParam : "today";
  const category = categoryParam && isCategoryParam(categoryParam) ? categoryParam : undefined;
  // Review F12: the markdown twin honours ?from=/?to= like the HTML page
  // (the middleware rewrite preserves the query).
  const { from, to } = parseDayRange(searchParams.get("from"), searchParams.get("to"));
  const hasRange = !!(from || to);

  const rangeLabel = hasRange
    ? from && to
      ? `${from} → ${to}`
      : from
        ? `From ${from}`
        : `Until ${to}`
    : null;
  const heading = search
    ? `Search results for "${search}" — Singapore`
    : category
      ? `${CATEGORY_LABELS[category]} in Singapore — ${rangeLabel ?? DATE_LABELS[date]}`
      : `Things to Do in Singapore — ${rangeLabel ?? DATE_LABELS[date]}`;
  const lead = `Refreshed daily from official venue calendars. Markdown twin of the homepage; the canonical HTML view is at ${SITE_URL}.`;

  const rangeQs = hasRange
    ? [from && `from=${from}`, to && `to=${to}`].filter(Boolean).join("&")
    : "";
  const canonicalPath = search
    ? `/?search=${encodeURIComponent(search)}`
    : hasRange
      ? `/?${rangeQs}`
      : category
        ? `/events/${date}/${category}`
        : date === "today"
          ? "/"
          : `/events/${date}`;

  return {
    read: () => fetchEventsForDate(date, category, search, { from, to }),
    render: ({ events, truncated }) =>
      renderEventsMarkdown({
        heading,
        lead,
        events,
        truncated,
        limit: 50,
        // A custom window spans days like the multi-day presets do.
        groupByDay: hasRange || date === "week" || date === "next-week" || date === "weekend",
        canonicalPath,
      }),
  };
}

function eventsPage(date: DateParam, category?: CategoryParam): ReadPage<EventRows> {
  const heading = category
    ? `Singapore ${CATEGORY_LABELS[category]} — ${DATE_LABELS[date]}`
    : `Singapore Events ${DATE_LABELS[date]}`;
  const canonicalPath = category ? `/events/${date}/${category}` : `/events/${date}`;
  return {
    read: () => fetchEventsForDate(date, category),
    render: ({ events, truncated }) =>
      renderEventsMarkdown({
        heading,
        events,
        truncated,
        limit: 50,
        groupByDay: date === "week" || date === "next-week" || date === "weekend",
        canonicalPath,
      }),
  };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
): Promise<Response> {
  const { path } = await context.params;
  const segments = path ?? [];
  const url = new URL(request.url);

  // /api/md or /api/md/  → homepage
  if (segments.length === 0) {
    return readMarkdown(url.pathname + url.search, homepage(url.searchParams));
  }

  const [first, ...rest] = segments;

  switch (first) {
    case "about":
      if (rest.length === 0) return markdownResponse(renderAboutMarkdown());
      break;
    case "faq":
      if (rest.length === 0) return markdownResponse(renderFaqMarkdown());
      break;
    case "contact":
      if (rest.length === 0) return markdownResponse(renderContactMarkdown());
      break;
    case "privacy":
      if (rest.length === 0) return markdownResponse(renderPrivacyMarkdown());
      break;
    case "exhibitions":
      if (rest.length === 0) {
        return readMarkdown(url.pathname, {
          read: fetchExhibitions,
          render: (events) => renderExhibitionsMarkdown({ events }),
        });
      }
      break;
    case "concerts":
      if (rest.length === 0) {
        return readMarkdown(url.pathname, {
          read: fetchConcerts,
          render: (events) => renderConcertsMarkdown({ events }),
        });
      }
      break;
    case "events": {
      const [dateSeg, categorySeg, ...extra] = rest;
      if (!dateSeg || !isDateParam(dateSeg) || extra.length > 0) break;
      if (categorySeg !== undefined && !isCategoryParam(categorySeg)) break;
      return readMarkdown(url.pathname, eventsPage(dateSeg, categorySeg));
    }
  }

  return notFoundMarkdown("/" + segments.join("/"));
}
