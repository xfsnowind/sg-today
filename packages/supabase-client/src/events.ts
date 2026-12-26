import type { SupabaseClient } from "@supabase/supabase-js";
import { startOfSgtDay, type Database, type Event } from "@sg-today/types";
import { occurrenceRow, type OccurrenceTimes } from "./occurrence-row";
import { planEventRead, rowsToShow, type EventFilters, type ReadPlan } from "./read-plan";
import { readClock, readPage, readToEnd, type EventPage, type RowPage } from "./query";

/** A row of `event_occurrences` with its `events` row joined in. */
interface SessionRow extends OccurrenceTimes {
  event: Event;
}

function oneOffQuery(client: SupabaseClient<Database>, plan: ReadPlan) {
  const { kind, start, end, part } = plan.window;
  // An end stored as today's midnight is mostly a last day without a time, so the
  // event is still on (#182). PostgREST cannot tell it from a party until 12 am:
  // the filters take both, and `eventEndMs` decides (`rowsToShow`).
  const nowIso = plan.now.toISOString();
  const midnightIso = startOfSgtDay(plan.now).toISOString();

  let q = client
    .from("events")
    .select<string, Event>("*, venue:venues(*)", { count: "exact" })
    .eq("status", "active")
    .eq("is_recurring", false);
  if (plan.source) q = q.in("source", plan.source);

  q = q
    .order(part === "running" ? "end_time" : "start_time", { ascending: kind !== "archive" })
    .order("id"); // the unique last key a paged read needs (#466, see fetchAllPages)

  switch (kind) {
    case "archive":
      q = q.lt("start_time", end);
      break;
    case "today":
      q = q.or(
        `and(start_time.gte.${start},start_time.lt.${end}),` +
          `and(start_time.lt.${nowIso},or(end_time.gt.${nowIso},end_time.eq.${midnightIso}))`,
      );
      break;
    case "span":
      q = q
        .lt("start_time", end)
        .or(`end_time.gte.${start},and(end_time.is.null,start_time.gte.${start})`);
  }

  // On top of the window's own filter, so a part never holds a row the view does not.
  const notEnded = `end_time.gte.${nowIso},end_time.eq.${midnightIso}`;
  switch (part) {
    case "starting":
      q = q.gte("start_time", start).or(`${notEnded},end_time.is.null`);
      break;
    case "running":
      q = q.lt("start_time", start).or(notEnded);
      break;
    case "over":
      q = q.gte("start_time", start).lt("end_time", nowIso).neq("end_time", midnightIso);
  }

  if (plan.category) q = q.contains("category", [plan.category]);
  if (plan.search) q = q.or(plan.search);
  return q;
}

async function readOneOffs(
  client: SupabaseClient<Database>,
  plan: ReadPlan,
): Promise<RowPage<Event>> {
  const { offset, limit } = plan;
  switch (plan.oneOffs) {
    case "page":
      return readPage(oneOffQuery(client, plan), offset, limit);
    case "toEnd":
      return readToEnd("[getEvents] non-recurring", () => oneOffQuery(client, plan), offset);
    case "none":
      return { rows: [], count: 0, hasMore: false, nextOffset: offset };
  }
}

async function readSessions(
  client: SupabaseClient<Database>,
  { sessions, source, category, search }: ReadPlan,
): Promise<{ rows: Event[]; count: number }> {
  if (!sessions) return { rows: [], count: 0 };
  const newQuery = () => {
    let q = client
      .from("event_occurrences")
      .select<string, SessionRow>(
        "date, start_time, end_time, event:events!inner(*, venue:venues(*))",
        { count: "exact", head: sessions.read === "count" },
      )
      .gte("date", sessions.from)
      .lt("date", sessions.before)
      .eq("event.status", "active")
      .order("date", { ascending: true })
      .order("id");
    if (source) q = q.in("event.source", source);
    if (category) q = q.contains("event.category", [category]);
    if (search) q = q.or(search, { referencedTable: "events" });
    return q;
  };

  if (sessions.read === "count") {
    const { count, error } = await newQuery();
    if (error) throw error;
    return { rows: [], count: count ?? 0 };
  }
  const { rows } = await readToEnd("[getEvents] recurring", newQuery, 0);
  return { rows: rows.map((row) => occurrenceRow(row.event, row)), count: rows.length };
}

/**
 * The events of a date view, a range or a search. `planEventRead` says what each
 * of them reads and drops.
 */
export async function getEvents(
  client: SupabaseClient<Database>,
  filters: EventFilters = {},
): Promise<EventPage> {
  const plan = planEventRead(filters, readClock(filters.mockDate));
  const [oneOffs, sessions] = await Promise.all([
    readOneOffs(client, plan),
    readSessions(client, plan),
  ]);
  return {
    data: rowsToShow(plan, oneOffs.rows, sessions.rows),
    // 🚨 NOT A DISPLAY COUNT. It is the same on every page (H3), so it has the rows
    // that `rowsToShow` drops: 1,035 for the 279 cards of a week on 2026-09-12. A
    // page counts what it renders (`countRenderedEvents` in the web app's
    // lib/events/classify).
    dbMatchCount: (oneOffs.count ?? oneOffs.rows.length) + sessions.count,
    // From the one-off read alone (M4): the sessions are all on the first page, and
    // `data.length < dbMatchCount` kept a "Load more" that only read empty pages.
    hasMore: oneOffs.hasMore,
    nextOffset: oneOffs.nextOffset,
  };
}
