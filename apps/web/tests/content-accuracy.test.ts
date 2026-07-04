import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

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

describe("content accuracy — scrape cadence (#1)", () => {
  const files = SCAN_DIRS.flatMap((d) => walk(join(process.cwd(), d)));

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
