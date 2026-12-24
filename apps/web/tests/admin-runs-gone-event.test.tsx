/**
 * Issue #362, the page half: when "Run AI Fix" or "Run AI Audit" reached an
 * event that had since been deleted, the runs page counted it as resolved. It
 * now says the row was skipped because the event no longer exists, and counts
 * it apart from resolved and failed rows.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import AdminRunsPage from "@/app/admin/runs/page";

const STARTED_AT = "2026-08-13T02:00:00+08:00";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams({ session: STARTED_AT }),
}));

const failedEvent = (id: string, title: string) => ({
  id,
  title,
  source_url: null,
  raw_date_text: "Sat 3 Jan 2026, 8pm",
  start_time: null,
  review_status: null,
  issue: "midnight_utc",
});

const report = {
  generated_at: STARTED_AT,
  source: "eventbrite",
  total: 2,
  ok: 0,
  midnight_utc: 2,
  needs_review: 0,
  failed_events: [failedEvent("gone", "Show"), failedEvent("e2", "Gig")],
};

const run = (extraction_report: Record<string, unknown>) => ({
  id: "run-1",
  source: "eventbrite",
  started_at: STARTED_AT,
  finished_at: "2026-08-13T02:05:00+08:00",
  status: "success",
  events_found: 2,
  events_created: 0,
  events_updated: 2,
  error_message: null,
  extraction_report,
});

let runs: unknown[];
let actionReply: unknown;

vi.mock("@/lib/admin/admin-fetch", () => ({
  adminFetch: (url: string) =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: async () =>
        url.startsWith("/admin/api/runs")
          ? { runs, totalDays: 1, scanTruncated: false }
          : actionReply,
    }),
}));

const metric = (label: RegExp) => screen.getByText(label).closest("tr")!;

beforeEach(() => {
  runs = [run(report)];
});

describe("/admin/runs Run AI Fix when an event no longer exists", () => {
  it("counts the row as skipped, apart from the resolved ones", async () => {
    actionReply = {
      processed: 2,
      resolved: 1,
      unavailable: 0,
      write_failed: 0,
      gone: 1,
      results: [
        { id: "gone", status: "gone" },
        { id: "e2", status: "resolved", confidence: 95 },
      ],
    };
    render(<AdminRunsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Run AI Fix" }));

    expect(
      await screen.findByText(
        "AI fix: Processed 2 — 1 resolved, 1 skipped (event no longer exists)",
      ),
    ).toBeTruthy();
  });
});

describe("/admin/runs AI audit when an event no longer exists", () => {
  it("shows the skipped count and labels the row", async () => {
    actionReply = {
      audited_at: "2026-08-13T03:00:00.000Z",
      total: 2,
      by_rules: 0,
      midnight_utc: 2,
      needs_review: 0,
      ai_resolved: 1,
      ai_failed: 0,
      ai_unavailable: 0,
      ai_write_failed: 0,
      ai_gone: 1,
      still_failed: 0,
      skipped: 0,
      by_source: [],
      audit_rows: [
        {
          source: "eventbrite",
          title: "Show",
          source_url: null,
          raw_date_text: "Sat 3 Jan 2026, 8pm",
          issue: "midnight_utc",
          ai_result: "gone",
          extracted_start: null,
          confidence: 95,
        },
      ],
      report_write_errors: [],
    };
    render(<AdminRunsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Run AI Audit" }));

    expect(await screen.findByText("skipped: event no longer exists")).toBeTruthy();
    expect(within(metric(/^Skipped \(event no longer exists\)$/)).getByText("1")).toBeTruthy();
    expect(within(metric(/^AI extraction/)).getByText("1")).toBeTruthy();
  });

  it("still shows the skipped count after a reload, from the stored report", async () => {
    runs = [
      run({
        ...report,
        ai_resolved: 1,
        ai_failed: 0,
        ai_unavailable: 0,
        ai_write_failed: 0,
        ai_gone: 1,
        ai_audited_at: "2026-08-13T03:00:00.000Z",
      }),
    ];
    render(<AdminRunsPage />);
    await screen.findByText(/^Extraction failed$/);

    expect(within(metric(/^Skipped \(event no longer exists\)$/)).getByText("1")).toBeTruthy();
    expect(within(metric(/^AI extraction/)).getByText("1")).toBeTruthy();
  });
});
