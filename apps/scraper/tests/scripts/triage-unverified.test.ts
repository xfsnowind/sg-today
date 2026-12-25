/**
 * `triage-unverified.ts` on a merged file in a temporary folder: which verdicts
 * it collects, and the day in its heading.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "audit-triage-"));
const MERGED = join(dir, "audit-merged.json");
vi.mock("../../scripts/audit-paths.js", () => ({ PATHS: { merged: MERGED } }));

const event = (title: string, over: Record<string, unknown>) => ({
  event_id: title,
  title,
  source: "gbtb",
  source_url: `https://gbtb.test/${title}`,
  datetime_issue: "correct",
  datetime_detail: null,
  occurrence_issue: "not_recurring",
  price_issue: "price_correct",
  price_detail: null,
  stored_is_free: false,
  stored_price_min: null,
  stored_price_max: null,
  ...over,
});

const EVENTS = [
  event("right", {}),
  event("wrong", {
    datetime_issue: "wrong_date",
    occurrence_issue: "occurrence_empty",
    price_issue: "price_wrong",
  }),
  event("first-pass", {
    datetime_issue: "unverifiable",
    occurrence_issue: "occurrence_unverifiable",
    price_issue: "price_unverifiable",
  }),
  event("no-page", { datetime_issue: "fetch_failed" }),
  // What the retry of Phase 4 leaves of a row that it could not verify either.
  event("after-retry", {
    datetime_issue: "permanently_unverifiable",
    occurrence_issue: "permanently_unverifiable",
    price_issue: "permanently_unverifiable",
  }),
];

let triage: string;

beforeAll(async () => {
  // 6am on Boxing Day in Singapore.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T22:00:00Z") });
  writeFileSync(MERGED, JSON.stringify({ results: EVENTS }));
  vi.spyOn(console, "log").mockImplementation(() => {});
  await import("../../scripts/triage-unverified.js");
  triage = readFileSync(join(dir, "audit-triage.md"), "utf8");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("triage-unverified", () => {
  it("carries the day in Singapore on which it ran", () => {
    expect(triage.split("\n")[0]).toBe("# Audit unverified triage — 2026-12-26");
  });

  it("collects what no pass could verify, in each of the three checks, and nothing else", () => {
    expect(triage).toContain("**Total unverified items:** 7 (across 5 events × 3 dimensions)");
    const count = (check: string) =>
      triage.match(`\\| gbtb \\| ${check} \\| [a-z-]+ \\| (\\d+) \\|`)?.[1];
    expect([count("datetime"), count("price"), count("occurrence")]).toEqual(["3", "2", "2"]);
    expect(triage).not.toContain("gbtb.test/wrong");
    expect(triage).not.toContain("gbtb.test/right");
  });
});
