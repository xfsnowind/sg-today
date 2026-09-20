import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_USES_PER_TRACK,
  assignmentKey,
  loadAssignments,
  recordAssignment,
  resolveTrack,
  type AudioManifest,
} from "../../src/social/reel-audio.js";

// A week regenerated for the same publish dates shipped 4 of 6 Instagram
// reels SILENT: every render burned one of each track's three plays, and the
// second run of the same week found the pool exhausted. The bed a reel
// shipped with is now remembered by date/platform/theme; a rerun reuses it
// and touches no count.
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

  it("reuses the assigned track and offset without a pick, even when the pool is exhausted", () => {
    const usage = { "family/a.m4a": MAX_USES_PER_TRACK, "family/b.m4a": MAX_USES_PER_TRACK };
    const assignments = { "2026-09-23/instagram/family": { file: "family/a.m4a", offsetSec: 12 } };
    expect(
      resolveTrack(manifest, usage, assignments, { ...q, key: "2026-09-23/instagram/family" }),
    ).toEqual({ track: manifest.themes.family[0], offsetSec: 12, reused: true });
    // Without a key there is nothing to reuse, and the exhausted pool says no.
    expect(resolveTrack(manifest, usage, assignments, { ...q, key: null })).toBeNull();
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
