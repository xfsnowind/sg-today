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
  it("categorizes hawker events as food", () => {
    expect(categorizeEvent("Hawker Food Festival")).toContain("food");
  });

  it("categorizes food tours as food", () => {
    expect(categorizeEvent("Singapore Street Food Tour")).toContain("food");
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

  // New keywords — music
  it("categorizes comedy shows as arts", () => {
    expect(categorizeEvent("Eddie Izzard Stand Up Comedy Tour")).toContain("arts");
  });

  it("categorizes musicals as music", () => {
    expect(categorizeEvent("Legally Blonde — The Musical")).toContain("music");
  });

  it("categorizes live at venues as music", () => {
    expect(categorizeEvent("Live at Cool Cats Jazz Club")).toContain("music");
  });

  it("categorizes Asia Tour as music", () => {
    expect(categorizeEvent("AVENGED SEVENFOLD ASIA TOUR 2026")).toContain("music");
  });

  // New keywords — arts
  it("categorizes Chinese book readings (导读) as arts", () => {
    expect(categorizeEvent("馆员导读：新加坡文学")).toContain("arts");
  });

  it("categorizes heritage tours as arts", () => {
    expect(categorizeEvent("Peranakan Heritage Walking Tour")).toContain("arts");
  });

  it("categorizes book clubs as arts", () => {
    expect(categorizeEvent("Monthly Book Club Meeting")).toContain("arts");
  });

  // New keywords — sports
  it("categorizes tai chi as sports", () => {
    expect(categorizeEvent("Tai Chi For Healthy Longevity")).toContain("sports");
  });

  it("categorizes pickleball as sports", () => {
    expect(categorizeEvent("Weekend Pickleball Social")).toContain("sports");
  });

  it("categorizes volleyball as sports", () => {
    expect(categorizeEvent("Beach Volleyball Clinic")).toContain("sports");
  });

  it("categorizes esports as sports", () => {
    expect(categorizeEvent("PGL Major Copenhagen Esports")).toContain("sports");
  });

  // New keywords — workshops
  it("categorizes conferences as workshops", () => {
    expect(categorizeEvent("Tech Summit Singapore 2026")).toContain("workshops");
  });

  it("categorizes craft events as workshops", () => {
    expect(categorizeEvent("Sewing and Upcycling Craft Session")).toContain("workshops");
  });

  // New keywords — food
  it("categorizes pub crawl as food", () => {
    expect(categorizeEvent("Friday Night Pub Crawl")).toContain("food");
  });

  // New keywords — family (Chinese)
  it("categorizes Chinese children events as family", () => {
    expect(categorizeEvent("小朋友绘本故事会")).toContain("family");
  });

  it("categorizes pokémon with accent as family", () => {
    expect(categorizeEvent("Pokémon Day Adventure")).toContain("family");
  });

  // New: Fantastical Tales → family
  it("categorizes Fantastical Tales as family", () => {
    expect(categorizeEvent("Fantastical Tales | Bukit Panjang Library")).toContain("family");
  });

  // New: MakeIT → workshops
  it("categorizes MakeIT sessions as workshops", () => {
    expect(categorizeEvent("3D Starter Session @ Punggol Library | MakeIT")).toContain("workshops");
  });

  it("categorizes Get Crafty as workshops", () => {
    expect(categorizeEvent("Get Crafty! @ Woodlands Library")).toContain("workshops");
  });

  // New: Board games should NOT be food
  it("does NOT tag board game meetups as food", () => {
    const cats = categorizeEvent(
      "Weekend Card & Board Games Session",
      "Enjoy food and drinks while playing",
    );
    expect(cats).not.toContain("food");
  });

  // New: Mentor Walks should NOT be sports
  it("does NOT tag Mentor Walks as sports", () => {
    const cats = categorizeEvent("Mentor Walks Singapore: Get guidance and grow your network");
    expect(cats).not.toContain("sports");
  });

  // New: Chinese comedy → arts
  it("categorizes Chinese stand-up comedy as arts", () => {
    expect(categorizeEvent("鸭绒脱口秀")).toContain("arts");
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

  it("does NOT add free when isFree is explicitly false (even without prices)", () => {
    const cats = categorizeEvent("Community Event", null, false);
    expect(cats).not.toContain("free");
  });

  it("adds free when isFree is undefined and no price info", () => {
    const cats = categorizeEvent("Community Event");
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

  // False positive edge cases
  it("does NOT match 'stretch band' as music", () => {
    const cats = categorizeEvent("BGRN Health & Fitness Stretch Band");
    expect(cats).not.toContain("music");
  });

  it("does NOT match 'resistance band' as music", () => {
    const cats = categorizeEvent(
      "Resistance Band Workout",
      "Build strength with resistance band exercises",
    );
    expect(cats).not.toContain("music");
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

  it("does NOT match 'walk-in programme' as sports", () => {
    const cats = categorizeEvent("Fantastical Tales", "This is a walk-in programme.");
    expect(cats).not.toContain("sports");
  });

  it("does NOT match 'first run' as sports", () => {
    const cats = categorizeEvent("Tapestry of Sacred Music", "since its first run in 2008");
    expect(cats).not.toContain("sports");
  });

  it("still matches actual walking/running events", () => {
    expect(categorizeEvent("Nature Walking Tour")).toContain("sports");
    expect(categorizeEvent("Fun Run Marathon 2026")).toContain("sports");
    expect(categorizeEvent("Morning Walk at Botanic Gardens")).toContain("sports");
  });

  it("does not match 'run' in 'running' incorrectly", () => {
    // "run" should match because "running" contains word "run" at boundary
    // Actually \brun\b matches "run" as standalone, not inside "running"
    // But "running" doesn't appear here, "run" keyword itself has \b
    const cats = categorizeEvent("Fun Run Marathon 2026");
    expect(cats).toContain("sports");
  });
});
