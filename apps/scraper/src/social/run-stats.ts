/** What a sub-agent's transcript says it cost, for `social:run-stats`. */

/**
 * Bash commands that count as "a slide was rendered": the pnpm script name and
 * the direct `tsx` invocation, both of which appear in real transcripts, and
 * deliberately NOT `social:reel` or `social:image-lint`, which render nothing.
 *
 * It once matched only the gitignored per-post drivers
 * (`scripts/_render-2026-09-06-…`), so every post rendered through a package
 * script scored zero, and the one number the report exists for was always 0.
 */
export const RENDER_RUN_RE =
  /(?:tsx\s+\S*scripts\/(?:_render|social-render-(?:ps|html))|social:render-(?:ps|html))/;

const IMAGE_RE = /\.(jpg|jpeg|png|webp)$/i;

export interface RunStats {
  outputTokens: number;
  cacheWrite: number;
  cacheRead: number;
  reads: number;
  imageReads: number;
  renderRuns: number;
  edits: number;
  writes: number;
}

const none = (): RunStats => ({
  outputTokens: 0,
  cacheWrite: 0,
  cacheRead: 0,
  reads: 0,
  imageReads: 0,
  renderRuns: 0,
  edits: 0,
  writes: 0,
});

/** One agent's transcript, a JSON message per line. A line that is not JSON is skipped. */
export function statsFromTranscript(lines: Iterable<string>): RunStats {
  const s = none();
  for (const line of lines) {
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
  return s;
}

/** The weekly batch's phase, read from the task name the batch gave the agent. */
export function phaseOf(description: string): string {
  if (/^(Design|Render|Re-render|Finish)/.test(description)) return "B render";
  if (/^Fix/.test(description)) return "Fix";
  if (/^Re-audit/.test(description)) return "D re-audit";
  if (/^Audit/.test(description)) return "D audit";
  return "other";
}

export function sumStats(rows: Iterable<RunStats>): RunStats {
  const sum = none();
  for (const row of rows) {
    for (const key of Object.keys(sum) as Array<keyof RunStats>) sum[key] += row[key];
  }
  return sum;
}
