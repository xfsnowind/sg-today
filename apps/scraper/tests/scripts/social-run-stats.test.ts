/**
 * `social:run-stats` reads the sub-agent transcripts of the newest session that
 * has any and prints what the batch cost, per phase or per agent. It runs here
 * on a transcript folder in a temporary home.
 */
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const home = mkdtempSync(join(tmpdir(), "run-stats-"));
vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:os")>()),
  homedir: () => home,
}));

// Claude Code names a project's folder after its path. The script also finds the
// folder of a parent directory, as when it runs from apps/scraper.
const project = join(
  home,
  ".claude",
  "projects",
  process.cwd().split("/").slice(0, -2).join("/").replace(/\//g, "-"),
);

const says = (output_tokens: number, content: unknown = "ok") =>
  JSON.stringify({
    message: { usage: { output_tokens, cache_creation_input_tokens: 10 }, content },
  });
const uses = (name: string, input: Record<string, string>) => ({ type: "tool_use", name, input });

function agent(session: string, id: string, description: string | null, lines: string[]) {
  const dir = join(project, session, "subagents");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${id}.meta.json`),
    description === null ? "{" : JSON.stringify({ description }),
  );
  writeFileSync(join(dir, `${id}.jsonl`), lines.join("\n") + "\n");
}

beforeAll(() => {
  agent("new", "a1", "Design RN tech", [
    says(1000, [
      uses("Read", { file_path: "/x/raw/event-1.jpg" }),
      uses("Read", { file_path: "/x/selection.json" }),
      uses("Bash", { command: "pnpm social:render-html -- output/social/x" }),
      uses("Bash", { command: "ls" }),
      uses("Edit", { file_path: "/x/01.html" }),
      uses("Write", { file_path: "/x/02.html" }),
      { type: "text", text: "done" },
    ]),
    "not json",
    says(500),
  ]);
  agent("new", "a2", "Fix RN tech", [says(300, [uses("MultiEdit", { file_path: "/x/01.html" })])]);
  agent("new", "a3", "Audit RN family", [says(90, [uses("Read", { file_path: "/x/01.PNG" })])]);
  agent("new", "a4", null, [says(7)]);
  agent("old", "b1", "Render last week", [says(99_999)]);
  mkdirSync(join(project, "without-agents"));
  utimesSync(join(project, "old"), 1, 1);
});

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});

async function run(...args: string[]): Promise<string[]> {
  const out: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((...a) => void out.push(a.join(" ")));
  process.argv = ["node", "social-run-stats.ts", ...args];
  vi.resetModules();
  await import("../../scripts/social-run-stats.js");
  log.mockRestore();
  return out;
}

describe("social:run-stats", () => {
  it("adds up the newest session by phase, the costliest first", async () => {
    expect(await run()).toEqual([
      "B render                       out=    1500  cacheW=       20  renders=  1  imgReads=   1 (~   2k)  edits=  1",
      "Fix                            out=     300  cacheW=       10  renders=  0  imgReads=   0 (~   0k)  edits=  1",
      "D audit                        out=      90  cacheW=       10  renders=  0  imgReads=   1 (~   2k)  edits=  0",
      "other                          out=       7  cacheW=       10  renders=  0  imgReads=   0 (~   0k)  edits=  0",
      "─".repeat(118),
      "TOTAL (4 agents)               out=    1897  cacheW=       50  renders=  1  imgReads=   2 (~   4k)  edits=  2",
      "\nlooking at slides cost ~4k tokens across 2 image reads and 1 render runs.",
    ]);
  });

  it("shows one line per agent that matches", async () => {
    const lines = await run("--per-agent", "--match", "rn TECH");
    expect(lines.map((l) => l.trim().slice(0, 43))).toEqual([
      "Design RN tech                 out=    1500",
      "Fix RN tech                    out=     300",
      "─".repeat(43),
      "TOTAL (2 agents)               out=    1800",
      "looking at slides cost ~2k tokens across 1 ",
    ]);
  });

  it("says so when no agent matches", async () => {
    expect(await run("--match", "nobody")).toEqual(["no matching sub-agents"]);
  });
});
