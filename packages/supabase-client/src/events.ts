import type { SupabaseClient } from "@supabase/supabase-js";
import type { Event, EventFilters } from "@sg-today/types";

function getDateRange(filter: string): { start: string; end: string } {
  const now = new Date();
  const sg = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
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
      // Past events: ended before start of today
      const pastEnd = new Date(sod);
      const pastStart = new Date(sod);
      pastStart.setDate(pastStart.getDate() - 30); // last 30 days
      return { start: pastStart.toISOString(), end: pastEnd.toISOString() };
    }
    default:
      return getDateRange("today");
  }
}

export async function getEvents(
  client: SupabaseClient,
  filters: EventFilters = {},
): Promise<{ data: Event[]; count: number }> {
  const { category, date = "today", search, offset = 0, limit = 30 } = filters;
  const { start, end } = getDateRange(date);
  const isPast = date === "past";

  let query = client
    .from("events")
    .select("*, venue:venues(*)", { count: "exact" })
    .eq("status", "active")
    .order("start_time", { ascending: !isPast }) // past events: newest first
    .range(offset, offset + limit - 1);

  if (isPast) {
    query = query.lt("start_time", end);
  } else {
    query = query.gte("start_time", start).lt("start_time", end);
  }

  if (category && category !== "all") {
    query = query.contains("category", [category]);
  }

  if (search) {
    query = query.textSearch("title", search, { type: "websearch" });
  }

  const { data, error, count } = await query;
  if (error) throw error;

  let filtered = (data ?? []) as Event[];
  const now = new Date().toISOString();

  if (isPast) {
    // Past: only show events that have actually ended
    filtered = filtered.filter((e) => {
      if (e.end_time) return e.end_time < now;
      return e.start_time < now;
    });
  } else {
    // Current: exclude events whose end_time has already passed
    filtered = filtered.filter((e) => {
      if (e.end_time) return e.end_time >= now;
      return true; // no end_time = still valid
    });
  }

  return { data: filtered, count: filtered.length };
}
