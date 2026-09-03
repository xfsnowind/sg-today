import { describe, it, expect, beforeEach, vi } from "vitest";

// sistic.ts pulls in the persistence layer at import time; these pure
// mapping functions need none of it. Same shape as tests/sources/sistic.test.ts.
vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));

import { parseOnSaleDate, mapDetailToTicketFields } from "../../src/sources/sistic.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";

beforeEach(() => {
  resetStructureWarnings();
});

describe("parseOnSaleDate", () => {
  // on_sale_date carries NO offset and is SGT wall-clock. Reading it as UTC
  // would shift every release 8 hours — worse than showing nothing, because
  // users would arrive at the wrong moment.
  it("reads a bare timestamp as SGT and returns UTC", () => {
    expect(parseOnSaleDate("2026-07-20T15:00:00")).toBe("2026-07-20T07:00:00.000Z");
  });

  it("preserves minute precision", () => {
    expect(parseOnSaleDate("2026-08-28T09:30:00")).toBe("2026-08-28T01:30:00.000Z");
  });

  it("returns null for missing or malformed input", () => {
    for (const bad of [null, undefined, "", "not-a-date", "2026-13-45T99:99:99"]) {
      expect(parseOnSaleDate(bad as string | null)).toBeNull();
    }
  });

  // 🚨 An offset-bearing string passes fromSGTWallClock as VALID but lands 8
  // hours off (verified 2026-09-03). Rejecting the shape is the only way to
  // catch upstream format drift instead of silently writing a wrong instant.
  it("rejects a string that carries its own offset", () => {
    expect(parseOnSaleDate("2026-07-20T15:00:00Z")).toBeNull();
    expect(parseOnSaleDate("2026-07-20T15:00:00+08:00")).toBeNull();
  });

  // A bare date would become SGT midnight, i.e. 16:00 UTC the PREVIOUS day.
  it("rejects a date with no time", () => {
    expect(parseOnSaleDate("2026-07-20")).toBeNull();
  });

  // Per CLAUDE.md a shape break must reach the digest, not just stdout —
  // silently returning null would make upstream format drift invisible.
  it("reports an unexpected shape as a structure warning", () => {
    parseOnSaleDate("2026-07-20T15:00:00+08:00");
    const warnings = drainStructureWarnings();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ source: "sistic", selector: "on_sale_date" });
    expect(warnings[0].sample).toContain("+08:00");
  });

  // An absent field is the normal case for a non-ticketed event, so it must
  // NOT raise an alert — otherwise the digest cries wolf every run.
  it("does not warn when the field is simply absent", () => {
    parseOnSaleDate(null);
    parseOnSaleDate(undefined);
    parseOnSaleDate("");
    expect(drainStructureWarnings()).toHaveLength(0);
  });
});

describe("mapDetailToTicketFields", () => {
  it("maps release time and a sold-out flag", () => {
    expect(
      mapDetailToTicketFields({ on_sale_date: "2026-07-20T15:00:00", soldout_status: 1 }),
    ).toEqual({
      on_sale_at: "2026-07-20T07:00:00.000Z",
      is_sold_out: true,
      is_sold_out_known: true,
    });
  });

  // soldout_status: 0 is a REAL observation — that is the whole point of the
  // `known` flag, and what separates this from every other scraper.
  it("marks a zero status as known-and-available", () => {
    expect(
      mapDetailToTicketFields({ on_sale_date: "2026-07-20T15:00:00", soldout_status: 0 }),
    ).toEqual({
      on_sale_at: "2026-07-20T07:00:00.000Z",
      is_sold_out: false,
      is_sold_out_known: true,
    });
  });

  it("leaves sold-out unknown when the field is absent", () => {
    expect(mapDetailToTicketFields({ on_sale_date: "2026-07-20T15:00:00" })).toEqual({
      on_sale_at: "2026-07-20T07:00:00.000Z",
      is_sold_out: false,
      is_sold_out_known: false,
    });
  });

  it("survives an empty payload", () => {
    expect(mapDetailToTicketFields({})).toEqual({
      on_sale_at: null,
      is_sold_out: false,
      is_sold_out_known: false,
    });
  });

  // 🚨 No observation must PRESERVE prior state, not assert false. A detail
  // fetch can fail (403 / timeout / MAX_DETAIL_FETCHES cutoff); writing false
  // there flips a sold-out concert back to "tickets available".
  it("preserves stored state when there is no detail this run", () => {
    expect(
      mapDetailToTicketFields(undefined, {
        on_sale_at: "2026-07-20T07:00:00.000Z",
        is_sold_out: true,
        is_sold_out_known: true,
      }),
    ).toEqual({
      on_sale_at: "2026-07-20T07:00:00.000Z",
      is_sold_out: true,
      is_sold_out_known: true,
    });
  });

  it("keeps a known sold-out flag when the new payload omits it", () => {
    expect(
      mapDetailToTicketFields(
        { on_sale_date: "2026-07-20T15:00:00" },
        { is_sold_out: true, is_sold_out_known: true },
      ),
    ).toEqual({
      on_sale_at: "2026-07-20T07:00:00.000Z",
      is_sold_out: true,
      is_sold_out_known: true,
    });
  });

  // A parse failure must not erase a release time captured on an earlier run.
  it("keeps a stored release time when this run's value fails to parse", () => {
    expect(
      mapDetailToTicketFields(
        { on_sale_date: "2026-07-20T15:00:00Z" },
        { on_sale_at: "2026-07-20T07:00:00.000Z", is_sold_out_known: true },
      ),
    ).toEqual({
      on_sale_at: "2026-07-20T07:00:00.000Z",
      is_sold_out: false,
      is_sold_out_known: true,
    });
  });

  // Always all three keys — a partial object poisons the batch column union
  // (postgrest-js computes `columns=` as the union of every key in the batch,
  // and a row missing one gets NULL, which `is_sold_out not null` rejects,
  // losing the ENTIRE batch).
  it("always returns all three keys", () => {
    for (const r of [mapDetailToTicketFields({}), mapDetailToTicketFields(undefined)]) {
      expect(Object.keys(r).sort()).toEqual(["is_sold_out", "is_sold_out_known", "on_sale_at"]);
    }
  });
});

describe("enrichWithDetailTimes detail sink (#60 wiring)", () => {
  // The sink is what carries `on_sale_date` out of the enrichment pass. Without
  // it the mapping functions above are correct but never reached: the insert
  // objects are built BEFORE any detail is fetched, so a spread at construction
  // time would always see undefined.
  it("records each fetched payload under its source_id", async () => {
    const { enrichWithDetailTimes } = await import("../../src/sources/sistic.js");
    const payload = {
      event_date: "Sun, 5 Apr 2026, 2pm",
      on_sale_date: "2026-07-20T15:00:00",
      soldout_status: 0,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => payload,
      }),
    );

    const inserts = [
      {
        title: "Concert",
        // Midnight UTC placeholder — this is what makes the event a candidate.
        start_time: "2026-04-05T00:00:00.000Z",
        category: ["music"],
        is_free: false,
        source: "sistic",
        source_id: "abc",
      },
    ];
    const sink = new Map();
    await enrichWithDetailTimes(inserts as never, new Map([["abc", 0]]), undefined, sink);

    expect(sink.get("abc")).toMatchObject({ on_sale_date: "2026-07-20T15:00:00" });
    vi.unstubAllGlobals();
  });

  // Omitting the sink must be byte-identical to the pre-#60 behaviour — the
  // ~78 existing assertions in tests/sources/sistic.test.ts call it that way.
  it("is a no-op extra argument when no sink is passed", async () => {
    const { enrichWithDetailTimes } = await import("../../src/sources/sistic.js");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) }),
    );
    const inserts = [
      {
        title: "Concert",
        start_time: "2026-04-05T00:00:00.000Z",
        category: ["music"],
        is_free: false,
        source: "sistic",
        source_id: "abc",
      },
    ];
    await expect(
      enrichWithDetailTimes(inserts as never, new Map([["abc", 0]])),
    ).resolves.toBeUndefined();
    vi.unstubAllGlobals();
  });
});

describe("batch key consistency (架构约束 4)", () => {
  // 🚨 postgrest-js computes `columns=` as the UNION of every key in the batch
  // and upsert.ts sends no `Prefer: missing=default`, so a row missing a key
  // the union contains is filled with NULL by json_to_recordset. `is_sold_out`
  // is `not null`, so ONE partial row rejects the request and loses the ENTIRE
  // batch. Every event in a sistic batch must therefore carry all three keys,
  // including the ones with no detail payload this run.
  it("assigns all three keys to every event, detail or not", () => {
    const withDetail = { on_sale_date: "2026-07-20T15:00:00", soldout_status: 1 };
    const rows = [
      mapDetailToTicketFields(withDetail),
      mapDetailToTicketFields(undefined),
      mapDetailToTicketFields({}),
    ];
    const keySets = rows.map((r) => Object.keys(r).sort().join(","));
    expect(new Set(keySets).size).toBe(1);
    expect(keySets[0]).toBe("is_sold_out,is_sold_out_known,on_sale_at");
  });
});

describe("enrichWithDetailTimes incremental gate (#60 Task 3)", () => {
  function makeInsert(id: string, startTime: string) {
    return {
      title: `Event ${id}`,
      start_time: startTime,
      category: ["music"],
      is_free: false,
      source: "sistic",
      source_id: id,
    };
  }

  // A real 19:30 SGT start needs no time enrichment, so before #60 it was
  // never fetched — which is exactly why 100% of concerts had no release time.
  it("fetches an event that needs no time enrichment but has no known release time", async () => {
    const { enrichWithDetailTimes } = await import("../../src/sources/sistic.js");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ on_sale_date: "2026-07-20T15:00:00", soldout_status: 0 }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const sink = new Map();
    await enrichWithDetailTimes(
      [makeInsert("known-time", "2026-04-05T11:30:00.000Z")] as never,
      new Map([["known-time", 0]]),
      undefined,
      sink,
      new Set(),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sink.get("known-time")).toMatchObject({ on_sale_date: "2026-07-20T15:00:00" });
    vi.unstubAllGlobals();
  });

  // 🔴 The whole point of the gate: SISTIC has ~343 events against
  // MAX_DETAIL_FETCHES = 350, so without this every run would burn the entire
  // budget re-reading release times that never change.
  it("skips an event whose release time is already stored", async () => {
    const { enrichWithDetailTimes } = await import("../../src/sources/sistic.js");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ on_sale_date: "2026-07-20T15:00:00" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await enrichWithDetailTimes(
      [makeInsert("already", "2026-04-05T11:30:00.000Z")] as never,
      new Map([["already", 0]]),
      undefined,
      new Map(),
      new Set(["already"]),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  // Time enrichment is the ORIGINAL reason to fetch and must survive the gate:
  // a stored release time says nothing about whether the start time is a
  // midnight placeholder.
  it("still fetches for time enrichment even when the release time is known", async () => {
    const { enrichWithDetailTimes } = await import("../../src/sources/sistic.js");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ event_date: "Sun, 5 Apr 2026, 2pm" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await enrichWithDetailTimes(
      [makeInsert("needs-time", "2026-04-05T00:00:00.000Z")] as never,
      new Map([["needs-time", 0]]),
      undefined,
      new Map(),
      new Set(["needs-time"]),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  // Omitting the set must preserve the pre-#60 behaviour exactly — the 78
  // assertions in tests/sources/sistic.test.ts call it without one.
  it("falls back to time-enrichment-only when no known-id set is passed", async () => {
    const { enrichWithDetailTimes } = await import("../../src/sources/sistic.js");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ event_date: "Sun, 5 Apr 2026, 2pm" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await enrichWithDetailTimes(
      [makeInsert("known-time", "2026-04-05T11:30:00.000Z")] as never,
      new Map([["known-time", 0]]),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  // 🚨 CLAUDE.md: a truncation must never be silent. Hitting the cap reads as
  // a perfectly normal count in the log — 350 looks like an answer, not a
  // ceiling — so the operator has to be told how many were dropped.
  it("reports how many events it dropped when the budget is exhausted", async () => {
    const { enrichWithDetailTimes } = await import("../../src/sources/sistic.js");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) }),
    );
    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => {
      errors.push(a.join(" "));
    });

    // Sized off the constant rather than a literal, so raising the budget does
    // not silently stop exercising the alert (it did exactly that when the cap
    // moved from 350 to 1250).
    const { MAX_DETAIL_FETCHES } = await import("../../src/sources/sistic.js");
    const inserts = Array.from({ length: MAX_DETAIL_FETCHES + 10 }, (_, i) =>
      makeInsert(`e${i}`, "2026-04-05T00:00:00.000Z"),
    );
    const aliasMap = new Map(inserts.map((e, i) => [e.source_id, i]));

    await enrichWithDetailTimes(inserts as never, aliasMap);

    expect(errors.join("\n")).toMatch(/budget exhausted/i);
    expect(errors.join("\n")).toContain("10");
    spy.mockRestore();
    vi.unstubAllGlobals();
  });
});
