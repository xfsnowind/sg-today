/**
 * A structural parser that stops matching must announce itself.
 *
 * `extractKallangDatesPanel` reads the Kallang detail page's "Event
 * Information" card by CSS structure (`group-label` + `icon-calendar`). That is
 * the most accurate signal available — it is the only place the real per-day
 * schedule and the 12pm-7pm times exist — but it is also the most brittle: the
 * site moved to AEM in June 2026 and broke every selector once already, and
 * that rebuild went unnoticed for 60 days because a 200 with no events looks
 * exactly like a quiet day.
 *
 * So the panel reader must be able to say "the page loaded, it has the card, but
 * the shape I expected is gone" — a signal that is neither a fetch failure nor a
 * zero-event day, and therefore had nowhere to go before this module.
 */
import { describe, expect, it, beforeEach } from "vitest";
import {
  recordStructureWarning,
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";

describe("structure-warnings", () => {
  beforeEach(() => resetStructureWarnings());

  it("records a warning with its source, selector and sample", () => {
    recordStructureWarning({
      source: "sportshub",
      selector: "tkg-detail-card .group-label",
      detail: "no Date panel found",
      url: "https://www.thekallang.com.sg/x.html",
    });
    const [w] = drainStructureWarnings();
    expect(w.source).toBe("sportshub");
    expect(w.selector).toBe("tkg-detail-card .group-label");
    expect(w.detail).toBe("no Date panel found");
    expect(w.count).toBe(1);
  });

  it("aggregates repeats into a count instead of one row per page", () => {
    // 31 detail pages losing the same selector is ONE regression, not 31.
    for (let i = 0; i < 31; i++) {
      recordStructureWarning({
        source: "sportshub",
        selector: "icon-calendar",
        detail: "panel present but no calendar row",
      });
    }
    const out = drainStructureWarnings();
    expect(out).toHaveLength(1);
    expect(out[0].count).toBe(31);
  });

  it("keeps distinct selectors apart", () => {
    recordStructureWarning({ source: "sportshub", selector: "a", detail: "x" });
    recordStructureWarning({ source: "sportshub", selector: "b", detail: "x" });
    expect(drainStructureWarnings()).toHaveLength(2);
  });

  it("drains exactly once, so the next scrape starts clean", () => {
    recordStructureWarning({ source: "sportshub", selector: "a", detail: "x" });
    expect(drainStructureWarnings()).toHaveLength(1);
    expect(drainStructureWarnings()).toHaveLength(0);
  });

  it("never throws — telemetry must not break a scrape", () => {
    expect(() =>
      recordStructureWarning(null as unknown as Parameters<typeof recordStructureWarning>[0]),
    ).not.toThrow();
  });

  it("keeps one sample of the surrounding markup for diagnosis", () => {
    // Without a sample the operator has to re-fetch the page to learn what the
    // new shape is; with it, the fix is usually visible from the email.
    recordStructureWarning({
      source: "sportshub",
      selector: "group-label",
      detail: "unexpected label",
      sample: '<p class="detail-label">Dates</p>',
    });
    expect(drainStructureWarnings()[0].sample).toContain("detail-label");
  });
});

/**
 * Guard: `truncation: "upstream"` keeps a warning OUT of the subject line, so
 * it is reserved for a ceiling we have DECIDED not to pass — today only luma,
 * whose paginated discover API is off-limits under Luma's ToS. It must never
 * become the way to quiet a real break, the mistake the `KNOWN_EMPTY_SOURCES`
 * guard exists to stop. A new caller needs that decision written down first;
 * then add it here.
 */
describe("callers of each kind of truncation", () => {
  const filesWith = async (pattern: RegExp) => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join, relative } = await import("node:path");
    const root = join(import.meta.dirname, "../../src");
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
        d.isDirectory()
          ? walk(join(dir, d.name))
          : d.name.endsWith(".ts")
            ? [join(dir, d.name)]
            : [],
      );
    return walk(root)
      .filter((f) => pattern.test(readFileSync(f, "utf8")))
      .map((f) => relative(root, f));
  };

  it("only luma marks a truncation as an upstream ceiling", async () => {
    expect(await filesWith(/truncation:\s*"upstream"/)).toEqual(["sources/luma.ts"]);
  });

  // The operator decided each of these, on a measured cost (#805 review). A cap that a run
  // reaches without such a decision is "budget".
  it("only the sources with a decision on record have a chosen limit, each with its reason", async () => {
    const { CHOSEN_LIMITS } = await import("../../src/lib/health/budget-cap.js");
    expect(CHOSEN_LIMITS).toEqual({
      onepa: "the rest closes for registration later and comes into reach by itself",
      eventbrite:
        "each event costs up to two more requests, and the API limits how many it answers an hour",
      luma:
        "the site refused the 98th of a run on 2026-12-25. The pages of the events that start " +
        "first are read. The others keep the times of the listing, and a new one that it calls free " +
        "is stored without a price",
      meetup:
        "two in three events on the rest are in Singapore (counted on 2026-12-24), but more of " +
        "meetup would change what the home page shows first, and the owner decided against that",
    });
    expect(await filesWith(/truncation:\s*"chosen"/)).toEqual(["lib/health/budget-cap.ts"]);
  });

  // A cap of ours goes through `withinBudget` or `reportBudgetCap`, which also say it on the
  // console. Two others stay: the 404 sweep, whose console line has the window of rows that it
  // checked and whose warning links no page, and sentosa's fallback page, which is no cap of ours.
  it("no source writes the budget truncation of a cap by hand", async () => {
    expect(await filesWith(/truncation:\s*"budget"/)).toEqual([
      "lib/health/budget-cap.ts",
      "lib/store/cleanup-eventbrite.ts",
      "sources/sentosa.ts",
    ]);
  });
});
