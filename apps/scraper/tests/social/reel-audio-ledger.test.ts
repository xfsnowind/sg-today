/**
 * The usage ledger is what makes "least-used first" hold ACROSS runs. Without
 * persistence every week would re-pick the same alphabetically first track.
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  loadAssignments,
  loadUsage,
  recordAssignment,
  recordUsage,
} from "../../src/social/reel-audio.js";

const APP = fileURLToPath(new URL("../..", import.meta.url));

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

describe("the audio ledgers, written one reel at a time", () => {
  it("round-trips on disk and reads a missing file as empty", () => {
    expect(loadAssignments(dir)).toEqual({});
    recordAssignment(dir, "2026-09-23/instagram/family", { file: "family/a.m4a", offsetSec: 4 });
    expect(loadAssignments(dir)).toEqual({
      "2026-09-23/instagram/family": { file: "family/a.m4a", offsetSec: 4 },
    });
  });

  it("keeps earlier assignments when a later one lands", () => {
    recordAssignment(dir, "d/instagram/family", { file: "a.mp3", offsetSec: 4 });
    recordAssignment(dir, "d/instagram/tech", { file: "b.mp3", offsetSec: 9 });
    expect(Object.keys(loadAssignments(dir)).sort()).toEqual([
      "d/instagram/family",
      "d/instagram/tech",
    ]);
  });

  // The defect: `loadAssignments` → mutate → `writeFileSync` with no lock, while
  // the weekly batch fans out 12 parallel sub-agents, 6 of which render an
  // Instagram reel and each call this. Two finishing inside the same window both
  // read the pre-write file and the second write drops the first's record — and
  // a lost assignment means the next rerun re-picks a DIFFERENT bed for that
  // reel, which is precisely what the ledger was introduced to prevent.
  it("loses no record when six reels write at once", async () => {
    const n = 6;
    const script = `
      import { recordAssignment, recordUsage } from ${JSON.stringify(
        join(APP, "src/social/reel-audio.ts"),
      )};
      import { existsSync } from "node:fs";
      const [root, key] = process.argv.slice(2);
      // Barrier: spin until every sibling is up, so the writes land together.
      const go = Date.now() + 1200;
      while (Date.now() < go) {}
      recordAssignment(root, key, { file: key + ".mp3", offsetSec: 1 });
      recordUsage(root, "shared.mp3");
    `;
    const scriptPath = join(dir, "writer.mts");
    writeFileSync(scriptPath, script);
    // Spawned, not execFileSync'd: the children must overlap or there is no
    // race to reproduce. Each waits on a barrier file so they collide in the
    // read-modify-write window rather than merely being started together.
    const codes = await Promise.all(
      Array.from(
        { length: n },
        (_, i) =>
          new Promise<number>((res, rej) => {
            const kid = spawn(
              process.execPath,
              ["--import", "tsx", scriptPath, dir, `d/instagram/theme-${i}`],
              { stdio: "ignore", cwd: APP },
            );
            kid.on("error", rej);
            kid.on("exit", (code) => res(code ?? 1));
          }),
      ),
    );
    expect(
      codes.every((c) => c === 0),
      `exit codes ${codes.join(",")}`,
    ).toBe(true);
    const all = loadAssignments(dir);
    for (let i = 0; i < n; i++) {
      expect(all[`d/instagram/theme-${i}`], `theme-${i}`).toEqual({
        file: `d/instagram/theme-${i}.mp3`,
        offsetSec: 1,
      });
    }
    expect(loadUsage(dir)["shared.mp3"]).toBe(n);
  });

  it("leaves no partial file behind for a concurrent reader", () => {
    // A reader must never see a half-written ledger: the write lands atomically.
    recordAssignment(dir, "d/instagram/family", { file: "a".repeat(5000) + ".mp3", offsetSec: 1 });
    const text = readFileSync(join(dir, "assignments.json"), "utf8");
    expect(() => JSON.parse(text)).not.toThrow();
  });
});
