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

  let query = client
    .from("events")
    .select("*, venue:venues(*)", { count: "exact" })
    .eq("status", "active")
    .gte("start_time", start)
    .lt("start_time", end)
    .order("start_time", { ascending: true })
    .range(offset, offset + limit - 1);

  if (category && category !== "all") {
    query = query.contains("category", [category]);
  }

  if (search) {
    query = query.textSearch("title", search, { type: "websearch" });
  }

  const { data, error, count } = await query;
  if (error) throw error;
  return { data: (data ?? []) as Event[], count: count ?? 0 };
}
