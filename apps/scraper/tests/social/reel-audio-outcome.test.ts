/**
 * A failed audio mux must be REPORTED, not buried in a console.warn.
 *
 * The first version of the bed logged four different silence reasons at `warn`
 * level and returned only the output path, so a caller could not tell a reel
 * that was deliberately silent (RedNote — licence forbids the bed) from one that
 * SHOULD have had audio and didn't (ffmpeg failed, pool exhausted). In a weekly
 * batch that renders 8 posts the warning scrolls past, and the post ships silent
 * with nobody noticing — the same shape as the scraper's silent zeroes, where a
 * 200 with no events looked exactly like a quiet day for 60 days.
 *
 * So the outcome is part of the return value, and `expected` distinguishes
 * "silence is correct here" from "silence is a defect here".
 */
import { describe, expect, it } from "vitest";
import { classifyAudioOutcome, formatAudioOutcome } from "../../src/social/reel-audio.js";

describe("classifyAudioOutcome", () => {
  it("marks a non-Meta platform as expected silence, not a failure", () => {
    const o = classifyAudioOutcome({ platform: "rednote", theme: "family" });
    expect(o.attached).toBe(false);
    expect(o.expected).toBe(true);
    expect(o.reason).toMatch(/licen/i);
  });

  it("marks an explicit --silent as expected", () => {
    const o = classifyAudioOutcome({ platform: "instagram", theme: "family", silent: true });
    expect(o.expected).toBe(true);
  });

  it("marks a missing theme as expected — nothing to select from", () => {
    const o = classifyAudioOutcome({ platform: "instagram" });
    expect(o.expected).toBe(true);
  });

  it("marks a pool with no usable track as a FAILURE — audio was expected here", () => {
    // Plays are uncapped since 2026-09-20, so the only way a pool yields
    // nothing is that no track is long enough for the reel (or the theme has
    // no pool at all).
    const o = classifyAudioOutcome({
      platform: "instagram",
      theme: "family",
      failure: "pool-exhausted",
    });
    expect(o.attached).toBe(false);
    expect(o.expected).toBe(false);
    expect(o.reason).toMatch(/no track .* long enough/i);
  });

  it("marks an ffmpeg error as a FAILURE and keeps the message", () => {
    const o = classifyAudioOutcome({
      platform: "instagram",
      theme: "family",
      failure: "mux-failed",
      detail: "ffmpeg exited 1: bad codec",
    });
    expect(o.expected).toBe(false);
    expect(o.reason).toContain("bad codec");
  });

  it("marks a successful attach as attached", () => {
    const o = classifyAudioOutcome({
      platform: "instagram",
      theme: "family",
      track: { file: "family/a.m4a", title: "A", durationSec: 60 },
      offsetSec: 4,
      useCount: 1,
    });
    expect(o.attached).toBe(true);
    expect(o.expected).toBe(true);
    expect(o.track?.title).toBe("A");
  });
});

describe("formatAudioOutcome", () => {
  it("shouts on an unexpected silence so it cannot scroll past", () => {
    const line = formatAudioOutcome(
      classifyAudioOutcome({
        platform: "instagram",
        theme: "family",
        failure: "mux-failed",
        detail: "boom",
      }),
    );
    // Must be visually distinct from the success line — a batch of 8 posts
    // makes a lowercase warn indistinguishable from progress chatter.
    expect(line).toMatch(/AUDIO MISSING/);
    expect(line).toContain("boom");
  });

  it("stays quiet-but-clear on expected silence", () => {
    const line = formatAudioOutcome(classifyAudioOutcome({ platform: "rednote", theme: "family" }));
    expect(line).not.toMatch(/AUDIO MISSING/);
  });

  it("names the track and use count on success", () => {
    const line = formatAudioOutcome(
      classifyAudioOutcome({
        platform: "instagram",
        theme: "family",
        track: { file: "family/a.m4a", title: "A", durationSec: 60 },
        offsetSec: 4.2,
        useCount: 2,
      }),
    );
    expect(line).toContain("A");
    expect(line).toContain("2");
  });
});
