/**
 * A read in pages needs a unique sort key: Postgres keeps no order between two
 * requests for rows that tie, so a row can come twice and another never (#466).
 * The scripts run on import and cannot be called from a test, so this reads the
 * source: every query that pages with `.range(from, …)` also sorts by `id`. A
 * `.range(0, …)` is one request and needs no order.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");

/** Unused scripts, left as they are until the last phase of #69 removes them. */
const FROZEN = new Set([
  "scripts/audit-natgallery.ts",
  "src/scripts/audit-dates.ts",
  "src/scripts/audit-rules.ts",
  "src/scripts/export-events.ts",
]);

function pagedReadsWithoutId(source: string): string[] {
  return [...source.matchAll(/\.range\((?!0,)/g)]
    .map((m) => source.slice(source.lastIndexOf(".from(", m.index), m.index))
    .filter((query) => !/\.order\("id"/.test(query))
    .map((query) => query.slice(0, query.indexOf("\n")));
}

it("every paged read in src/ and scripts/ sorts by id", () => {
  const files = ["src", "scripts"].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts") && !f.includes(".test."))
      .map((f) => join(dir, f))
      .filter((f) => !FROZEN.has(f)),
  );
  const found = files.flatMap((f) =>
    pagedReadsWithoutId(readFileSync(join(ROOT, f), "utf8")).map((q) => `${f}: ${q}`),
  );
  expect(found).toEqual([]);
});

it("the check sees a read that sorts by start_time only", () => {
  const read = (order: string) =>
    `supabase\n  .from("events")\n  .select("*")\n${order}  .range(from, from + 999)`;
  expect(pagedReadsWithoutId(read('  .order("start_time")\n'))).toHaveLength(1);
  expect(pagedReadsWithoutId(read('  .order("start_time")\n  .order("id")\n'))).toEqual([]);
});
