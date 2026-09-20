import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assignmentKey,
  loadAssignments,
  recordAssignment,
  resolveTrack,
  type AudioManifest,
} from "../../src/social/reel-audio.js";

// A week regenerated for the same publish dates counted every render as a
// play, so the least-used order drifted with each rerun (and, under the old
// 3-play cap, 4 of 6 reels went silent). The bed a reel shipped with is now
// remembered by date/platform/theme; a rerun reuses it and touches no count.
const manifest: AudioManifest = {
  themes: {
    family: [
      { file: "family/a.m4a", title: "A", durationSec: 60 },
      { file: "family/b.m4a", title: "B", durationSec: 60 },
    ],
  },
};
const q = { theme: "family", platform: "instagram", reelSec: 29 };

describe("a reel regenerated for the same date keeps its bed", () => {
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

  it("round-trips on disk and reads a missing file as empty", () => {
    const root = mkdtempSync(join(tmpdir(), "sg-audio-"));
    expect(loadAssignments(root)).toEqual({});
    recordAssignment(root, "2026-09-23/instagram/family", { file: "family/a.m4a", offsetSec: 4 });
    expect(loadAssignments(root)).toEqual({
      "2026-09-23/instagram/family": { file: "family/a.m4a", offsetSec: 4 },
    });
  });
});
