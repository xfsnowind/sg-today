/**
 * `generate-audit-report.ts` on a merged file in a temporary folder: each
 * verdict has one place in the tables, and the sources add up to the TOTAL row.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "audit-report-"));
const MERGED = join(dir, "audit-merged.json");
vi.mock("../../scripts/audit-paths.js", () => ({
  REPO_ROOT: dir,
  TMP_DIR: dir,
  PATHS: { merged: MERGED },
}));

const event = (source: string, datetime_issue: string | undefined, over = {}) => ({
  title: `${source} ${datetime_issue}`,
  source,
  source_url: null,
  stored_start: "2026-12-19T02:00:00Z",
  is_recurring: false,
  datetime_issue,
  occurrence_issue: "not_recurring",
  category_issue: "category_correct",
  price_issue: "price_correct",
  ...over,
});

const EVENTS = [
  event("gbtb", "correct"),
  event("gbtb", "correct", { price_issue: "not_sure" }),
  event("gbtb", "wrong_date"),
  event("gbtb", "not_sure"),
  event("sistic", "correct", { is_recurring: true, occurrence_issue: "occurrence_correct" }),
  event("sistic", "correct", { is_recurring: true, occurrence_issue: "not_sure" }),
  event("sistic", "wrong_year_off_by_one"),
  event("sistic", "wrong_end_time"),
  event("sistic", "fetch_failed"),
  event("sistic", undefined),
  // No recurring event at this source, so it has no row in the occurrence table.
  event("nlb", "no_source_url", { occurrence_issue: "n/a", category_issue: "category_unsure" }),
  // A recurring event that nobody gave an occurrence verdict, and one that has the wrong one.
  event("onepa", "correct", { is_recurring: true, occurrence_issue: undefined }),
  event("onepa", "correct", { is_recurring: true }),
  event("onepa", "correct", { occurrence_issue: "tbc" }),
  // It does not recur, but the audit missed its sessions.
  event("gbtb", "correct", { occurrence_issue: "occurrence_empty" }),
];

let report: string;

beforeAll(async () => {
  writeFileSync(MERGED, JSON.stringify({ results: EVENTS }));
  vi.spyOn(console, "log").mockImplementation(() => {});
  await import("../../scripts/generate-audit-report.ts");
  const out = join(dir, "docs/audits/event");
  report = readFileSync(join(out, readdirSync(out)[0]), "utf8");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** The accuracy table under a heading, as row name → column → cell. */
function table(heading: string): Record<string, Record<string, string>> {
  const lines = report
    .split(`## ${heading}`)[1]
    .split("\n")
    .filter((l) => l.startsWith("|"));
  const end = lines.findIndex((l) => l.startsWith("| **TOTAL**")) + 1;
  const [header, , ...rows] = lines.slice(0, end).map((l) =>
    l
      .replaceAll("**", "")
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim()),
  );
  return Object.fromEntries(
    rows.map((cells) => [cells[0], Object.fromEntries(header.map((h, i) => [h, cells[i]]))]),
  );
}

describe("generate-audit-report", () => {
  it("counts the wrong dates by the kind of error, and an unknown verdict as unverifiable", () => {
    expect(table("Date/Time Accuracy")).toMatchObject({
      gbtb: {
        Correct: "3",
        "Wrong Date": "1",
        "Wrong Time": "0",
        Unverifiable: "1",
        Accuracy: "75.0%",
      },
      sistic: {
        Correct: "2",
        "Wrong Date": "1",
        "Wrong Time": "1",
        Unverifiable: "1",
        Accuracy: "50.0%",
      },
      TOTAL: {
        Correct: "8",
        "Wrong Date": "2",
        "Wrong Time": "1",
        Unverifiable: "3",
        Accuracy: "72.7%",
      },
    });
  });

  it("counts the sessions of recurring events, and those the audit has a verdict on", () => {
    const { nlb, onepa, gbtb } = table("Occurrence Accuracy");
    expect(nlb).toBeUndefined();
    expect(gbtb).toMatchObject({ Recurring: "1", Empty: "1" });
    expect(onepa).toMatchObject({ Recurring: "2", Unverifiable: "2" });
  });

  it("names a category verdict that it has no column for", () => {
    expect(table("Category Accuracy").nlb).toMatchObject({ Correct: "0", Accuracy: "0.0%" });
    expect(report).toContain("1 event(s) have a category verdict that this report does not know");
    expect(report).toContain("(`category_unsure`)");
  });

  it.each(["Date/Time Accuracy", "Occurrence Accuracy", "Category Accuracy", "Price Accuracy"])(
    "adds the sources up to the TOTAL row: %s",
    (heading) => {
      const { TOTAL, ...sources } = table(heading);
      const { Source: _, Accuracy: __, ...counts } = TOTAL;
      for (const [column, total] of Object.entries(counts)) {
        const sum = Object.values(sources).reduce((n, row) => n + Number(row[column]), 0);
        expect({ [column]: sum }).toEqual({ [column]: Number(total) });
      }
    },
  );

  it("gives every price and every recurring event a column", () => {
    for (const [heading, all] of [
      ["Price Accuracy", "DB Count"],
      ["Occurrence Accuracy", "Recurring"],
    ])
      for (const { Source, Accuracy: _, [all]: events, ...counts } of Object.values(table(heading)))
        expect([Source, Object.values(counts).reduce((n, c) => n + Number(c), 0)]).toEqual([
          Source,
          Number(events),
        ]);
  });

  it("lists each wrong date with its own verdict, and each date nobody verified", () => {
    const section = (from: string, to: string) => report.split(from)[1].split(to)[0];
    const wrong = section("### Date/Time Issues by Source", "### Confirmed");
    expect(wrong).toContain("| sistic wrong_year_off_by_one | wrong_year_off_by_one |");
    expect(wrong).toContain("| sistic wrong_end_time | wrong_end_time |");
    expect(section("### Confirmed Unverifiable Events", "## Occurrence")).toMatch(
      /^ \(4 total\)[^]*\| gbtb not_sure \| gbtb \| not_sure \|[^]*\| nlb no_source_url \| nlb \| no_source_url \|/,
    );
    expect(report).toContain("| wrong_date: 2 | wrong_time: 1 | confirmed unverifiable: 4\n");
  });
});
