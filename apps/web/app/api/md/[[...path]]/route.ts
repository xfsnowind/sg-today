import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import { fetchExhibitionWeek } from "@/lib/fetch-exhibition-week";
import { isAllDayEvent } from "@/lib/event-utils";
import { estimateTokens } from "@/lib/markdown/tokens";
import {
  renderAboutMarkdown,
  renderFaqMarkdown,
  renderContactMarkdown,
  renderPrivacyMarkdown,
} from "@/lib/markdown/static";
import { renderEventsMarkdown } from "@/lib/markdown/events";
import { renderExhibitionsMarkdown } from "@/lib/markdown/exhibitions";
import { renderConcertsMarkdown } from "@/lib/markdown/concerts";
import { DATES, CATEGORIES, DATE_LABELS, CATEGORY_LABELS } from "@/lib/ssg-constants";
import type { DateParam, CategoryParam } from "@/lib/ssg-constants";
import { isValidIsoDay } from "@sg-today/types";
import type { Event } from "@sg-today/types";

export const runtime = "edge";

const CACHE_HEADER = "public, max-age=3600, s-maxage=3600";

function isDate(s: string): s is DateParam {
  return (DATES as readonly string[]).includes(s);
}
function isCategory(s: string): s is CategoryParam {
  return (CATEGORIES as readonly string[]).includes(s);
}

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

function notFoundMarkdown(slug: string): Response {
  const body = `# Not found

The path \`${slug}\` doesn't have a markdown view. The HTML site is the source of truth — try [https://sgtoday.sg](https://sgtoday.sg) or one of the canonical pages:

- [/](https://sgtoday.sg/) — today's events
- [/about](https://sgtoday.sg/about)
- [/faq](https://sgtoday.sg/faq)
- [/contact](https://sgtoday.sg/contact)
- [/privacy](https://sgtoday.sg/privacy)
- [/exhibitions](https://sgtoday.sg/exhibitions)
- [/concerts](https://sgtoday.sg/concerts)
- [/events/today](https://sgtoday.sg/events/today)
- [/events/{date}/{category}](https://sgtoday.sg/events/today/music) — date ∈ today / tomorrow / weekend / week / next-week, category ∈ music / arts / food / sports / family / workshops / tech / others
`;
  return markdownResponse(body, 404);
}

async function fetchEventsForDate(
  date: DateParam,
  category?: CategoryParam,
  search?: string,
  range?: { from?: string; to?: string },
): Promise<{ events: Event[]; truncated: boolean }> {
  try {
    const supabase = getServerSupabase();
    const { data, hasMore } = await getEvents(supabase, {
      date,
      category,
      search,
      from: range?.from,
      to: range?.to,
      limit: 200,
    });
    return { events: data, truncated: hasMore };
  } catch {
    return { events: [], truncated: false };
  }
}

async function fetchExhibitions(): Promise<Event[]> {
  try {
    // The rows and the filter the HTML /exhibitions page lists (#79).
    const week = await fetchExhibitionWeek(getServerSupabase());
    return week.filter((e) => isAllDayEvent(e));
  } catch {
    return [];
  }
}

async function fetchConcerts(): Promise<Event[]> {
  try {
    const supabase = getServerSupabase();
    // A bounded server read, since this body is the response. The HTML
    // page's client refetches; a markdown consumer gets only this, so the
    // bound sits above the whole catalogue (276 on 2026-12-23, recurring
    // concerts included).
    const { data } = await getEvents(supabase, {
      concertsOnly: true,
      orderBy: "start_time",
      limit: 400,
    });
    return data;
  } catch {
    return [];
  }
}

async function renderHomepage(searchParams: URLSearchParams): Promise<string> {
  const dateParam = searchParams.get("date");
  const categoryParam = searchParams.get("category");
  const search = searchParams.get("search") ?? undefined;
  const date = dateParam && isDate(dateParam) ? dateParam : "today";
  const category = categoryParam && isCategory(categoryParam) ? categoryParam : undefined;
  // Review F12: the markdown twin honours ?from=/?to= like the HTML page
  // (the middleware rewrite preserves the query). Same rules as the client:
  // real calendar days only, an inverted pair is dropped whole.
  let from = isValidIsoDay(searchParams.get("from")) ? searchParams.get("from")! : undefined;
  let to = isValidIsoDay(searchParams.get("to")) ? searchParams.get("to")! : undefined;
  if (from && to && from > to) {
    from = undefined;
    to = undefined;
  }
  const hasRange = !!(from || to);
  const { events, truncated } = await fetchEventsForDate(date, category, search, { from, to });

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
  const lead =
    "Refreshed daily from official venue calendars. Markdown twin of the homepage; the canonical HTML view is at https://sgtoday.sg.";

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

  return renderEventsMarkdown({
    heading,
    lead,
    events,
    truncated,
    limit: 50,
    // A custom window spans days like the multi-day presets do.
    groupByDay: hasRange || date === "week" || date === "next-week" || date === "weekend",
    canonicalPath,
  });
}

async function renderEventsPage(date: DateParam, category?: CategoryParam): Promise<string> {
  const { events, truncated } = await fetchEventsForDate(date, category);
  const heading = category
    ? `Singapore ${CATEGORY_LABELS[category]} — ${DATE_LABELS[date]}`
    : `Singapore Events ${DATE_LABELS[date]}`;
  const canonicalPath = category ? `/events/${date}/${category}` : `/events/${date}`;
  return renderEventsMarkdown({
    heading,
    events,
    truncated,
    limit: 50,
    groupByDay: date === "week" || date === "next-week" || date === "weekend",
    canonicalPath,
  });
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
    const body = await renderHomepage(url.searchParams);
    return markdownResponse(body);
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
        const events = await fetchExhibitions();
        return markdownResponse(renderExhibitionsMarkdown({ events }));
      }
      break;
    case "concerts":
      if (rest.length === 0) {
        const events = await fetchConcerts();
        return markdownResponse(renderConcertsMarkdown({ events }));
      }
      break;
    case "events": {
      const [dateSeg, categorySeg, ...extra] = rest;
      if (!dateSeg || !isDate(dateSeg) || extra.length > 0) break;
      if (categorySeg !== undefined && !isCategory(categorySeg)) break;
      const body = await renderEventsPage(dateSeg, categorySeg);
      return markdownResponse(body);
    }
  }

  return notFoundMarkdown("/" + segments.join("/"));
}
