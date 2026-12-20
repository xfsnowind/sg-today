import assert from "node:assert/strict";
import { test } from "node:test";
import { measure } from "./test-inventory.mjs";

const SAMPLE = `
import { describe, it, expect, vi } from "vitest";
vi.mock("../src/lib/supabase.js");
describe("parser", () => {
  it("parses a single date", () => {
    expect(parse("1 Jan")).toBe("2026-01-01");
    expect(spy).toHaveBeenCalledWith("1 Jan");
  });
  it.each([["a"], ["b"]])("handles %s", (x) => {
    expect(x).toMatchSnapshot();
  });
  it.skip("is parked", () => {});
  test.describe("playwright group", () => {
    test.beforeEach(async () => {});
    test("opens the page", async () => {
      test.skip(!process.env.SUPABASE_URL, "no data");
    });
  });
});
`;

test("counts test calls, not describe or hook calls", () => {
  assert.equal(measure(SAMPLE).tests, 4);
});

test("counts expects, module mocks, spy assertions, snapshots and skips", () => {
  const m = measure(SAMPLE);
  assert.deepEqual(
    {
      expects: m.expects,
      moduleMocks: m.moduleMocks,
      spyAssertions: m.spyAssertions,
      snapshots: m.snapshots,
      skipped: m.skipped,
    },
    { expects: 3, moduleMocks: 1, spyAssertions: 1, snapshots: 1, skipped: 2 },
  );
});

test("collects literal test titles", () => {
  assert.deepEqual(measure(SAMPLE).titles, ["parses a single date", "is parked", "opens the page"]);
});
