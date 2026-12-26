/**
 * DeepSeek supplies the reusable anchor alongside the classification.
 *
 * Why (measured on 1,506 production rows, 2026-08-11): `extractCategoryKeyword`
 * is pure string surgery — strip `@ Venue` and a trailing `(May 2026)`, keep the
 * rest of the title. It has no way to judge WHICH words carry the category
 * signal, so 671 rows (44.6%) are 6+ words, i.e. effectively a whole title, and
 * 945 anchors (73.2%) match exactly one event. A rule that only ever matches the
 * event it was learned from saves nothing on the next scrape.
 *
 * DeepSeek has already read the title and description and already committed to a
 * classification in the same call. Asking it to also name the shortest phrase
 * that justifies that classification is cheap — a few tokens per event, unlike
 * the date-rule case where TASK 3 was a code-generation task that pushed calls
 * past their deadline.
 *
 * The dangerous failure mode is a HALLUCINATED anchor: a phrase that is not in
 * the title produces a rule that can never match anything, exactly like the
 * inline date rules that were trained on the prompt instead of the trigger text
 * and matched 0 of 6. So the anchor is verified as a substring of the title
 * before it is trusted, and `extractCategoryKeyword` remains the fallback.
 */
import { describe, it, expect, vi } from "vitest";

// Pure-function tests; supabase init throws on missing env.
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/category/category-keyword-cache.js", () => ({
  clearCategoryKeywordCache: vi.fn(),
}));

import { buildCategoryPrompt } from "../../src/lib/category/category-batch.js";
import {
  buildKeywordRules,
  chooseAnchor,
  extractCategoryKeyword,
} from "../../src/lib/category/category-anchor.js";

describe("buildCategoryPrompt asks for an anchor", () => {
  const events = [
    {
      id: "e1",
      title: "20260811 Morning Exercise at Rainbow Ville",
      description: null,
      source: "onepa",
    },
  ];

  it("documents the anchor field in the response shape", () => {
    const prompt = buildCategoryPrompt(events, true);
    expect(prompt).toMatch(/anchor/);
  });

  it("tells the model the anchor must come from the title verbatim", () => {
    // Without this the model paraphrases, and a paraphrase cannot match the
    // title it was learned from.
    expect(buildCategoryPrompt(events, true)).toMatch(/verbatim|exact|copied|substring/i);
  });

  it("tells the model to return null for a one-off with no reusable phrase", () => {
    // A forced anchor on a unique title is worse than none: it becomes a
    // permanent row that matches one event ever.
    expect(buildCategoryPrompt(events, true)).toMatch(/null/);
  });

  it("still asks the model to exclude dates and venues from the anchor", () => {
    // Read only the anchor task, the text after the plain prompt's last line:
    // the classification rules already say "venue types".
    const off = buildCategoryPrompt(events, false);
    const on = buildCategoryPrompt(events, true);
    const lastLine = off.slice(off.lastIndexOf("\n") + 1);
    const anchorTask = on.slice(on.indexOf(lastLine) + lastLine.length);
    expect(anchorTask).toMatch(/anchor/i);
    expect(anchorTask).toMatch(/date/i);
    expect(anchorTask).toMatch(/venue/i);
  });

  // The anchor task costs ~+40% total tokens, ~95% of it reasoning, so it must be
  // OPT-IN: a short-lane batch has to be able to omit it completely. Softening
  // the wording would not help — merely mentioning anchors triggers the cost.
  it("omits the anchor task ENTIRELY by default", () => {
    const prompt = buildCategoryPrompt(events);
    expect(prompt).not.toMatch(/anchor/i);
  });

  it("omits the anchor field from the response schema by default", () => {
    // A schema that still advertises the field would invite the model to fill it
    // in, re-incurring the reasoning it was meant to skip.
    expect(buildCategoryPrompt(events, false)).not.toMatch(/"anchor"/);
  });

  it("keeps the classification task identical either way", () => {
    // Only the anchor task may differ — the categories must not shift because of
    // which lane an event happened to land in.
    const off = buildCategoryPrompt(events, false);
    const on = buildCategoryPrompt(events, true);
    const rules = off.slice(off.indexOf("Rules:"));
    expect(rules.startsWith("Rules:")).toBe(true);
    expect(on).toContain(rules);
    expect(on).toContain(events[0].title);
    expect(on.startsWith(off.slice(0, 200))).toBe(true);
  });
});

describe("chooseAnchor", () => {
  const title = "20260811 Morning Exercise at Rainbow Ville";

  it("prefers a model anchor that appears in the title", () => {
    expect(chooseAnchor(title, "Morning Exercise")).toBe("morning exercise");
  });

  it("matches case-insensitively — the model may re-case the phrase", () => {
    expect(chooseAnchor(title, "morning EXERCISE")).toBe("morning exercise");
  });

  it("tolerates whitespace differences, mirroring extractCategoryKeyword", () => {
    // 13 production events had a double space in the title, producing an anchor
    // that could not match its OWN title.
    expect(chooseAnchor("Kids  Craft Workshop", "Kids Craft")).toBe("kids craft");
  });

  it("REJECTS a hallucinated anchor absent from the title and falls back", () => {
    // The whole point of the guard. "fitness class" is a plausible paraphrase
    // that would produce a rule matching nothing.
    expect(chooseAnchor(title, "fitness class")).toBe(extractCategoryKeyword(title));
  });

  it("falls back when the model returns null — a one-off", () => {
    expect(chooseAnchor(title, null)).toBe(extractCategoryKeyword(title));
  });

  it("falls back when the model omits the field entirely", () => {
    expect(chooseAnchor(title, undefined)).toBe(extractCategoryKeyword(title));
  });

  it("falls back on an empty or whitespace-only anchor", () => {
    expect(chooseAnchor(title, "   ")).toBe(extractCategoryKeyword(title));
  });

  it("does not let the model widen the anchor to the whole title plus extras", () => {
    // A superset is not a substring, so it is rejected like any hallucination.
    expect(chooseAnchor(title, `${title} special edition`)).toBe(extractCategoryKeyword(title));
  });

  it("returns a SHORTER anchor than the mechanical fallback for a stamped title", () => {
    // The measured win: onepa stamps the date into the title, so the mechanical
    // anchor is the whole line and matches one event ever.
    const chosen = chooseAnchor(title, "Morning Exercise");
    expect(chosen.split(/\s+/).length).toBeLessThan(
      extractCategoryKeyword(title).split(/\s+/).length,
    );
  });
});

describe("buildKeywordRules with a model anchor", () => {
  const ev = { title: "20260811 Morning Exercise at Rainbow Ville", source: "onepa" };

  it("uses the verified model anchor as the keyword", () => {
    const rules = buildKeywordRules(ev, ["sports"], "Morning Exercise");
    expect(rules).toHaveLength(1);
    expect(rules[0].keyword).toBe("morning exercise");
  });

  it("still applies isUsableCategoryKeyword to the model anchor", () => {
    // The write-side guard must not be bypassed just because a model chose the
    // anchor: `"2026"` -> sports matched 3,247 events by title alone. A model is
    // fully capable of picking the date stamp as the "signal".
    expect(buildKeywordRules(ev, ["sports"], "20260811")).toEqual([]);
  });

  it("falls back to the mechanical anchor when the model anchor is rejected", () => {
    const rules = buildKeywordRules(ev, ["sports"], "fitness class");
    expect(rules[0].keyword).toBe(extractCategoryKeyword(ev.title));
  });

  it("keeps the existing no-anchor behaviour unchanged", () => {
    // Callers that pass no anchor (and every existing test) must be unaffected.
    const rules = buildKeywordRules(ev, ["sports"]);
    expect(rules[0].keyword).toBe(extractCategoryKeyword(ev.title));
  });

  it("emits one row per category, all sharing the chosen anchor", () => {
    const rules = buildKeywordRules(ev, ["sports", "family"], "Morning Exercise");
    expect(rules.map((r) => r.category)).toEqual(["sports", "family"]);
    expect(new Set(rules.map((r) => r.keyword))).toEqual(new Set(["morning exercise"]));
  });
});
