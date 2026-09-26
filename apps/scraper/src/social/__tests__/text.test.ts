import { describe, it, expect } from "vitest";
import { buildPrompt, parseTextResponse, generateFallbackText } from "../text.js";
import type { SelectedEvent } from "../types.js";

const sampleEvents: SelectedEvent[] = [
  {
    title: "Jazz at Esplanade",
    venue: "Esplanade Outdoor Theatre",
    time: "Sat, 7:30 PM",
    start_time: "2026-04-25T19:30:00+08:00",
    price: "Free",
    category: ["music", "free"],
    source_url: "https://example.com",
    image_url: "https://img.jpg",
    is_free: true,
  },
  {
    title: "Art Exhibition",
    venue: "National Gallery",
    time: "Sat-Sun, 10 AM - 7 PM",
    start_time: "2026-04-25T10:00:00+08:00",
    price: "Free",
    category: ["arts", "free"],
    source_url: "https://example.com",
    image_url: null,
    is_free: true,
  },
];

describe("buildPrompt", () => {
  it("builds a rednote prompt with Chinese rules", () => {
    const prompt = buildPrompt("rednote", "weekend-essentials", "26 Apr — 27 Apr", sampleEvents);
    expect(prompt).toContain("rednote");
    expect(prompt).toContain("300-800");
    expect(prompt).toContain("15-20");
    expect(prompt).toContain("Jazz at Esplanade");
  });

  it("builds an instagram prompt with English rules", () => {
    const prompt = buildPrompt("instagram", "weekend-essentials", "26 Apr — 27 Apr", sampleEvents);
    expect(prompt).toContain("instagram");
    expect(prompt).toContain("English");
    expect(prompt).toContain("20-25");
  });
});

describe("parseTextResponse", () => {
  it("parses valid JSON response", () => {
    const json = JSON.stringify({
      title: "Test Title",
      text: "Test body",
      tags: ["#tag1", "#tag2"],
      hook_style: "question",
      highlight_event: "Jazz at Esplanade",
    });
    const result = parseTextResponse(json);
    expect(result!.title).toBe("Test Title");
    expect(result!.tags).toHaveLength(2);
  });

  it("returns null for invalid JSON", () => {
    const result = parseTextResponse("not json");
    expect(result).toBeNull();
  });
});

describe("generateFallbackText", () => {
  it("generates rednote fallback in Chinese", () => {
    const result = generateFallbackText(
      "rednote",
      "weekend-essentials",
      "26 Apr — 27 Apr",
      sampleEvents,
    );
    expect(result.title).toBeTruthy();
    expect(result.text).toContain("Jazz at Esplanade");
    expect(result.tags.length).toBeGreaterThan(0);
  });

  it("generates instagram fallback in English", () => {
    const result = generateFallbackText(
      "instagram",
      "weekend-essentials",
      "26 Apr — 27 Apr",
      sampleEvents,
    );
    expect(result.title).toBeTruthy();
    expect(result.text).toContain("Jazz at Esplanade");
  });
});
