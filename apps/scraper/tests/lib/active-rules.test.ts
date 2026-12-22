import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/supabase.js", () => ({ supabase: db.client }));

import { getActiveRuleCount } from "../../src/lib/active-rules.js";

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
