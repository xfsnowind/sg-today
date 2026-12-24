import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `unstableTies`: rows that tie on every ordered column come back in an order
// that flips per request, as Postgres keeps no order for them across OFFSET
// pages, so a paged read that orders on nothing unique re-reads and skips rows.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({ unstableTies: true });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { getActiveRuleCount } from "../../src/lib/rules/active-rules.js";

const rule = (source: string, is_active = true) => ({ source, is_active });

beforeEach(() => db.reset());

describe("getActiveRuleCount", () => {
  it("counts the active date_format_rules rows and the distinct sources they cover", async () => {
    db.reset({
      date_format_rules: [
        rule("sistic"),
        rule("sistic"),
        rule("nlb"),
        rule("gbtb"),
        rule("mandai", false),
      ],
    });

    expect(await getActiveRuleCount()).toEqual({ total: 4, sources: 3 });
  });

  it("returns 0 / 0 when no rule is active", async () => {
    db.reset({ date_format_rules: [rule("nlb", false)] });

    expect(await getActiveRuleCount()).toEqual({ total: 0, sources: 0 });
  });
});

// #343: PostgREST clamps every response at db-max-rows (1000, the fake does
// too), and one unpaged select stopped the digest's "Active rules in DB: N
// across M sources" at 1000 rules, dropping a source whose rules all sat past
// row 1000.
describe("past PostgREST's 1000-row clamp (#343)", () => {
  const rules = (source: string, from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `r${from + i}`, source, is_active: true }));
  afterEach(() => vi.restoreAllMocks());

  it("counts every active rule and every source", async () => {
    db.reset({
      date_format_rules: [...rules("esplanade", 1, 1100), ...rules("sistic", 1101, 100)],
    });

    expect(await getActiveRuleCount()).toEqual({ total: 1200, sources: 2 });
  });

  // A server whose db-max-rows is below the page size answers each page short,
  // so the next page has to start after the rows received, not a page later.
  it("counts every rule when the server clamps below the page size", async () => {
    db.reset({
      date_format_rules: [...rules("esplanade", 1, 1100), ...rules("sistic", 1101, 100)],
    });
    db.maxRows = 500;

    expect(await getActiveRuleCount()).toEqual({ total: 1200, sources: 2 });
  });

  it("returns the read error when a later page fails, not the first page's count", async () => {
    db.reset({
      date_format_rules: [...rules("esplanade", 1, 1100), ...rules("sistic", 1101, 100)],
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.fault = (req) => (req.n === 2 ? { error: { message: "statement timeout" } } : undefined);

    expect(await getActiveRuleCount()).toEqual({ readError: "statement timeout" });
  });

  it("still reads a table that fits one page in one request", async () => {
    db.reset({ date_format_rules: rules("sistic", 1, 1000) });

    expect(await getActiveRuleCount()).toEqual({ total: 1000, sources: 1 });
    expect(db.requests).toHaveLength(1);
  });
});

// #275: supabase-js answers a failed query with `{ data: null, error }`, and
// `data ?? []` turned it into "0 rules across 0 sources", which the digest
// printed as a measurement of a baseline that should never fall.
describe("a failed date_format_rules read (#275)", () => {
  beforeEach(() => {
    db.reset({ date_format_rules: [rule("sistic")] });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("returns the read error, not 0 rules across 0 sources", async () => {
    db.fault = () => ({ error: { message: "JWT expired" } });

    expect(await getActiveRuleCount()).toEqual({ readError: "JWT expired" });
  });

  // postgrest-js answers a non-OK response with an empty body (a gateway 504)
  // with `message: ""`, as #238 found for scraper_runs.
  it("names the HTTP status when the error has no message", async () => {
    db.fault = () => ({ error: { message: "" }, status: 504 });

    expect(await getActiveRuleCount()).toEqual({ readError: "HTTP 504" });
  });

  it("returns the error of a fetch that threw", async () => {
    db.fault = () => ({ fetchFailed: new TypeError("fetch failed") });

    expect(await getActiveRuleCount()).toEqual({ readError: "TypeError: fetch failed" });
  });
});
