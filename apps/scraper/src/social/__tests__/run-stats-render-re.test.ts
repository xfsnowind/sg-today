import { describe, it, expect } from "vitest";
import { RENDER_RUN_RE } from "../run-stats-render-re.js";

// The metric this powers is "how many times a slide had to be rendered", and it
// only ever matched `scripts/_render*`, the per-post drivers the P×S library
// replaced. Every post rendered through `social:render-ps` counted as zero, so
// the number the script exists to report was always 0.
describe("RENDER_RUN_RE", () => {
  it("counts a render through the P×S CLI, however it is invoked", () => {
    for (const cmd of [
      "pnpm --filter @sg-today/scraper social:render-ps -- output/social/x/rednote/family",
      "pnpm tsx scripts/social-render-ps.ts output/social/x/rednote/family",
      "cd apps/scraper && pnpm social:render-ps -- dir --only 3",
    ]) {
      expect(RENDER_RUN_RE.test(cmd), cmd).toBe(true);
    }
  });

  it("still counts the legacy per-post render drivers", () => {
    expect(RENDER_RUN_RE.test("pnpm tsx scripts/_render-2026-09-06-rednote-next-week.mjs")).toBe(
      true,
    );
  });

  it("does not count unrelated commands", () => {
    for (const cmd of [
      "pnpm tsx scripts/social-image-lint.ts output/social/x",
      "pnpm vitest run src/social",
      "git status",
      "pnpm social:reel -- --date 2026-09-23 --platform instagram --theme tech",
    ]) {
      expect(RENDER_RUN_RE.test(cmd), cmd).toBe(false);
    }
  });
});
