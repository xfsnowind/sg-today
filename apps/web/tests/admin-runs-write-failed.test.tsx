/**
 * Issue #287, the page half: when "Run AI Fix" or "Run AI Audit" could not
 * write an event, the runs page says so and names the error. It used to show
 * those rows as resolved, so the operator read "N resolved" for events that
 * never changed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import AdminRunsPage from "@/app/admin/runs/page";

const STARTED_AT = "2026-08-13T02:00:00+08:00";
const DENIED = "permission denied for table events";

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
  source: "sistic",
  total: 2,
  ok: 0,
  midnight_utc: 2,
  needs_review: 0,
  failed_events: [failedEvent("e1", "Show"), failedEvent("e2", "Gig")],
};

const run = (extraction_report: Record<string, unknown>) => ({
  id: "run-1",
  source: "sistic",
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

describe("/admin/runs Run AI Fix when an event write fails", () => {
  it("counts the row apart from the resolved ones, with the error", async () => {
    actionReply = {
      processed: 2,
      resolved: 1,
      unavailable: 0,
      write_failed: 1,
      results: [
        { id: "e1", status: "write_failed", error: DENIED },
        { id: "e2", status: "resolved", confidence: 95 },
      ],
    };
    render(<AdminRunsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Run AI Fix" }));

    expect(
      await screen.findByText(`AI fix: Processed 2 — 1 resolved, 1 write failed (${DENIED})`),
    ).toBeTruthy();
  });
});

describe("/admin/runs AI audit when an event write fails", () => {
  it("shows the write-failed count, labels the row, and says when a report was not stored", async () => {
    actionReply = {
      audited_at: "2026-08-13T03:00:00.000Z",
      total: 2,
      by_rules: 0,
      midnight_utc: 2,
      needs_review: 0,
      ai_resolved: 1,
      ai_failed: 0,
      ai_unavailable: 0,
      ai_write_failed: 1,
      still_failed: 0,
      skipped: 0,
      by_source: [],
      audit_rows: [
        {
          source: "sistic",
          title: "Show",
          source_url: null,
          raw_date_text: "Sat 3 Jan 2026, 8pm",
          issue: "midnight_utc",
          ai_result: "write_failed",
          write_error: DENIED,
          extracted_start: null,
          confidence: 95,
        },
      ],
      report_write_errors: [
        { source: "sistic", error: "permission denied for table scraper_runs" },
      ],
    };
    render(<AdminRunsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Run AI Audit" }));

    expect(await screen.findByText(`write failed (${DENIED})`)).toBeTruthy();
    expect(within(metric(/^Write failed/)).getByText("1")).toBeTruthy();
    expect(within(metric(/^AI extraction/)).getByText("1")).toBeTruthy();
    expect(
      screen.getByText("Audit not stored for sistic: permission denied for table scraper_runs"),
    ).toBeTruthy();
  });

  it("still shows the write-failed count after a reload, from the stored report", async () => {
    runs = [
      run({
        ...report,
        ai_resolved: 0,
        ai_failed: 0,
        ai_unavailable: 1,
        ai_write_failed: 1,
        ai_audited_at: "2026-08-13T03:00:00.000Z",
      }),
    ];
    render(<AdminRunsPage />);
    await screen.findByText(/^Extraction failed$/);

    expect(within(metric(/^Write failed/)).getByText("1")).toBeTruthy();
    expect(within(metric(/^AI extraction/)).getByText("0")).toBeTruthy();
  });
});
