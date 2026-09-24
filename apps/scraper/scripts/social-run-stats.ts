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
import { RENDER_RUN_RE } from "../src/social/run-stats-render-re.js";

/** Tokens a 1080x1440 slide costs to look at (Claude bills images by area). */
const SLIDE_IMAGE_TOKENS = Math.floor((1080 * 1440) / 750);
const IMAGE_RE = /\.(jpg|jpeg|png|webp)$/i;

interface AgentStats {
  description: string;
  outputTokens: number;
  cacheWrite: number;
  cacheRead: number;
  reads: number;
  imageReads: number;
  renderRuns: number;
  edits: number;
  writes: number;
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
    const s: AgentStats = {
      description,
      outputTokens: 0,
      cacheWrite: 0,
      cacheRead: 0,
      reads: 0,
      imageReads: 0,
      renderRuns: 0,
      edits: 0,
      writes: 0,
    };
    for (const line of readFileSync(transcript, "utf8").split("\n")) {
      if (line === "") continue;
      let o: Record<string, unknown>;
      try {
        o = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      const msg = (o.message ?? {}) as Record<string, unknown>;
      const usage = (msg.usage ?? {}) as Record<string, number>;
      s.outputTokens += usage.output_tokens ?? 0;
      s.cacheWrite += usage.cache_creation_input_tokens ?? 0;
      s.cacheRead += usage.cache_read_input_tokens ?? 0;
      const content = msg.content;
      if (!Array.isArray(content)) continue;
      for (const c of content) {
        if (typeof c !== "object" || c === null) continue;
        const block = c as Record<string, unknown>;
        if (block.type !== "tool_use") continue;
        const input = (block.input ?? {}) as Record<string, string>;
        if (block.name === "Read") {
          s.reads += 1;
          if (IMAGE_RE.test(input.file_path ?? "")) s.imageReads += 1;
        }
        if (block.name === "Edit" || block.name === "MultiEdit") s.edits += 1;
        if (block.name === "Write") s.writes += 1;
        if (block.name === "Bash" && RENDER_RUN_RE.test(input.command ?? "")) s.renderRuns += 1;
      }
    }
    out.push(s);
  }
  return out;
}

function phaseOf(d: string): string {
  if (/^(Render|Re-render|Finish)/.test(d)) return "B render";
  if (/^Fix/.test(d)) return "Fix";
  if (/^Re-audit/.test(d)) return "D re-audit";
  if (/^Audit/.test(d)) return "D audit";
  return "other";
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

  const show = (label: string, r: Omit<AgentStats, "description">): void => {
    const look = r.imageReads * SLIDE_IMAGE_TOKENS;
    console.log(
      `${label.padEnd(30)} out=${String(r.outputTokens).padStart(8)}  ` +
        `cacheW=${String(r.cacheWrite).padStart(9)}  renders=${String(r.renderRuns).padStart(3)}  ` +
        `imgReads=${String(r.imageReads).padStart(4)} (~${String(Math.floor(look / 1000)).padStart(4)}k)  ` +
        `edits=${String(r.edits).padStart(3)}`,
    );
  };

  const blank = (): Omit<AgentStats, "description"> => ({
    outputTokens: 0,
    cacheWrite: 0,
    cacheRead: 0,
    reads: 0,
    imageReads: 0,
    renderRuns: 0,
    edits: 0,
    writes: 0,
  });
  const add = (a: Omit<AgentStats, "description">, b: AgentStats): void => {
    a.outputTokens += b.outputTokens;
    a.cacheWrite += b.cacheWrite;
    a.cacheRead += b.cacheRead;
    a.reads += b.reads;
    a.imageReads += b.imageReads;
    a.renderRuns += b.renderRuns;
    a.edits += b.edits;
    a.writes += b.writes;
  };

  if (perAgent) {
    for (const r of rows.sort((a, b) => b.outputTokens - a.outputTokens)) show(r.description, r);
  } else {
    const byPhase = new Map<string, Omit<AgentStats, "description">>();
    for (const r of rows) {
      const k = phaseOf(r.description);
      if (!byPhase.has(k)) byPhase.set(k, blank());
      add(byPhase.get(k) as Omit<AgentStats, "description">, r);
    }
    for (const [k, v] of [...byPhase].sort((a, b) => b[1].outputTokens - a[1].outputTokens))
      show(k, v);
  }

  const total = blank();
  for (const r of rows) add(total, r);
  console.log("─".repeat(118));
  show(`TOTAL (${rows.length} agent${rows.length === 1 ? "" : "s"})`, total);
  console.log(
    `\nlooking at slides cost ~${((total.imageReads * SLIDE_IMAGE_TOKENS) / 1000).toFixed(0)}k tokens ` +
      `across ${total.imageReads} image reads and ${total.renderRuns} render runs.`,
  );
}

main();
