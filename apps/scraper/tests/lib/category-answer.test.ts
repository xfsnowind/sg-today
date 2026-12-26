import { describe, expect, it } from "vitest";
import { parseCategoryAnswer } from "../../src/lib/category/category-answer.js";

const entry = { id: "a", category: ["music"], anchor: "Piano recital" };

describe("parseCategoryAnswer", () => {
  it.each([
    ["an object with the list", { results: [entry] }],
    ["the bare list", [entry]],
  ])("reads %s", (_, raw) => {
    expect(parseCategoryAnswer(raw)).toEqual({ results: [entry], returned: 1 });
  });

  it.each([
    ["no answer", null],
    ["a number", 7],
    ["a text for the list", { results: "none" }],
    ["another key", { answer: [entry] }],
  ])("is null for %s", (_, raw) => {
    expect(parseCategoryAnswer(raw)).toBeNull();
  });

  it("reads an empty list as an answer without corrections", () => {
    expect(parseCategoryAnswer({ results: [] })).toEqual({ results: [], returned: 0 });
  });

  it.each([
    ["null", null],
    ["a text", "music"],
    ["no id", { category: ["music"] }],
    ["an empty id", { id: "", category: ["music"] }],
    ["a text for the categories", { id: "b", category: "music" }],
    ["no category", { id: "b", category: [] }],
    ["a category we do not have", { id: "b", category: ["music", "nightlife"] }],
    ["the filter `free`, which is not a category", { id: "b", category: ["free"] }],
  ])("leaves out an entry that is %s, and counts it", (_, malformed) => {
    expect(parseCategoryAnswer([malformed, entry])).toEqual({ results: [entry], returned: 2 });
  });

  it.each([
    ["left out", {}],
    ["not a text", { anchor: ["Piano"] }],
  ])("has no anchor when the answer's is %s", (_, anchor) => {
    const raw = [{ id: "a", category: ["music"], ...anchor }];

    expect(parseCategoryAnswer(raw)?.results).toEqual([
      { id: "a", category: ["music"], anchor: null },
    ]);
  });
});
