import { describe, expect, it } from "vitest";
import { buildPriceReport, type PriceResult } from "../../src/lib/audit/price-report.js";
import type { PriceSource, PriceVerdict } from "../../src/lib/audit/price-verify.js";

const results = (source: PriceSource, verdicts: PriceVerdict[]): PriceResult[] =>
  verdicts.map((verdict) => ({
    event: {
      id: "1",
      source,
      source_id: null,
      title: "Show",
      source_url: "https://x.test/1",
      ticket_url: null,
      price_min: null,
      price_max: null,
      currency: null,
      is_free: null,
      description: null,
    },
    observed: null,
    verdict,
    fetchedUrl: "https://x.test/1",
  }));
const times = (n: number, verdict: PriceVerdict) => Array<PriceVerdict>(n).fill(verdict);

/** The takeaways, which the markdown and the terminal summary both end with. */
function takeaways(source: PriceSource, verdicts: PriceVerdict[]): string[] {
  const { md, text } = buildPriceReport(
    new Map([[source, results(source, verdicts)]]),
    "2027-01-03",
  );
  const printed = text.split("Takeaways:\n")[1]?.split("\n") ?? [];
  const written = md.split("## Top-line takeaways\n\n")[1].trimEnd().split("\n");
  const lines = printed.filter(Boolean).map((l) => l.replace("  - ", ""));
  expect(written.map((l) => l.slice(2))).toEqual(
    lines.length ? lines : ["No major issues detected."],
  );
  return lines;
}

describe("buildPriceReport", () => {
  it("leaves UNKNOWN out of the accuracy", () => {
    const { md } = buildPriceReport(
      new Map([
        ["nlb", results("nlb", [...times(2, "MATCH"), "DB_WRONG", ...times(7, "UNKNOWN")])],
      ]),
      "2027-01-03",
    );
    expect(md).toContain("| nlb | 10 | 2 | 0 | 1 | 0 | 7 | 66.7% |");
  });

  it.each<[string, PriceVerdict[], string[]]>([
    [
      "healthy from 90%",
      [...times(9, "MATCH"), "DB_WRONG"],
      ["Healthy sources (>=90% accuracy): gbtb"],
    ],
    ["nothing below that", [...times(8, "MATCH"), "DB_WRONG"], []],
    [
      "no parser from 5 missing",
      times(5, "DB_MISSING"),
      ["Needs price parser (DB_MISSING >=5): gbtb (5/5)"],
    ],
    ["nothing at 4 missing", times(4, "DB_MISSING"), []],
    ["drift from 3 wrong", times(3, "DB_WRONG"), ["Parser drift (DB_WRONG >=3): gbtb (3/3)"]],
    ["a free flag off twice", times(2, "IS_FREE_MISMATCH"), ["is_free flag drift: gbtb (2/2)"]],
    ["no page read", times(2, "UNKNOWN"), ["All UNKNOWN (fetch issues): gbtb"]],
    ["nothing sampled", [], []],
  ])("concludes: %s", (_, verdicts, expected) => {
    expect(takeaways("gbtb", verdicts)).toEqual(expected);
  });
});
