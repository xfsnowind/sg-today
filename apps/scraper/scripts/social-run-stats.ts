// What a weekly-batch run actually cost, read from the sub-agent transcripts.
//
// Written because every claim about this pipeline's token cost was an estimate
// until it was measured, and the estimates were wrong by an order of magnitude
// in both directions. From the 2026-09 batch:
//
//   - Sharing the render helpers looked like the win. Measured, they are 0-2%
//     of a render script (221-1,964 chars of 42-96KB); the other 96-98% is the
//     bespoke per-slide SVG, which is the variable part and must stay bespoke.
//   - Reading a reference script looked like the big cost. Measured, 226 reads
//     and 1.3M chars — but 210 were windowed and only 6 were an agent reading
//     a PREVIOUS week's script. The rest is an agent re-reading the 1,000-line
//     script it just wrote, in order to edit it.
//   - Reading rendered images was never on the list, and it is 97% of all
//     content read: 893 reads, ~1.85M tokens at ~2,073 per 1080x1440 slide.
//
// So the number that matters is how many times a slide has to be rendered,
// looked at, edited and rendered again. That is what this reports, and it is
// the only way to tell whether a change to the pipeline actually paid.
//
// Usage:
//   pnpm social:run-stats                        # newest session, grouped by phase
//   pnpm social:run-stats -- --match "RN tech"   # one post's full cost
//   pnpm social:run-stats -- --per-agent
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { phaseOf, statsFromTranscript, sumStats, type RunStats } from "../src/social/run-stats.js";

/** Tokens a 1080x1440 slide costs to look at (Claude bills images by area). */
const SLIDE_IMAGE_TOKENS = Math.floor((1080 * 1440) / 750);

interface AgentStats extends RunStats {
  description: string;
}

function sessionsDir(): string {
  const projects = join(homedir(), ".claude", "projects");
  const slug = process.cwd().replace(/\//g, "-");
  // The project folder is the cwd path with slashes replaced; walk up until one
  // exists so running from apps/scraper finds the repo-root project folder.
  let probe = slug;
  while (probe.includes("-")) {
    const candidate = join(projects, probe);
    if (existsSync(candidate)) return candidate;
    probe = probe.slice(0, probe.lastIndexOf("-"));
  }
  throw new Error(`social-run-stats: no transcript folder under ${projects} for ${process.cwd()}`);
}

function newestSession(dir: string): string {
  const candidates = readdirSync(dir)
    .map((name) => join(dir, name))
    .filter((p) => {
      try {
        return statSync(p).isDirectory() && existsSync(join(p, "subagents"));
      } catch {
        return false;
      }
    })
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (candidates.length === 0) throw new Error("social-run-stats: no session has sub-agents");
  return join(candidates[0], "subagents");
}

function collect(subagents: string): AgentStats[] {
  const out: AgentStats[] = [];
  for (const file of readdirSync(subagents).filter((f) => f.endsWith(".meta.json"))) {
    const id = file.replace(".meta.json", "");
    const transcript = join(subagents, `${id}.jsonl`);
    if (!existsSync(transcript)) continue;
    let description = "(unnamed)";
    try {
      description =
        JSON.parse(readFileSync(join(subagents, file), "utf8")).description ?? description;
    } catch {
      /* a half-written meta file is not worth failing the report over */
    }
    const lines = readFileSync(transcript, "utf8").split("\n");
    out.push({ description, ...statsFromTranscript(lines) });
  }
  return out;
}

function main(): void {
  const args = process.argv.slice(2);
  const matchIdx = args.indexOf("--match");
  const match = matchIdx === -1 ? null : new RegExp(args[matchIdx + 1], "i");
  const perAgent = args.includes("--per-agent");

  const all = collect(newestSession(sessionsDir()));
  const rows = match === null ? all : all.filter((r) => match.test(r.description));
  if (rows.length === 0) {
    console.log("no matching sub-agents");
    return;
  }

  const show = (label: string, r: RunStats): void => {
    const look = r.imageReads * SLIDE_IMAGE_TOKENS;
    console.log(
      `${label.padEnd(30)} out=${String(r.outputTokens).padStart(8)}  ` +
        `cacheW=${String(r.cacheWrite).padStart(9)}  renders=${String(r.renderRuns).padStart(3)}  ` +
        `imgReads=${String(r.imageReads).padStart(4)} (~${String(Math.floor(look / 1000)).padStart(4)}k)  ` +
        `edits=${String(r.edits).padStart(3)}`,
    );
  };

  if (perAgent) {
    for (const r of rows.sort((a, b) => b.outputTokens - a.outputTokens)) show(r.description, r);
  } else {
    const byPhase = new Map<string, AgentStats[]>();
    for (const r of rows) {
      const k = phaseOf(r.description);
      byPhase.set(k, [...(byPhase.get(k) ?? []), r]);
    }
    const phases = [...byPhase].map(([k, agents]) => [k, sumStats(agents)] as const);
    for (const [k, v] of phases.sort((a, b) => b[1].outputTokens - a[1].outputTokens)) show(k, v);
  }

  const total = sumStats(rows);
  console.log("─".repeat(118));
  show(`TOTAL (${rows.length} agent${rows.length === 1 ? "" : "s"})`, total);
  console.log(
    `\nlooking at slides cost ~${((total.imageReads * SLIDE_IMAGE_TOKENS) / 1000).toFixed(0)}k tokens ` +
      `across ${total.imageReads} image reads and ${total.renderRuns} render runs.`,
  );
}

main();
