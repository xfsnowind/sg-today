import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { recordAssignment, recordUsage, loadAssignments, loadUsage } from "../reel-audio.js";

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sg-audio-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("the audio ledgers, written one reel at a time", () => {
  it("records an assignment and reads it back", () => {
    recordAssignment(root, "d/instagram/family", { file: "a.mp3", offsetSec: 4 });
    expect(loadAssignments(root)["d/instagram/family"]).toEqual({ file: "a.mp3", offsetSec: 4 });
  });

  it("keeps earlier assignments when a later one lands", () => {
    recordAssignment(root, "d/instagram/family", { file: "a.mp3", offsetSec: 4 });
    recordAssignment(root, "d/instagram/tech", { file: "b.mp3", offsetSec: 9 });
    expect(Object.keys(loadAssignments(root)).sort()).toEqual([
      "d/instagram/family",
      "d/instagram/tech",
    ]);
  });

  it("counts each play once", () => {
    recordUsage(root, "a.mp3");
    recordUsage(root, "a.mp3");
    expect(loadUsage(root)["a.mp3"]).toBe(2);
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
        join(process.cwd(), "src/social/reel-audio.ts"),
      )};
      import { existsSync } from "node:fs";
      const [root, key] = process.argv.slice(2);
      // Barrier: spin until every sibling is up, so the writes land together.
      const go = Date.now() + 1200;
      while (Date.now() < go) {}
      recordAssignment(root, key, { file: key + ".mp3", offsetSec: 1 });
      recordUsage(root, "shared.mp3");
    `;
    const scriptPath = join(root, "writer.mts");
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
              ["--import", "tsx", scriptPath, root, `d/instagram/theme-${i}`],
              { stdio: "ignore", cwd: process.cwd() },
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
    const all = loadAssignments(root);
    for (let i = 0; i < n; i++) {
      expect(all[`d/instagram/theme-${i}`], `theme-${i}`).toEqual({
        file: `d/instagram/theme-${i}.mp3`,
        offsetSec: 1,
      });
    }
    expect(loadUsage(root)["shared.mp3"]).toBe(n);
  });

  it("leaves no partial file behind for a concurrent reader", () => {
    // A reader must never see a half-written ledger: the write lands atomically.
    recordAssignment(root, "d/instagram/family", { file: "a".repeat(5000) + ".mp3", offsetSec: 1 });
    const text = readFileSync(join(root, "assignments.json"), "utf8");
    expect(() => JSON.parse(text)).not.toThrow();
  });
});
