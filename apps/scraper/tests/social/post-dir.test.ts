import { describe, it, expect } from "vitest";
import { parsePostDir } from "../../src/social/post-dir.js";

describe("parsePostDir", () => {
  it("reads publish date, platform and theme from the output layout", () => {
    expect(
      parsePostDir("/repo/apps/scraper/output/social/2026-10-02/rednote/weekend-essentials"),
    ).toEqual({
      date: "2026-10-02",
      platform: "rednote",
      theme: "weekend-essentials",
    });
  });

  it("tolerates a trailing slash", () => {
    expect(parsePostDir("output/social/2026-09-29/instagram/tech/").platform).toBe("instagram");
  });

  // The directory IS the publish date the future-events guard checks against;
  // a suffixed experiment folder must not silently pass as a real date.
  it("refuses a directory whose date segment is not a plain YYYY-MM-DD", () => {
    expect(() =>
      parsePostDir("output/social/2026-10-02-direct/rednote/weekend-essentials"),
    ).toThrow(/YYYY-MM-DD/);
  });

  it("refuses a platform it does not render", () => {
    expect(() => parsePostDir("output/social/2026-10-02/facebook/weekend-essentials")).toThrow(
      /rednote or instagram/,
    );
  });
});
