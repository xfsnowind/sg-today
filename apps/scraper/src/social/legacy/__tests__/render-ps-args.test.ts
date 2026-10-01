import { describe, it, expect } from "vitest";
import { parseRenderArgs } from "../render-ps-args.js";

describe("parseRenderArgs", () => {
  it("renders everything when --only is absent", () => {
    const r = parseRenderArgs(["output/social/x/rednote/family"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.dir).toBe("output/social/x/rednote/family");
    expect(r.only).toBeNull();
    expect(r.coverOnly).toBe(false);
  });
  it("selects the named slide indexes", () => {
    const r = parseRenderArgs(["dir", "--only", "3,7"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([...(r.only ?? [])].sort()).toEqual([3, 7]);
    expect(r.coverOnly).toBe(false);
  });
  it("selects the cover alone", () => {
    const r = parseRenderArgs(["dir", "--only", "cover"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.coverOnly).toBe(true);
  });
  it("accepts the cover alongside slide indexes", () => {
    const r = parseRenderArgs(["dir", "--only", "cover,2"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([...(r.only ?? [])]).toEqual([2]);
    expect(r.wantsCover).toBe(true);
  });
  // A malformed token became `Number("evnt-3") === NaN`, which made a Set of
  // size 1 that no slide index could match: every slide was skipped, the cover
  // was skipped, `failed` stayed 0, and the script printed "all written" and
  // exited 0. A Phase B agent re-rendering after a re-pick got a green result
  // and stale JPGs. A rendering run that renders nothing is a failure.
  it("refuses a --only token that is not a slide index or 'cover'", () => {
    const r = parseRenderArgs(["dir", "--only", "evnt-3"]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/--only: "evnt-3" is not a slide index or "cover"/);
  });
  it("refuses a partly-malformed --only list rather than silently dropping it", () => {
    const r = parseRenderArgs(["dir", "--only", "3,x"]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/"x" is not a slide index/);
  });
  it("refuses a non-positive or fractional slide index", () => {
    for (const bad of ["0", "-1", "1.5"]) {
      const r = parseRenderArgs(["dir", "--only", bad]);
      expect(r.ok, bad).toBe(false);
    }
  });
  // `args[onlyAt + 1].split(",")` threw a raw TypeError instead of the usage
  // message every other arg error prints.
  it("refuses --only with no value instead of crashing", () => {
    const r = parseRenderArgs(["dir", "--only"]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/--only needs a value/);
  });
  it("refuses a missing post directory", () => {
    const r = parseRenderArgs(["--only", "3"]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/usage:/);
  });
  it("strips the pnpm -- separator", () => {
    const r = parseRenderArgs(["--", "dir", "--only", "2"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.dir).toBe("dir");
  });
});
