/**
 * Many events start at the same moment, and Postgres gives rows that tie on the
 * sort column no fixed order between two requests. Dedup reads the table in
 * pages, so a tie across a page boundary could be read twice or not at all. A
 * row read twice was paired with itself and hidden from the site; a row not
 * read left its duplicate showing (#444).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake.js");
  return fakeSupabase({ unstableTies: true });
});
vi.mock("../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { dedup } from "../src/dedup.js";

const event = (i: number, over: object = {}) => ({
  id: `id-${String(i).padStart(5, "0")}`,
  // No word in common, so that no two titles look alike.
  title: `Show${i} by band${i}`,
  source: "eventbrite",
  start_time: "2026-12-19T01:00:00+00:00",
  status: "active",
  source_url: `https://www.eventbrite.sg/e/${i}`,
  updated_at: "2026-12-18T20:00:00+00:00",
  ...over,
});
const hidden = () =>
  db
    .rows("events")
    .filter((r) => r.status === "duplicate")
    .map((r) => r.id);

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  db.reset();
});
afterEach(() => vi.restoreAllMocks());

describe("dedup over events that start at the same moment", () => {
  it("hides none of 1,200 different events", async () => {
    db.rows("events").push(...Array.from({ length: 1200 }, (_, i) => event(i)));
    await dedup();
    expect(hidden()).toEqual([]);
  });

  it.each([0, 700, 1100])("hides the second listing of event %i", async (i) => {
    const title = "Mindstone Singapore AI Meetup";
    db.rows("events").push(...Array.from({ length: 1200 }, (_, k) => event(k)));
    db.rows("events")[i].title = title;
    db.rows("events").push(
      event(9000, { title, source: "meetup", source_url: "https://www.meetup.com/m/events/1" }),
    );
    await dedup();
    expect(hidden()).toEqual(["id-09000"]);
  });
});

// A row that another process stores between two page reads, with an earlier start,
// moves every later row by one. The last row of a page then comes back on the next.
describe("dedup while events are stored between two pages (#769)", () => {
  it("counts a row that was read twice once, and hides none", async () => {
    db.rows("events").push(...Array.from({ length: 1200 }, (_, i) => event(i)));
    db.fault = ({ n }) => {
      if (n === 2) {
        const early = { start_time: "2026-12-18T01:00:00+00:00" };
        db.rows("events").push(event(5000, early), event(5001, early));
      }
      return undefined;
    };

    await dedup();

    expect(hidden()).toEqual([]);
    const lines = vi.mocked(console.log).mock.calls.map(([line]) => line);
    // The two new rows are on the first page, which was read before they came.
    expect(lines).toContain("[dedup] Fetched 1200 active and duplicate events");
    expect(lines).toContain("[dedup] Done — 0 duplicates (0 newly marked, 0 revived)");
  });
});
