/**
 * Track selection for reel audio beds.
 *
 * Rules (owner, 2026-09-20): pick per theme, RECORD every play, and always
 * prefer the track played fewest — so the same bed does not recur week after
 * week while other tracks sit unused. There is no cap: the 3-play ceiling the
 * first version carried left 4 of 6 reels silent once the pools ran down, and
 * a repeat is a far smaller fault than a silent reel.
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
  assignmentKey,
  classifyAudioOutcome,
  formatAudioOutcome,
  loadManifest,
  pickTrack,
  pickOffsetSec,
  resolveTrack,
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

  it("has no play cap — a heavily used pool still yields its least-used track", () => {
    const usage: UsageLedger = { "family/a.m4a": 9, "family/b.m4a": 7, "family/c.m4a": 8 };
    expect(pickTrack(manifest, usage, "family", "instagram")?.file).toBe("family/b.m4a");
  });

  it("still picks when every track has the same high count", () => {
    const usage: UsageLedger = Object.fromEntries(manifest.themes.family.map((t) => [t.file, 12]));
    expect(pickTrack(manifest, usage, "family", "instagram")).not.toBeNull();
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

  it("keeps the whole window inside the track however many plays came before", () => {
    for (const used of [0, 1, 2, 3, 7, 25, 100]) {
      const off = pickOffsetSec(t, used, 20);
      expect(off).toBeGreaterThanOrEqual(0);
      expect(off + 20).toBeLessThanOrEqual(t.durationSec);
    }
  });

  it("degrades to 0 when the track barely covers the reel", () => {
    // 21s track, 20s reel: there is no room to skip an intro.
    const tight = { file: "y.m4a", title: "Y", durationSec: 21 };
    expect(pickOffsetSec(tight, 2, 20)).toBeLessThanOrEqual(1);
  });
});

// A week regenerated for the same publish dates counted every render as a
// play, so the least-used order drifted with each rerun (and, under the old
// 3-play cap, 4 of 6 reels went silent). The bed a reel shipped with is now
// remembered by date/platform/theme; a rerun reuses it and touches no count.
describe("a reel regenerated for the same date keeps its bed", () => {
  const manifest: AudioManifest = {
    themes: {
      family: [
        { file: "family/a.m4a", title: "A", durationSec: 60 },
        { file: "family/b.m4a", title: "B", durationSec: 60 },
      ],
    },
  };
  const q = { theme: "family", platform: "instagram", reelSec: 29 };

  it("keys the assignment by date/platform/theme, and has no key without a date", () => {
    expect(assignmentKey("2026-09-23", "instagram", "family")).toBe("2026-09-23/instagram/family");
    expect(assignmentKey(undefined, "instagram", "family")).toBeNull();
  });

  it("reuses the assigned track and offset without a pick, even when another track is less used", () => {
    const usage = { "family/a.m4a": 5, "family/b.m4a": 0 };
    const assignments = { "2026-09-23/instagram/family": { file: "family/a.m4a", offsetSec: 12 } };
    expect(
      resolveTrack(manifest, usage, assignments, { ...q, key: "2026-09-23/instagram/family" }),
    ).toEqual({ track: manifest.themes.family[0], offsetSec: 12, reused: true });
    // Without a key there is nothing to reuse: a fresh least-used pick.
    const fresh = resolveTrack(manifest, usage, assignments, { ...q, key: null });
    expect(fresh?.reused).toBe(false);
    expect(fresh?.track.file).toBe("family/b.m4a");
  });

  it("falls back to the least-used pick when the assigned track left the manifest", () => {
    const assignments = {
      "2026-09-23/instagram/family": { file: "family/gone.m4a", offsetSec: 4 },
    };
    const r = resolveTrack(manifest, { "family/a.m4a": 1 }, assignments, {
      ...q,
      key: "2026-09-23/instagram/family",
    });
    expect(r?.reused).toBe(false);
    expect(r?.track.file).toBe("family/b.m4a");
  });

  it("never reuses across platforms a bed may not ship on", () => {
    const assignments = { "2026-09-23/rednote/family": { file: "family/a.m4a", offsetSec: 4 } };
    expect(
      resolveTrack(manifest, {}, assignments, {
        ...q,
        platform: "rednote",
        key: "2026-09-23/rednote/family",
      }),
    ).toBeNull();
  });
});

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

describe("loadManifest", () => {
  it("reads the real manifest shipped with the repo", () => {
    // Guards the field-name mapping: manifest.json uses `duration_sec`, the
    // module's AudioTrack uses `durationSec`. A silent mismatch would make every
    // track look 0-length and fail the min-duration filter, i.e. always silent.
    const m = loadManifest();
    expect(Object.keys(m.themes).sort()).toEqual([
      "family",
      // Ad-hoc, not a cadence theme: added for the /concerts feature-launch
      // Reel. It reuses files from the other pools rather than downloading
      // new ones, because Meta Sound Collection requires a real user gesture
      // to download — the same reason `tech` and `live-music` borrow.
      "feature-launch",
      // Fri 08:00 cadence theme (2026-10-09). Borrows club-feel tracks from
      // live-music and pop ones from weekend-guide for the same download reason.
      "friday-night",
      "live-music",
      "next-week",
      "tech",
      "week-preview",
      "weekend-essentials",
      // Ad-hoc Saturday theme: its own small pool since 2026-09-20.
      "weekend-guide",
    ]);
    for (const tracks of Object.values(m.themes)) {
      expect(tracks.length).toBeGreaterThan(0);
      for (const t of tracks) {
        expect(t.durationSec).toBeGreaterThan(0);
        expect(t.file).toMatch(/\.m4a$/);
      }
    }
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
