import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Issue #87: list-retry-candidates writes occurrence retry reasons as
// `occ:<issue>`, and Phase 4 (agent-retry-comprehensive) must act on them.
// The four Phase 4 scripts run end to end against an in-memory tmp/ with the
// network stubbed offline. No candidate below needs a probe.
const h = vi.hoisted(() => {
  const files = new Map<string, string>();
  const key = (p: unknown) => String(p).split("/").pop()!;
  const fsMock = async (importOriginal: () => Promise<typeof import("node:fs")>) => {
    const real = await importOriginal();
    return {
      ...real,
      mkdirSync: () => undefined,
      readFileSync: (p: string, enc?: unknown) =>
        files.has(key(p)) ? files.get(key(p))! : real.readFileSync(p, enc as never),
      writeFileSync: (p: string, data: string) => void files.set(key(p), String(data)),
    };
  };
  return { files, fsMock };
});
vi.mock("fs", h.fsMock);
vi.mock("node:fs", h.fsMock);

const row = (over: Record<string, unknown>) => ({
  title: "t",
  stored_start: "2026-12-19T02:00:00Z",
  stored_end: null,
  stored_price_min: null,
  stored_price_max: null,
  stored_currency: "SGD",
  stored_is_free: true,
  is_recurring: true,
  datetime_issue: "correct",
  price_issue: "price_correct",
  category_issue: "category_correct",
  ...over,
});

const session = { date: "2026-12-19", start_time: null, end_time: null };

let retry: { results: Array<{ event_id: string; retry_outcome: Record<string, string> }> };
let report: string;

beforeAll(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  h.files.set(
    "audit-merged.json",
    JSON.stringify({
      results: [
        // classify() path (meetup is never probed). Recurring with no stored
        // sessions: Phase 4 keeps occurrence_empty as a critical gap.
        row({
          event_id: "meetup-empty",
          title: "Meetup Empty",
          source: "meetup",
          source_url: "https://www.meetup.com/x/events/1/",
          stored_occurrences: [],
          occurrence_issue: "occurrence_empty",
        }),
        // classify() path with stored sessions nobody could verify: it
        // stays unverifiable after the retry, so it becomes permanent.
        row({
          event_id: "meetup-unverifiable",
          title: "Meetup Unverifiable",
          source: "meetup",
          source_url: "https://www.meetup.com/x/events/2/",
          stored_occurrences: [session],
          occurrence_issue: "occurrence_unverifiable",
        }),
        // skip-list path: a Facebook URL can never be verified.
        row({
          event_id: "fb-unverifiable",
          title: "Facebook Unverifiable",
          source: "onepa",
          source_url: "https://www.facebook.com/events/123/",
          stored_occurrences: [session],
          occurrence_issue: "occurrence_unverifiable",
        }),
        // Phase 2 judged these occurrence_empty, but the merged row disagrees
        // (stored sessions, or not recurring). A Phase 2 empty verdict is a
        // critical gap, and the retry must not launder it into permanent.
        row({
          event_id: "meetup-empty-disagree",
          title: "Meetup Empty Disagree",
          source: "meetup",
          source_url: "https://www.meetup.com/x/events/3/",
          stored_occurrences: [session],
          occurrence_issue: "occurrence_empty",
        }),
        row({
          event_id: "fb-empty-disagree",
          title: "Facebook Empty Disagree",
          source: "onepa",
          source_url: "https://www.facebook.com/events/456/",
          is_recurring: false,
          stored_occurrences: [],
          occurrence_issue: "occurrence_empty",
        }),
      ],
      unchecked: [],
    }),
  );

  await import("../../scripts/list-retry-candidates.js");
  await import("../../scripts/agent-retry-comprehensive.js");
  await vi.waitFor(() => expect(h.files.has("audit-result-retry.json")).toBe(true));
  retry = JSON.parse(h.files.get("audit-result-retry.json")!);
  await import("../../scripts/merge-retry.js");
  await import("../../scripts/generate-audit-report.js");
  report = [...h.files].find(([name]) => /^\d{4}-\d{2}-\d{2}\.md$/.test(name))![1];
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const outcome = (id: string) => retry.results.find((r) => r.event_id === id)!.retry_outcome;

describe("audit Phase 4 occurrence retry", () => {
  it("re-judges every occurrence candidate list-retry-candidates hands it", () => {
    expect(outcome("meetup-empty").occurrence_issue).toBe("occurrence_empty");
    expect(outcome("meetup-unverifiable").occurrence_issue).toBe("permanently_unverifiable");
    expect(outcome("fb-unverifiable").occurrence_issue).toBe("permanently_unverifiable");
  });

  it("keeps a Phase 2 occurrence_empty verdict critical when the merged row disagrees", () => {
    expect(outcome("meetup-empty-disagree").occurrence_issue).toBe("occurrence_empty");
    expect(outcome("fb-empty-disagree").occurrence_issue).toBe("occurrence_empty");
    const critical = report.split("### Critical: occurrence_empty events")[1].split("\n\n")[2];
    expect(critical).toContain("Meetup Empty Disagree");
    expect(critical).toContain("Facebook Empty Disagree");
  });

  it("counts permanently unverifiable occurrences in the report's occurrence table", () => {
    const table = report.split("## Occurrence Accuracy")[1].split("\n\n")[2].split("\n");
    const cells = (line: string) =>
      line
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim().replace(/\*\*/g, ""));
    const header = cells(table[0]);
    const col = (name: string) => header.indexOf(name);
    expect(col("Permanently Unverifiable")).toBeGreaterThan(-1);

    const bySource = (src: string) => cells(table.find((l) => cells(l)[0] === src)!);
    expect(bySource("meetup")[col("Empty")]).toBe("2");
    expect(bySource("onepa")[col("Empty")]).toBe("1");
    expect(bySource("meetup")[col("Permanently Unverifiable")]).toBe("1");
    expect(bySource("onepa")[col("Permanently Unverifiable")]).toBe("1");
    expect(bySource("TOTAL")[col("Permanently Unverifiable")]).toBe("2");
    expect(bySource("TOTAL")[col("Unverifiable")]).toBe("0");
  });
});
