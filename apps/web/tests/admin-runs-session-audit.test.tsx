/**
 * Issue #102, the page half: when DeepSeek brings back no answer for a row, the
 * AI audit table says so and why. It used to print "no key" for every such row,
 * which sent the operator to check a key that was set.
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

const run = {
  id: "run-1",
  source: "sistic",
  started_at: STARTED_AT,
  finished_at: "2026-08-13T02:05:00+08:00",
  status: "success",
  events_found: 2,
  events_created: 0,
  events_updated: 2,
  error_message: null,
  extraction_report: {
    generated_at: STARTED_AT,
    source: "sistic",
    total: 2,
    ok: 0,
    midnight_utc: 2,
    needs_review: 0,
    failed_events: [failedEvent("e1", "Show"), failedEvent("e2", "Gig")],
  },
};

const auditRow = (title: string) => ({
  source: "sistic",
  title,
  source_url: null,
  raw_date_text: "Sat 3 Jan 2026, 8pm",
  issue: "midnight_utc",
  extracted_start: null,
});

const auditResult = {
  audited_at: "2026-08-13T03:00:00.000Z",
  total: 2,
  by_rules: 0,
  midnight_utc: 2,
  needs_review: 0,
  ai_resolved: 0,
  ai_failed: 1,
  ai_unavailable: 1,
  still_failed: 1,
  skipped: 0,
  by_source: [
    {
      source: "sistic",
      total: 2,
      by_rules: 0,
      midnight_utc: 2,
      needs_review: 0,
      ai_resolved: 0,
      ai_failed: 1,
    },
  ],
  audit_rows: [
    {
      ...auditRow("Show"),
      ai_result: "unavailable",
      unavailable_reason: "http_503",
      confidence: null,
    },
    { ...auditRow("Gig"), ai_result: "failed", confidence: 30 },
  ],
};

let runs: unknown[] = [run];

vi.mock("@/lib/admin/admin-fetch", () => ({
  adminFetch: (url: string) =>
    Promise.resolve({
      ok: true,
      json: async () =>
        url.startsWith("/admin/api/session-audit")
          ? auditResult
          : { runs, totalDays: 1, scanTruncated: false },
    }),
}));

beforeEach(() => {
  runs = [run];
});

describe("/admin/runs AI audit when DeepSeek brings back no answer", () => {
  it("labels the row unavailable with its reason, and counts it apart from failures", async () => {
    render(<AdminRunsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Run AI Audit" }));

    expect(await screen.findByText("unavailable (http_503)")).toBeTruthy();
    expect(screen.queryByText("no key")).toBeNull();

    const metric = (label: RegExp) => screen.getByText(label).closest("tr")!;
    expect(within(metric(/^AI unavailable/)).getByText("1")).toBeTruthy();
    expect(within(metric(/^Extraction failed$/)).getByText("1")).toBeTruthy();
  });

  it("still shows the unanswered rows after a reload, from the stored report", async () => {
    runs = [
      {
        ...run,
        extraction_report: {
          ...run.extraction_report,
          ai_resolved: 0,
          ai_failed: 1,
          ai_unavailable: 1,
          ai_audited_at: "2026-08-13T03:00:00.000Z",
        },
      },
    ];
    render(<AdminRunsPage />);
    await screen.findByText(/^Extraction failed$/);

    const metric = (label: RegExp) => screen.getByText(label).closest("tr")!;
    expect(within(metric(/^AI unavailable/)).getByText("1")).toBeTruthy();
    expect(within(metric(/^Extraction failed$/)).getByText("1")).toBeTruthy();
  });
});

// Issue #244: since #92 the report's midnight_utc counts rows at SGT midnight
// (isSGTMidnight, 16:00 UTC the day before). UTC midnight is 08:00 SGT.
describe("/admin/runs AI audit date-only row", () => {
  it("names the SGT-midnight instant the date-only count is taken at", async () => {
    runs = [
      {
        ...run,
        extraction_report: { ...run.extraction_report, ai_audited_at: "2026-08-13T03:00:00.000Z" },
      },
    ];
    render(<AdminRunsPage />);

    const label = await screen.findByText(/^Date-only \(/);
    expect(label.textContent).toBe("Date-only (00:00 SGT)");
    expect(within(label.closest("tr")!).getByText("2")).toBeTruthy();
  });
});
