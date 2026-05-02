/**
 * Diff two audit reports and print per-source × per-dimension accuracy delta.
 *
 * Usage (from `apps/scraper/`):
 *   pnpm tsx scripts/diff-audit-reports.ts <baseline.md> <new.md>
 *   pnpm tsx scripts/diff-audit-reports.ts 2026-05-01.md 2026-05-02.md
 *
 * Both filenames are resolved relative to `docs/audits/event/` if they don't
 * exist as absolute / repo-root paths. Output is a markdown delta table on
 * stdout — pipe to a file or paste into a PR description.
 *
 * Parses the four standard tables in the audit report (Date/Time, Occurrence,
 * Category, Price). Tolerates missing tables — sources / dimensions absent
 * from one report are reported as "—".
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { REPO_ROOT } from "./audit-paths.js";

type Dimension = "datetime" | "occurrence" | "category" | "price";

interface SourceMetrics {
  total: number;
  correct: number;
  accuracyPct: number | null; // null when n/a
}

type Report = Record<Dimension, Record<string, SourceMetrics>>;

const HEADER_PATTERNS: Record<Dimension, RegExp> = {
  datetime: /^##\s+Date.?Time Accuracy/im,
  occurrence: /^##\s+Occurrence Accuracy/im,
  category: /^##\s+Category Accuracy/im,
  price: /^##\s+Price Accuracy/im,
};

function resolveReportPath(arg: string): string {
  // Try as absolute / cwd-relative
  if (existsSync(arg)) return resolve(arg);
  // Try under docs/audits/event/
  const inEvent = resolve(REPO_ROOT, "docs/audits/event", arg);
  if (existsSync(inEvent)) return inEvent;
  // Try with .md suffix appended
  const withMd = inEvent.endsWith(".md") ? inEvent : `${inEvent}.md`;
  if (existsSync(withMd)) return withMd;
  throw new Error(`report not found: ${arg} (tried cwd + ${inEvent} + ${withMd})`);
}

/**
 * Parse percent strings like "89.0%", "100.0%", "n/a", "—".
 * Returns null for the n/a-style values.
 */
function parsePct(s: string): number | null {
  const t = s.trim();
  if (!t || t === "n/a" || t === "—" || t === "-" || t === "N/A") return null;
  const m = t.match(/(\d+(?:\.\d+)?)\s*%/);
  return m ? parseFloat(m[1]) : null;
}

function parseInt0(s: string): number {
  const t = s.replace(/,/g, "").trim();
  const n = parseInt(t, 10);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Extract the markdown table that immediately follows a section header.
 * Returns rows as an array of cell-string arrays (no header / separator rows).
 */
function tableAfter(md: string, headerRe: RegExp): string[][] | null {
  const headerMatch = md.match(headerRe);
  if (!headerMatch) return null;
  const after = md.slice(headerMatch.index! + headerMatch[0].length);
  const tableMatch = after.match(/^[\s\S]*?(\n\s*\|[\s\S]+?)(?=\n\s*\n|\n##|\n###|$)/);
  if (!tableMatch) return null;
  const lines = tableMatch[1]
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|"));
  if (lines.length < 2) return null;
  // skip header row + separator row (--- ---)
  return lines.slice(2).map((l) =>
    l
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => c.trim()),
  );
}

function parseReport(path: string): Report {
  const md = readFileSync(path, "utf8");
  const out: Report = {
    datetime: {},
    occurrence: {},
    category: {},
    price: {},
  };

  for (const [dim, headerRe] of Object.entries(HEADER_PATTERNS) as [Dimension, RegExp][]) {
    const rows = tableAfter(md, headerRe);
    if (!rows) continue;
    for (const cells of rows) {
      if (cells.length < 3) continue;
      const source = cells[0]
        .replace(/\*\*/g, "")
        .replace(/[↑↓→]+\s*from\s*\d+\.\d+%/g, "")
        .trim()
        .toLowerCase();
      if (!source || source === "total" || source.startsWith("source")) continue;
      // Last column is accuracy (or near-last). Look for a "%"-cell.
      const pctCell = [...cells].reverse().find((c) => /%|n\/a/.test(c)) ?? "";
      const accuracyPct = parsePct(pctCell);
      // Total = first numeric cell after source
      const totalCell = cells.find((c, i) => i > 0 && /^\d/.test(c)) ?? "0";
      const correctCell = cells.find((c, i) => i > 1 && /^\d/.test(c)) ?? "0";
      out[dim][source] = {
        total: parseInt0(totalCell),
        correct: parseInt0(correctCell),
        accuracyPct,
      };
    }
  }
  return out;
}

function fmtPct(p: number | null): string {
  return p == null ? "n/a" : `${p.toFixed(1)}%`;
}

function fmtDelta(a: number | null, b: number | null): string {
  if (a == null || b == null) return "—";
  const d = b - a;
  const sign = d > 0 ? "+" : "";
  const arrow = Math.abs(d) < 0.05 ? "≈" : d > 0 ? "↑" : "↓";
  return `${arrow} ${sign}${d.toFixed(1)}pp`;
}

function diffReports(baseline: Report, current: Report): string {
  const dims: Dimension[] = ["datetime", "occurrence", "category", "price"];
  const sources = new Set<string>();
  for (const d of dims) {
    for (const s of Object.keys(baseline[d])) sources.add(s);
    for (const s of Object.keys(current[d])) sources.add(s);
  }
  const sorted = Array.from(sources).sort();

  const lines: string[] = [];
  lines.push("# Audit accuracy delta\n");

  for (const dim of dims) {
    const dimLabel = {
      datetime: "Date / Time",
      occurrence: "Occurrence",
      category: "Category",
      price: "Price",
    }[dim];
    lines.push(`## ${dimLabel}\n`);
    lines.push(`| Source | Baseline | Current | Δ |`);
    lines.push(`|---|---|---|---|`);
    for (const src of sorted) {
      const a = baseline[dim][src];
      const b = current[dim][src];
      if (!a && !b) continue;
      const aPct = a?.accuracyPct ?? null;
      const bPct = b?.accuracyPct ?? null;
      lines.push(`| ${src} | ${fmtPct(aPct)} | ${fmtPct(bPct)} | ${fmtDelta(aPct, bPct)} |`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

async function main() {
  const [, , aArg, bArg] = process.argv;
  if (!aArg || !bArg) {
    console.error("Usage: pnpm tsx scripts/diff-audit-reports.ts <baseline.md> <new.md>");
    console.error("       (filenames resolve under docs/audits/event/ if not absolute)");
    process.exit(1);
  }
  const aPath = resolveReportPath(aArg);
  const bPath = resolveReportPath(bArg);
  console.error(`baseline: ${aPath}`);
  console.error(`current:  ${bPath}\n`);

  const baseline = parseReport(aPath);
  const current = parseReport(bPath);
  const out = diffReports(baseline, current);
  process.stdout.write(out + "\n");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
