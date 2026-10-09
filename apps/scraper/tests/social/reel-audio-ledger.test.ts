/**
 * The usage ledger is what makes "least-used first" hold ACROSS runs. Without
 * persistence every week would re-pick the same alphabetically first track.
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadUsage, recordUsage, loadManifest } from "../../src/social/reel-audio.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "reel-audio-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("loadUsage / recordUsage", () => {
  it("starts empty when no ledger exists yet", () => {
    expect(loadUsage(dir)).toEqual({});
  });

  it("persists a count across loads", () => {
    recordUsage(dir, "family/a.m4a");
    expect(loadUsage(dir)["family/a.m4a"]).toBe(1);
    recordUsage(dir, "family/a.m4a");
    expect(loadUsage(dir)["family/a.m4a"]).toBe(2);
  });

  it("keeps counts for other tracks independent", () => {
    recordUsage(dir, "family/a.m4a");
    recordUsage(dir, "family/b.m4a");
    const u = loadUsage(dir);
    expect(u["family/a.m4a"]).toBe(1);
    expect(u["family/b.m4a"]).toBe(1);
  });

  it("survives a corrupt ledger rather than crashing the render", () => {
    // A broken JSON file must not stop a reel from being produced: worst case
    // the counts restart, which over-uses a track — far better than failing the
    // whole weekly batch.
    writeFileSync(join(dir, "usage.json"), "{ not json");
    expect(loadUsage(dir)).toEqual({});
    recordUsage(dir, "family/a.m4a");
    expect(loadUsage(dir)["family/a.m4a"]).toBe(1);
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
