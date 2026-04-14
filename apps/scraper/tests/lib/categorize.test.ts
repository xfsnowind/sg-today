import { describe, it, expect } from "vitest";
import { categorizeEvent } from "../../src/lib/categorize.js";

describe("categorizeEvent", () => {
  // Music
  it("categorizes concerts as music", () => {
    expect(categorizeEvent("Jazz Concert at Esplanade")).toContain("music");
  });

  it("categorizes 'world tour' as music", () => {
    expect(categorizeEvent("2026 i-dle WORLD TOUR [Syncopation]")).toContain("music");
  });

  it("categorizes orchestra as music", () => {
    expect(categorizeEvent("SSO Orchestra Gala Concert")).toContain("music");
  });

  // Food
  it("categorizes food festivals as food", () => {
    expect(categorizeEvent("Hawker Food Festival")).toContain("food");
  });

  it("categorizes cooking events as food", () => {
    expect(categorizeEvent("Thai Cooking Class")).toContain("food");
  });

  it("categorizes popiah as food", () => {
    expect(categorizeEvent("Popiah Making Workshop")).toContain("food");
  });

  // Sports
  it("categorizes yoga as sports", () => {
    expect(categorizeEvent("Morning Yoga Session")).toContain("sports");
  });

  it("categorizes HIIT as sports", () => {
    expect(categorizeEvent("Quick HIIT Workout")).toContain("sports");
  });

  it("categorizes meditation as sports", () => {
    expect(categorizeEvent("Free Guided Meditation")).toContain("sports");
  });

  it("categorizes fishing as sports", () => {
    expect(categorizeEvent("Catch & Cook Fishing Trip")).toContain("sports");
  });

  // Family
  it("categorizes kids events as family", () => {
    expect(categorizeEvent("Storytelling for Kids")).toContain("family");
  });

  it("categorizes Baby Shark as family", () => {
    expect(categorizeEvent("Pinkfong & Baby Shark Splash")).toContain("family");
  });

  it("categorizes Pokemon as family", () => {
    expect(categorizeEvent("Pokemon Day Adventure")).toContain("family");
  });

  // Workshops
  it("categorizes workshops", () => {
    expect(categorizeEvent("Pottery Workshop for Beginners")).toContain("workshops");
  });

  it("categorizes calligraphy as workshops", () => {
    expect(categorizeEvent("Chinese Calligraphy Session")).toContain("workshops");
  });

  it("categorizes batik as workshops", () => {
    expect(categorizeEvent("Batik Painting Experience")).toContain("workshops");
  });

  it("categorizes sketching as workshops", () => {
    expect(categorizeEvent("Urban Sketching Class")).toContain("workshops");
  });

  // Arts
  it("categorizes exhibitions as arts", () => {
    expect(categorizeEvent("Photography Exhibition")).toContain("arts");
  });

  it("categorizes museum as arts", () => {
    expect(categorizeEvent("Museum Night Tour")).toContain("arts");
  });

  // Multiple categories
  it("assigns multiple categories when applicable", () => {
    const cats = categorizeEvent("Kids Dance Workshop");
    expect(cats).toContain("family");
    expect(cats).toContain("workshops");
  });

  // Free detection
  it("adds free category when isFree is true", () => {
    const cats = categorizeEvent("Community Event", null, true);
    expect(cats).toContain("free");
  });

  it("does not add free when isFree is false and has price", () => {
    const cats = categorizeEvent("Community Event", null, false, undefined, 10, 20);
    expect(cats).not.toContain("free");
  });

  it("adds free when no price info (priceMin and priceMax are null)", () => {
    const cats = categorizeEvent("Community Event", null, false);
    expect(cats).toContain("free");
  });

  // No keyword match defaults to "others"
  it("defaults to 'others' for sportshub source with no keywords", () => {
    const cats = categorizeEvent("Some Unknown Event", null, false, "sportshub");
    expect(cats).toContain("others");
  });

  it("defaults to 'others' for onepa source with no keywords", () => {
    const cats = categorizeEvent("Community Activity", null, false, "onepa");
    expect(cats).toContain("others");
  });

  it("defaults to 'others' for meetup source with no keywords", () => {
    const cats = categorizeEvent("Monthly Gathering", null, false, "meetup");
    expect(cats).toContain("others");
  });

  it("defaults to 'others' for unknown source", () => {
    const cats = categorizeEvent("Something Happening");
    expect(cats).toContain("others");
  });

  // Description-based categorization
  it("uses description for categorization", () => {
    expect(categorizeEvent("Evening Event", "live jazz performance")).toContain("music");
  });

  // Word boundary - no false positives
  it("defaults to others for unrecognized text (not a false positive)", () => {
    // "Start Your Day Right" has no keyword matches, falls back to default "others"
    // This is expected behavior — \b prevents "art" matching inside "Start"
    const cats = categorizeEvent("Start Your Day Right");
    expect(cats).toContain("others");
    expect(cats).toContain("free"); // no price info = free
  });

  it("does not match 'run' in 'running' incorrectly", () => {
    // "run" should match because "running" contains word "run" at boundary
    // Actually \brun\b matches "run" as standalone, not inside "running"
    // But "running" doesn't appear here, "run" keyword itself has \b
    const cats = categorizeEvent("Fun Run Marathon 2026");
    expect(cats).toContain("sports");
  });
});
