import { describe, it, expect } from "vitest";
import { categorizeEvent } from "../src/lib/categorize.js";

describe("categorizeEvent", () => {
  it("categorizes concerts as music", () => {
    expect(categorizeEvent("Jazz Concert at Esplanade")).toContain("music");
  });

  it("categorizes food festivals as food", () => {
    expect(categorizeEvent("Hawker Food Festival")).toContain("food");
  });

  it("categorizes yoga as sports", () => {
    expect(categorizeEvent("Morning Yoga Session")).toContain("sports");
  });

  it("categorizes workshops", () => {
    expect(categorizeEvent("Pottery Workshop for Beginners")).toContain("workshops");
  });

  it("assigns multiple categories when applicable", () => {
    const cats = categorizeEvent("Kids Dance Workshop");
    expect(cats).toContain("family");
    expect(cats).toContain("workshops");
  });

  it("returns default category for unknown text", () => {
    const cats = categorizeEvent("General Community Meetup");
    expect(cats).toEqual(["arts"]);
  });

  it("uses description for categorization", () => {
    expect(categorizeEvent("Evening Event", "live jazz performance")).toContain("music");
  });
});
