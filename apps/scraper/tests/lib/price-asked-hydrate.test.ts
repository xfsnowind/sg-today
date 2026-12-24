/**
 * `hydratePriceAskState` — load `price_asked_at` / `raw_price_text` from the DB
 * onto the in-memory events BEFORE the price autofix runs.
 *
 * Why this is needed (measured 2026-08-11, after `price_asked_at` shipped):
 * the stamp landed in the database and `price_patterns` grew from 0 to 2 rows,
 * yet two consecutive slow runs STILL each paid 2,293 tokens for the same
 * visitsg card. The skip in `applyPriceAutoFix` reads `event.price_asked_at`,
 * but `enrichPriceFromProse` operates on `EventInsert` objects that the
 * scraper has just constructed from the source page — the field is
 * ALWAYS undefined there, because nothing reads the database on that path.
 *
 * Write direction worked (in-memory object -> upsertEvents -> DB); read
 * direction did not exist. `applyDateAutoFix` gets away with the same pattern
 * only because it runs INSIDE `upsertEvents`, which has already queried
 * `existingMap`; the price path runs in the scraper BEFORE the upsert.
 *
 * The unit tests for the skip passed because they hand-constructed events
 * carrying a stamp — a state production could never produce. This helper is
 * what makes that state real.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

const { mockIn, captured } = vi.hoisted(() => ({
  mockIn: vi.fn(),
  captured: [] as Array<{ method: string; args: unknown[] }>,
}));

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      captured.push({ method: "from", args: [table] });
      return {
        select: (cols: string) => {
          captured.push({ method: "select", args: [cols] });
          return {
            eq: (col: string, val: unknown) => {
              captured.push({ method: "eq", args: [col, val] });
              return { in: mockIn };
            },
          };
        },
      };
    },
  },
}));

import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { hydratePriceAskState } from "../../src/lib/price/price-ask-state.js";

function ev(over: Partial<ScraperEvent> = {}): ScraperEvent {
  return {
    title: "t",
    start_time: "2026-08-11T01:00:00Z",
    category: [],
    is_free: false,
    source: "visitsg",
    source_id: "sid-1",
    ...over,
  } as ScraperEvent;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetStructureWarnings();
  captured.length = 0;
  mockIn.mockResolvedValue({ data: [], error: null });
});

describe("hydratePriceAskState", () => {
  it("copies the stored stamp and snippet onto the in-memory event", async () => {
    mockIn.mockResolvedValue({
      data: [
        {
          source_id: "sid-1",
          price_asked_at: "2026-08-11T07:28:17Z",
          raw_price_text: "all priced below S$15,000",
        },
      ],
      error: null,
    });

    const events = [ev()];
    await hydratePriceAskState("visitsg", events);

    expect(events[0].price_asked_at).toBe("2026-08-11T07:28:17Z");
    expect(events[0].raw_price_text).toBe("all priced below S$15,000");
  });

  it("queries by source and the batch's source_ids", async () => {
    await hydratePriceAskState("visitsg", [ev({ source_id: "a" }), ev({ source_id: "b" })]);

    expect(captured).toEqual(
      expect.arrayContaining([
        { method: "from", args: ["events"] },
        { method: "eq", args: ["source", "visitsg"] },
      ]),
    );
    expect(mockIn).toHaveBeenCalledWith("source_id", ["a", "b"]);
  });

  it("makes ONE request for the whole batch, not one per event", async () => {
    // A per-event read would add hundreds of round-trips to every scrape for
    // what is pure suppression state. Same shape as upsertEvents' existingMap.
    await hydratePriceAskState(
      "visitsg",
      Array.from({ length: 50 }, (_, i) => ev({ source_id: `s${i}` })),
    );

    expect(captured.filter((c) => c.method === "from")).toHaveLength(1);
  });

  it("leaves an event untouched when the DB has no row for it (first ever scrape)", async () => {
    mockIn.mockResolvedValue({ data: [], error: null });

    const events = [ev()];
    await hydratePriceAskState("visitsg", events);

    expect(events[0].price_asked_at).toBeUndefined();
  });

  it("does NOT clobber a snippet the scraper already set this run", async () => {
    // The scraper may have set raw_price_text itself; the stored value is older.
    mockIn.mockResolvedValue({
      data: [{ source_id: "sid-1", price_asked_at: "2026-08-11T07:28:17Z", raw_price_text: "old" }],
      error: null,
    });

    const events = [ev({ raw_price_text: "fresh from this run" })];
    await hydratePriceAskState("visitsg", events);

    expect(events[0].raw_price_text).toBe("fresh from this run");
    // The stamp still hydrates — it has no in-memory counterpart to protect.
    expect(events[0].price_asked_at).toBe("2026-08-11T07:28:17Z");
  });

  it("is a no-op for an empty batch — no query at all", async () => {
    await hydratePriceAskState("visitsg", []);
    expect(captured).toHaveLength(0);
  });

  // Suppression state is not worth failing a scrape, but the same prose is paid
  // for again while it cannot be read, so the digest has to say so (#702).
  it.each([
    {
      name: "a read error",
      fail: () => mockIn.mockResolvedValue({ data: null, error: { message: "" }, status: 502 }),
      sample: "HTTP 502",
    },
    {
      name: "a thrown error",
      fail: () => mockIn.mockRejectedValue(new Error("network down")),
      sample: "network down",
    },
  ])("goes on after $name, and the digest says so", async ({ fail, sample }) => {
    fail();
    const events = [ev(), ev({ source_id: "sid-2" })];

    await expect(hydratePriceAskState("visitsg", events)).resolves.toBeUndefined();

    expect(events[0].price_asked_at).toBeUndefined();
    expect(drainStructureWarnings()).toEqual([
      {
        source: "visitsg",
        selector: "price answer cache read",
        detail: "stored DeepSeek price answer not read — this run may pay for it again",
        sample,
        kind: "database",
        count: 1,
      },
    ]);
  });

  it("skips events with no source_id rather than querying for undefined", async () => {
    await hydratePriceAskState("visitsg", [ev({ source_id: undefined as never })]);
    expect(captured).toHaveLength(0);
  });

  it("omits the price_asked_at column when PRICE_ASKED_COLUMN is disabled", async () => {
    // The pre-migration escape hatch: selecting an unknown column fails the
    // whole request rather than degrading.
    const prev = process.env.PRICE_ASKED_COLUMN;
    process.env.PRICE_ASKED_COLUMN = "0";
    try {
      await hydratePriceAskState("visitsg", [ev()]);
      expect(captured).toHaveLength(0);
    } finally {
      if (prev === undefined) delete process.env.PRICE_ASKED_COLUMN;
      else process.env.PRICE_ASKED_COLUMN = prev;
    }
  });
});
