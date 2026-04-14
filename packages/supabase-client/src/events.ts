import type { SupabaseClient } from "@supabase/supabase-js";
import type { Event, EventFilters } from "@sg-today/types";

/** Fetch the current server time from Supabase so we don't rely on client clock */
async function getServerNow(client: SupabaseClient): Promise<Date> {
  try {
    const { data } = await client.rpc("now" as never);
    if (data) return new Date(data as string);
  } catch {
    /* fallback */
  }
  return new Date();
}

function getDateRange(filter: string, serverNow: Date): { start: string; end: string } {
  const sg = new Date(serverNow.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
  const sod = new Date(sg);
  sod.setHours(0, 0, 0, 0);

  switch (filter) {
    case "today": {
      const e = new Date(sod);
      e.setDate(e.getDate() + 1);
      return { start: sod.toISOString(), end: e.toISOString() };
    }
    case "tomorrow": {
      const s = new Date(sod);
      s.setDate(s.getDate() + 1);
      const e = new Date(s);
      e.setDate(e.getDate() + 1);
      return { start: s.toISOString(), end: e.toISOString() };
    }
    case "weekend": {
      const dow = sg.getDay();
      const daysToSat = dow === 0 ? -1 : 6 - dow;
      const saturday = new Date(sod);
      saturday.setDate(saturday.getDate() + daysToSat);
      const monday = new Date(saturday);
      monday.setDate(monday.getDate() + 2);
      return { start: saturday.toISOString(), end: monday.toISOString() };
    }
    case "week": {
      const e = new Date(sod);
      e.setDate(e.getDate() + 7);
      return { start: sod.toISOString(), end: e.toISOString() };
    }
    case "past": {
      const pastEnd = new Date(sod);
      const pastStart = new Date(sod);
      pastStart.setDate(pastStart.getDate() - 30);
      return { start: pastStart.toISOString(), end: pastEnd.toISOString() };
    }
    default:
      return getDateRange("today", serverNow);
  }
}

const DEFAULT_DURATION_MS = 3 * 60 * 60 * 1000; // 3 hours

function isEventOver(e: Event, nowMs: number): boolean {
  if (e.end_time) return new Date(e.end_time).getTime() < nowMs;
  const startMs = new Date(e.start_time).getTime();
  const startDate = new Date(e.start_time);
  const hasSpecificTime = !(startDate.getUTCHours() === 0 && startDate.getUTCMinutes() === 0);
  if (hasSpecificTime) return startMs + DEFAULT_DURATION_MS < nowMs;
  return false;
}

export async function getEvents(
  client: SupabaseClient,
  filters: EventFilters = {},
): Promise<{ data: Event[]; count: number }> {
  const { category, date = "today", search, offset = 0, limit = 30 } = filters;

  // Use server time for all time-based logic
  const serverNow = await getServerNow(client);
  const nowMs = serverNow.getTime();
  const { start, end } = getDateRange(date, serverNow);
  const isPast = date === "past";

  let query = client
    .from("events")
    .select("*, venue:venues(*)", { count: "exact" })
    .eq("status", "active")
    .order("start_time", { ascending: !isPast })
    .range(offset, offset + limit - 1);

  if (isPast) {
    query = query.lt("start_time", end);
  } else {
    // Include events that:
    // 1. Start within the date range, OR
    // 2. Started before now but still happening (end_time > now)
    const nowIso = serverNow.toISOString();
    query = query.or(
      `and(start_time.gte.${start},start_time.lt.${end}),and(start_time.lt.${nowIso},end_time.gt.${nowIso})`,
    );
  }

  if (category && category !== "all") {
    if (category === "free") {
      // Free = explicitly free OR no price info at all
      query = query.or("is_free.eq.true,and(price_min.is.null,price_max.is.null)");
    } else {
      query = query.contains("category", [category]);
    }
  }

  if (search) {
    query = query.textSearch("title", search, { type: "websearch" });
  }

  const { data, error, count } = await query;
  if (error) throw error;

  let filtered = (data ?? []) as Event[];

  if (isPast) {
    filtered = filtered.filter((e) => isEventOver(e, nowMs));
  } else {
    filtered = filtered.filter((e) => !isEventOver(e, nowMs));
  }

  return { data: filtered, count: filtered.length };
}
