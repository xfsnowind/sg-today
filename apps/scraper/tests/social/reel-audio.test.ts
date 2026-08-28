/**
 * Track selection for reel audio beds.
 *
 * Rules (owner, 2026-08-26): pick per theme, **a track may be used at most 3
 * times**, and always prefer one used fewest — so the same bed does not recur
 * week after week while other tracks sit unused. With 24 tracks that is ~15
 * weeks of cover before any repeat is forced.
 *
 * Kept separate from the ffmpeg mixing so the rules are testable without
 * invoking a binary: selection is pure bookkeeping over a manifest + a usage
 * ledger.
 *
 * LICENCE CONSTRAINT baked into the design: Meta grants commercial use of these
 * tracks but forbids using them "separately from the Meta Company Products", so
 * a bed may only be mixed for Instagram/Facebook output. `pickTrack` refuses any
 * other platform rather than leaving that to a caller's discretion — see
 * assets/audio/README.md.
 */
import { describe, expect, it } from "vitest";
import {
  pickTrack,
  pickOffsetSec,
  MAX_USES_PER_TRACK,
  type AudioManifest,
  type UsageLedger,
} from "../../src/social/reel-audio.js";

const manifest: AudioManifest = {
  themes: {
    family: [
      { file: "family/a.m4a", title: "A", durationSec: 60 },
      { file: "family/b.m4a", title: "B", durationSec: 60 },
      { file: "family/c.m4a", title: "C", durationSec: 60 },
    ],
    "week-preview": [{ file: "week-preview/w.m4a", title: "W", durationSec: 60 }],
  },
};

describe("pickTrack", () => {
  it("picks from the requested theme's folder", () => {
    const t = pickTrack(manifest, {}, "family", "instagram");
    expect(t?.file.startsWith("family/")).toBe(true);
  });

  it("prefers the least-used track", () => {
    const usage: UsageLedger = { "family/a.m4a": 2, "family/b.m4a": 1 };
    // c has 0 uses, so it wins over both.
    expect(pickTrack(manifest, usage, "family", "instagram")?.file).toBe("family/c.m4a");
  });

  it("breaks ties deterministically, so a rerun does not reshuffle", () => {
    const first = pickTrack(manifest, {}, "family", "instagram")?.file;
    const second = pickTrack(manifest, {}, "family", "instagram")?.file;
    expect(first).toBe(second);
  });

  it("never returns a track already used MAX_USES_PER_TRACK times", () => {
    const usage: UsageLedger = {
      "family/a.m4a": MAX_USES_PER_TRACK,
      "family/b.m4a": 1,
      "family/c.m4a": 1,
    };
    const picked = pickTrack(manifest, usage, "family", "instagram");
    expect(picked?.file).not.toBe("family/a.m4a");
  });

  it("returns null when every track in the theme is exhausted", () => {
    // Better to ship a silent reel than to over-use one track past the cap:
    // the caller can then warn instead of silently breaking the rule.
    const usage: UsageLedger = Object.fromEntries(
      manifest.themes.family.map((t) => [t.file, MAX_USES_PER_TRACK]),
    );
    expect(pickTrack(manifest, usage, "family", "instagram")).toBeNull();
  });

  it("returns null for an unknown theme rather than falling back silently", () => {
    expect(pickTrack(manifest, {}, "no-such-theme", "instagram")).toBeNull();
  });

  it("refuses non-Meta platforms — the licence forbids it", () => {
    // Meta Sound Collection may only ship in content published to Meta
    // products. RedNote must stay silent; this is a licence rule, not a taste
    // one, so it is enforced here rather than trusted to the caller.
    expect(pickTrack(manifest, {}, "family", "rednote")).toBeNull();
    expect(pickTrack(manifest, {}, "family", "threads")).toBeNull();
  });

  it("allows facebook, which reuses the Instagram reel", () => {
    expect(pickTrack(manifest, {}, "family", "facebook")).not.toBeNull();
  });

  it("skips tracks shorter than the reel needs", () => {
    const short: AudioManifest = {
      themes: { family: [{ file: "family/tiny.m4a", title: "T", durationSec: 8 }] },
    };
    expect(pickTrack(short, {}, "family", "instagram", 20)).toBeNull();
  });
});

describe("pickOffsetSec", () => {
  const t = { file: "x.m4a", title: "X", durationSec: 60 };

  it("skips the intro — a slow build reads as dead air over a 20s reel", () => {
    expect(pickOffsetSec(t, 0, 20)).toBeGreaterThanOrEqual(4);
  });

  it("advances with each use so a repeat bed does not sound identical", () => {
    const a = pickOffsetSec(t, 0, 20);
    const b = pickOffsetSec(t, 1, 20);
    const c = pickOffsetSec(t, 2, 20);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
  });

  it("keeps the whole window inside the track", () => {
    for (const used of [0, 1, 2, 3]) {
      expect(pickOffsetSec(t, used, 20) + 20).toBeLessThanOrEqual(t.durationSec);
    }
  });

  it("degrades to 0 when the track barely covers the reel", () => {
    // 21s track, 20s reel: there is no room to skip an intro.
    const tight = { file: "y.m4a", title: "Y", durationSec: 21 };
    expect(pickOffsetSec(tight, 2, 20)).toBeLessThanOrEqual(1);
  });
});

describe("the real manifest covers the cadence", () => {
  // Guard, not a unit test: `tech` and `live-music` were added to BATCH_THEMES
  // with no track pool, and pickTrack returns null for an unknown theme, which
  // classifyAudioOutcome reports as a DEFECT (expected:false -> social:reel
  // exits 1). Nothing caught it until a batch run was attempted. Every theme
  // that publishes to Instagram needs a pool.
  it("has a non-empty pool for every BATCH_THEMES entry", async () => {
    const { loadManifest, audioRoot } = await import("../../src/social/reel-audio.js");
    const { BATCH_THEMES } = await import("../../src/social/types.js");
    const manifest = loadManifest(audioRoot());
    for (const theme of BATCH_THEMES) {
      expect(manifest.themes[theme], `no audio pool for theme "${theme}"`).toBeDefined();
      expect(
        manifest.themes[theme].length,
        `empty audio pool for theme "${theme}"`,
      ).toBeGreaterThan(0);
    }
  });

  it("points every manifest entry at a file that exists", async () => {
    const { loadManifest, audioRoot } = await import("../../src/social/reel-audio.js");
    const { existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = audioRoot();
    const manifest = loadManifest(root);
    for (const [theme, tracks] of Object.entries(manifest.themes)) {
      for (const t of tracks) {
        expect(existsSync(join(root, t.file)), `${theme}: missing ${t.file}`).toBe(true);
      }
    }
  });
});
