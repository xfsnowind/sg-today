/**
 * #404 end to end: an onepa listing record goes through scrapeOnePA and the
 * real upsertEvents into the shared PostgREST fake, so the stored row is what
 * the site reads. A cancellation is stored as known sold out; the next run
 * that reads the record as not cancelled clears it, rather than the #60
 * no-clobber fallback keeping "Sold out" forever.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: {
      events: {
        unique: [["source", "source_id"]],
        defaults: (n) => ({ id: `row-${n}`, review_status: null }),
      },
    },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { scrapeOnePA } from "../../src/sources/onepa.js";

function record(cancelled: boolean | 0 | 1) {
  return {
    ID: "PA-Event-404",
    Name: "Line Dance Workshop",
    Description: null,
    Active: true,
    shareUrl: "events/line-dance-workshop-e404",
    xp: {
      Outlet: { Id: "abc", Name: "Tampines CC" },
      StartDate: "2027-05-20T10:00:00+00:00",
      EndDate: "2027-05-20T11:30:00+00:00",
      MinPrice: 12,
      MaxPrice: 12,
      Cancelled: cancelled,
      Published: 1,
      SummaryBox: "<p>Learn line dance.</p>",
      Timezone: "8.0",
    },
  };
}

function json(body: unknown) {
  return { ok: true, status: 200, json: () => Promise.resolve(body) };
}

async function run(cancelled: boolean | 0 | 1) {
  mockFetch
    .mockResolvedValueOnce(json({ access_token: "anonymous.jwt.token" }))
    .mockResolvedValueOnce(json({ Meta: { Page: 1, TotalPages: 1 }, Items: [record(cancelled)] }))
    .mockResolvedValueOnce(json({ Meta: { Page: 2, TotalPages: 1 }, Items: [] }));
  await scrapeOnePA();
}

function stored() {
  const rows = db.rows("events").filter((r) => r.source === "onepa");
  expect(rows).toHaveLength(1);
  return rows[0];
}

describe("onepa sold-out state through upsertEvents (#404)", () => {
  beforeEach(() => {
    db.reset();
    mockFetch.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("DEEPSEEK_API_KEY", "");
  });

  it("stores a cancellation as known sold out, and clears it when the next run is not cancelled", async () => {
    await run(true);
    expect(stored()).toMatchObject({ is_sold_out: true, is_sold_out_known: true });

    await run(false);
    expect(stored()).toMatchObject({ is_sold_out: false, is_sold_out_known: false });
    expect(stored()).not.toHaveProperty("_soldOutObserved");
  });

  it("writes no is_sold_out_known column for a cancellation when ON_SALE_COLUMN=0", async () => {
    vi.stubEnv("ON_SALE_COLUMN", "0");
    await run(true);
    expect(stored().is_sold_out).toBe(true);
    expect(stored()).not.toHaveProperty("is_sold_out_known");
  });
});
