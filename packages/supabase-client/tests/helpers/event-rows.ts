import type { Event } from "@sg-today/types";
import type { fakePostgrest, Row } from "./postgrest";

/**
 * A June 2026 catalogue for the recorded reads. The 1st is a Monday. On both
 * sides of every window edge a preset can have on Wednesday the 3rd, Sunday the
 * 7th and Monday the 8th, it holds a row that starts at 00:00 (no end), 00:01
 * and 23:59 SGT, because a UTC filter and an SGT day disagree there (#430).
 */

const utc = (sgt: string) => new Date(`${sgt}:00+08:00`).toISOString().replace(".000Z", "+00:00");
const day = (d: number, clock = "00:00") => `2026-06-${String(d).padStart(2, "0")}T${clock}`;

function event(id: string, start: string, end: string | null, more: Partial<Event> = {}): Row {
  return {
    id,
    title: id,
    description: null,
    language: "en",
    start_time: utc(start),
    end_time: end && utc(end),
    venue_id: null,
    category: ["arts"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "natgallery",
    source_id: id,
    source_url: `https://example.com/${encodeURIComponent(id)}`,
    status: "active",
    created_at: "2026-05-01T00:00:00+00:00",
    updated_at: "2026-05-01T00:00:00+00:00",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue: null,
    ...more,
  };
}

const music = { category: ["music"], source: "sistic" };
const arena = { category: ["music"], source: "sportshub" };

const EDGE_DAYS = [2, 3, 4, 5, 6, 7, 8, 9, 14, 15, 21, 22];
const atTheEdges = EDGE_DAYS.flatMap((d) => [
  event(day(d, "00:00"), day(d), null, { updated_at: utc(day(1, "10:00")) }),
  event(day(d, "00:01"), day(d, "00:01"), day(d, "01:00"), {
    ...music,
    description: "Late jazz",
    // Released one after the other, the last show first.
    on_sale_at: `2026-05-${String(30 - d).padStart(2, "0")}T02:00:00+00:00`,
    updated_at: utc(day(1, "11:00")),
  }),
  event(day(d, "23:59"), day(d, "23:59"), day(d + 1, "00:30"), {
    category: ["family", "arts"],
    source: "onepa",
    updated_at: utc(day(1, "12:00")),
  }),
]);

const others = [
  event("exhibition", "2026-05-01T10:00", "2026-08-31T19:00", { updated_at: utc(day(2, "09:00")) }),
  event("ended exhibition", "2026-05-01T10:00", day(2)),
  // A date-only end: the last day's SGT midnight.
  event("exhibition until the 8th", "2026-05-01T10:00", day(8)),
  event("cancelled", day(8, "20:00"), null, { status: "cancelled" }),
  event("stadium", "2026-07-10T19:30", "2026-07-10T22:30", arena),
  event("three days without a clock", day(6), day(8), arena),
  event("two days without a clock", day(8), day(9), { ...music, title: "jazz weekend" }),
];

const nights = (id: string, days: number[], start: string | null, end: string | null): Row[] =>
  days.map((d) => ({
    id: `${id} ${day(d).slice(0, 10)}`,
    event_id: id,
    date: day(d).slice(0, 10),
    start_time: start,
    end_time: end,
  }));

const series = [
  event("daily show", day(1, "20:00"), "2026-06-30T22:00", {
    is_recurring: true,
    source: "mandai",
  }),
  event("open days", day(5), null, {
    is_recurring: true,
    source: "gbtb",
    category: ["family"],
  }),
  event("late show", day(6, "23:59"), day(8, "00:30"), {
    ...music,
    is_recurring: true,
    title: "Late jazz show",
  }),
  event("stadium run", day(7, "19:00"), day(9, "22:00"), { ...arena, is_recurring: true }),
];

const occurrences = [
  ...nights("daily show", EDGE_DAYS, "20:00:00", "22:00:00"),
  ...nights("open days", [6, 7, 8, 9], null, null),
  ...nights("late show", [6, 7, 8], "23:59:00", "00:30:00"),
  ...nights("stadium run", [7, 8, 9], "19:00:00", null),
  // A row whose flag and occurrences disagree must not be listed twice.
  ...nights(day(8, "00:01"), [8], "00:01:00", null),
];

export function seedJune2026(db: ReturnType<typeof fakePostgrest>): void {
  db.events = [...atTheEdges, ...others, ...series];
  db.occurrences = occurrences;
}

/** The moments to read at: a plain weekday, and the minutes around a week's last midnight. */
export const CLOCKS = [
  "2026-06-03T10:00:00",
  "2026-06-07T23:59:00",
  "2026-06-08T00:00:00",
  "2026-06-08T00:01:00",
];

/** One line per row: the fields a read rewrites, and the rest of it by id. */
export function rowLines(rows: Event[]): string {
  const span = (e: { start_time: string; end_time: string | null }) =>
    `${e.start_time} to ${e.end_time}`;
  return rows
    .map((e) => {
      const parts = [`  ${e.id}: ${span(e)}`];
      if (e._occurrence_date) {
        parts.push(`on ${e._occurrence_date} of ${e._parent_start_time} to ${e._parent_end_time}`);
      }
      if (e._upcoming_performances) {
        parts.push(`ahead ${e._upcoming_performances.map(span).join(", ")}`);
      }
      return parts.join(" | ");
    })
    .join("\n");
}
