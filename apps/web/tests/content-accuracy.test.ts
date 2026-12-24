import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { GET as dataSources } from "@/app/data-sources.txt/route";
import { GET as llms } from "@/app/llms.txt/route";

// Marketing-audit #1: the scrape cadence collapsed to once daily (crons at
// 00:00 + 03:00 + 04:00 SGT), but user-facing copy in several files still
// claimed "every 6 hours". That stale phrase leaks into <meta> descriptions
// and JSON-LD an LLM quotes verbatim. This guard fails if the phrase creeps
// back into any indexed / cited surface.
const SCAN_DIRS = ["app", "components", "messages"];
const SCAN_EXT = /\.(tsx?|json)$/;
const STALE_CADENCE = /every\s+6\s+hours|every\s+six\s+hours|six\s+hours/i;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walk(full));
    } else if (SCAN_EXT.test(entry) && !/\.test\./.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

const files = SCAN_DIRS.flatMap((d) => walk(join(process.cwd(), d)));

describe("content accuracy — scrape cadence (#1)", () => {
  it("scans a non-trivial number of files", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("no user-facing copy claims a 6-hour refresh cadence", () => {
    const offenders = files.filter((f) => STALE_CADENCE.test(readFileSync(f, "utf8")));
    expect(offenders, `stale "every 6 hours" cadence in:\n${offenders.join("\n")}`).toEqual([]);
  });

  it("Dataset JSON-LD source count matches the public 20+ claim, not the stale 15", () => {
    const jsonLd = readFileSync(join(process.cwd(), "components/json-ld.tsx"), "utf8");
    expect(jsonLd).not.toMatch(/15 official sources/);
  });
});

// Both text files said "≥ 99%" long after audits had measured less. A figure we
// publish names its audit, and is the one in that audit's report.
describe("content accuracy — the share of right dates", () => {
  it.each([
    ["llms.txt", llms],
    ["data-sources.txt", dataSources],
  ])("in %s is what the audit it names measured", async (_, get) => {
    const claim =
      /([\d.]+)% of the ([\d,]+) events that could be checked .*?\(audit of (\d{4}-\d{2}-\d{2}), ([\d,]+) events\)/.exec(
        await (await get()).text(),
      );
    expect(claim).not.toBeNull();
    const [, share, checked, day, all] = claim!.map((s) => s.replaceAll(",", ""));

    const report = readFileSync(
      join(process.cwd(), "../../docs/audits/event", `${day}.md`),
      "utf8",
    );
    const measured =
      /^- Date\/time correct: (\d+) \(([\d.]+)% of verifiable\) \| wrong_date: (\d+) \| wrong_time: (\d+)/m.exec(
        report,
      )!;
    const [correct, , wrongDate, wrongTime] = measured.slice(1).map(Number);
    expect(share).toBe(measured[2]);
    expect(Number(checked)).toBe(correct + wrongDate + wrongTime);
    expect(report).toContain(`- Total events: ${all} `);
  });

  it("is not 99% on any page", () => {
    const offenders = files.filter((f) => /99(?:\.\d)?\s?%/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
