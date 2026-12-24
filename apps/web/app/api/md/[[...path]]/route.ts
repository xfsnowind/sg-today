import { getConcerts, getEvents, type ViewPart } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import { fetchExhibitionWeek } from "@/lib/fetch-exhibition-week";
import { byStartAsc } from "@/lib/concert-rail-rank";
import { isAllDayEvent } from "@/lib/events/classify";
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
import { MARKDOWN_PAGES, parseMarkdownRoute, type MarkdownPage } from "@/lib/markdown/paths";
import { DATE_LABELS, CATEGORY_LABELS, isDateParam, isCategoryParam } from "@/lib/ssg-constants";
import type { DateParam, CategoryParam } from "@/lib/ssg-constants";
import { isEventOver, parseDayRange } from "@sg-today/types";
import type { DayRange, Event } from "@sg-today/types";

export const runtime = "edge";

/** Events on one page. An assistant cannot scroll on, so what comes first matters (#753). */
const EVENTS_PER_PAGE = 50;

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
  /** In the order they are listed. */
  events: Event[];
  /** Those of `events` that started before the window. */
  running?: ReadonlySet<Event>;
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
${MARKDOWN_PAGES.map((page) => `- [/${page}](${SITE_URL}/${page})`).join("\n")}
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
  const supabase = getServerSupabase();
  const view = {
    date,
    category,
    from: range?.from ?? undefined,
    to: range?.to ?? undefined,
  };
  if (search) {
    const { data, hasMore } = await getEvents(supabase, { ...view, search, limit: 200 });
    return { events: data, truncated: hasMore };
  }

  // First what starts in the window, then what runs already, last what is over.
  // By start time alone, the events that run for months hid all of today's.
  // A part is read only while the page has room, and one row further: that row
  // tells that there are more.
  const nowMs = Date.now();
  const rows: Record<ViewPart, Event[]> = { starting: [], running: [], over: [] };
  const listed = new Set<string>();
  for (const part of ["starting", "running", "over"] as const) {
    // `starting` can need a second read: a row without an end is over three
    // hours after its start, and the database filter cannot tell.
    let page = { hasMore: true, nextOffset: 0 };
    while (page.hasMore) {
      const ahead = rows.starting.length + rows.running.length;
      const room = EVENTS_PER_PAGE + 1 - ahead - (part === "over" ? rows.over.length : 0);
      if (room <= 0) break;
      const read = await getEvents(supabase, {
        ...view,
        part,
        offset: page.nextOffset,
        limit: part === "starting" ? EVENTS_PER_PAGE + 1 : room,
      });
      for (const e of read.data) {
        // Its session is on the page. An event can have some and not be marked recurring.
        if (!e._occurrence_date && listed.has(e.id)) continue;
        listed.add(e.id);
        rows[isEventOver(e, nowMs) ? "over" : part].push(e);
      }
      page = read;
    }
  }

  const events = [
    ...rows.starting.sort(byStartAsc),
    ...rows.running,
    ...rows.over.sort(byStartAsc),
  ];
  return { events, running: new Set(rows.running), truncated: events.length > EVENTS_PER_PAGE };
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
    render: (rows) =>
      renderEventsMarkdown({
        ...rows,
        heading,
        lead,
        limit: EVENTS_PER_PAGE,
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
    render: (rows) =>
      renderEventsMarkdown({
        ...rows,
        heading,
        limit: EVENTS_PER_PAGE,
        groupByDay: date === "week" || date === "next-week" || date === "weekend",
        canonicalPath,
      }),
  };
}

/** A page without rows is its render alone: it reads nothing, so it never asks for a retry. */
const PAGES: Record<MarkdownPage, (() => string) | ReadPage<Event[]>> = {
  about: renderAboutMarkdown,
  faq: renderFaqMarkdown,
  contact: renderContactMarkdown,
  privacy: renderPrivacyMarkdown,
  exhibitions: {
    read: fetchExhibitions,
    render: (events) => renderExhibitionsMarkdown({ events }),
  },
  concerts: {
    read: fetchConcerts,
    render: (events) => renderConcertsMarkdown({ events }),
  },
};

export async function GET(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
): Promise<Response> {
  const segments = (await context.params).path ?? [];
  const url = new URL(request.url);
  const route = parseMarkdownRoute(segments);
  if (!route) return notFoundMarkdown("/" + segments.join("/"));

  switch (route.kind) {
    case "home":
      return readMarkdown(url.pathname + url.search, homepage(url.searchParams));
    case "page": {
      const page = PAGES[route.page];
      return typeof page === "function"
        ? markdownResponse(page())
        : readMarkdown(url.pathname, page);
    }
    case "events":
      return readMarkdown(url.pathname, eventsPage(route.date, route.category));
  }
}
