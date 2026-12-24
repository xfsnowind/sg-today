/**
 * #608: a run without an extraction report in an AI audit. The audit stored a report
 * with only its own counts for it, which the runs page could not open. And its answer
 * left the run's events out of the total that the page shows before and after it.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as sessionAudit } from "@/app/admin/api/session-audit/route";

const runs = [
  {
    id: "run-1",
    source: "sistic",
    events_found: 12,
    extraction_report: { total: 10, ok: 6, midnight_utc: 4, needs_review: 0, failed_events: [] },
  },
  { id: "run-2", source: "luma", events_found: 10, extraction_report: null },
  // Left by an audit before #608.
  { id: "run-3", source: "nlb", events_found: 5, extraction_report: { ai_resolved: 0 } },
];

const written: string[] = [];
let selected = "";
vi.mock("@/lib/admin/supabase-admin", () => ({
  getAdminSupabase: () => ({
    from: () => ({
      select: (columns: string) => {
        selected = columns;
        return { in: async () => ({ data: runs, error: null }) };
      },
      update: () => ({
        eq: async (_: string, id: string) => {
          written.push(id);
          return { data: null, error: null };
        },
      }),
    }),
  }),
}));
vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: async () => ({ ok: true, email: "admin@example.com" }),
}));

beforeEach(() => void vi.stubEnv("DEEPSEEK_API_KEY", "test-key-not-real"));
afterEach(() => vi.unstubAllEnvs());

it("stores no report for a run without one, and counts its events as the page does", async () => {
  const res = await sessionAudit(
    new Request("https://sgtoday.sg/admin/api/session-audit", {
      method: "POST",
      body: JSON.stringify({ run_ids: runs.map((r) => r.id) }),
    }),
  );

  const body = (await res.json()) as {
    total: number;
    by_source: { source: string; total: number }[];
  };
  expect(selected).toContain("events_found");
  expect(written).toEqual(["run-1"]);
  expect(body.total).toBe(25);
  expect(body.by_source.map((s) => [s.source, s.total])).toEqual([
    ["sistic", 10],
    ["luma", 10],
    ["nlb", 5],
  ]);
});
