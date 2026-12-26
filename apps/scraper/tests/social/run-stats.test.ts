import { describe, it, expect } from "vitest";
import {
  RENDER_RUN_RE,
  phaseOf,
  statsFromTranscript,
  sumStats,
} from "../../src/social/run-stats.js";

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

  // The direct-design pipeline renders through social:render-html. The
  // 2026-09-30/10-01 runs (24 + 39 renders by the designer agents) all counted
  // as zero until this matched it too.
  it("counts a render through the HTML renderer, however it is invoked", () => {
    for (const cmd of [
      "pnpm --filter @sg-today/scraper social:render-html -- output/social/x/rednote/family",
      "pnpm social:render-html -- output/social/x/instagram/family --only 08",
      "pnpm tsx scripts/social-render-html.ts output/social/x/rednote/family",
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

const says = (content: unknown, usage: Record<string, number> = {}) =>
  JSON.stringify({ message: { content, usage } });
const uses = (name: string, input: Record<string, string>) => ({ type: "tool_use", name, input });

describe("statsFromTranscript", () => {
  it("adds up the tokens and counts the tool calls of every message", () => {
    const stats = statsFromTranscript([
      says(
        [uses("Read", { file_path: "/x/raw/event-1.JPG" }), uses("Read", { file_path: "/x/a.md" })],
        {
          output_tokens: 100,
          cache_creation_input_tokens: 20,
          cache_read_input_tokens: 3000,
        },
      ),
      says([
        { type: "text", text: "rendering" },
        uses("Write", { file_path: "/x/01.html" }),
        uses("Bash", { command: "pnpm social:render-html -- output/social/x" }),
        uses("Bash", { command: "git status" }),
      ]),
      says(
        [uses("Edit", { file_path: "/x/01.html" }), uses("MultiEdit", { file_path: "/x/01.html" })],
        {
          output_tokens: 5,
        },
      ),
    ]);
    expect(stats).toEqual({
      outputTokens: 105,
      cacheWrite: 20,
      cacheRead: 3000,
      reads: 2,
      imageReads: 1,
      renderRuns: 1,
      edits: 2,
      writes: 1,
    });
  });

  it("goes past what is not a message: a cut line, plain text, a tool call without input", () => {
    const { outputTokens, reads, imageReads } = statsFromTranscript([
      "",
      '{"message": {"usage": {"output_tok',
      JSON.stringify({ type: "summary" }),
      says("plain text", { output_tokens: 1 }),
      says([null, "text", { type: "tool_use", name: "Read" }], { output_tokens: 2 }),
    ]);
    expect({ outputTokens, reads, imageReads }).toEqual({
      outputTokens: 3,
      reads: 1,
      imageReads: 0,
    });
  });
});

describe("phaseOf", () => {
  it.each([
    ["Design RN tech", "B render"],
    ["Design rednote/family", "B render"],
    ["Render RN tech", "B render"],
    ["Re-render RN tech", "B render"],
    ["Finish RN tech", "B render"],
    ["Fix RN tech", "Fix"],
    ["Audit RN tech", "D audit"],
    ["Re-audit RN tech", "D re-audit"],
    ["Fact-check the picks", "other"],
  ])("%s", (description, phase) => {
    expect(phaseOf(description)).toBe(phase);
  });
});

describe("sumStats", () => {
  it("adds agents up field by field, and nothing for none", () => {
    const one = statsFromTranscript([
      says([uses("Read", { file_path: "a.png" })], { output_tokens: 7 }),
    ]);
    expect(sumStats([one, one])).toEqual({ ...one, outputTokens: 14, reads: 2, imageReads: 2 });
    expect(sumStats([])).toEqual(statsFromTranscript([]));
  });
});
