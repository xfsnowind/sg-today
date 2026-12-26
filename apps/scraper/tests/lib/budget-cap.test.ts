import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withinBudget } from "../../src/lib/health/budget-cap.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";

const report = (listed: number) => ({
  source: "museum",
  selector: "event pages (MAX_PAGES)",
  detail: `${listed} pages to read but the fetch budget is 3`,
  url: "https://museum.sg/events",
});

describe("withinBudget", () => {
  const console_error = vi.spyOn(console, "error");
  beforeEach(() => {
    resetStructureWarnings();
    console_error.mockReset().mockImplementation(() => {});
  });
  afterEach(() => void console_error.mockReset());

  it.each([[["a", "b"]], [["a", "b", "c"]]])("reads all of %j, and reports nothing", (pages) => {
    expect(withinBudget(pages, 3, report)).toEqual(pages);
    expect(drainStructureWarnings()).toEqual([]);
    expect(console_error).not.toHaveBeenCalled();
  });

  it("reads the first ones of a list over the cap, and reports the rest once", () => {
    expect(withinBudget(["a", "b", "c", "d"], 3, report)).toEqual(["a", "b", "c"]);
    expect(drainStructureWarnings()).toEqual([{ ...report(4), truncation: "budget", count: 1 }]);
    expect(console_error.mock.calls).toEqual([
      ["[museum] 4 pages to read but the fetch budget is 3"],
    ]);
  });
});
