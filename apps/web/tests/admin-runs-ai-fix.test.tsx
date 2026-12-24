/**
 * Issue #124, the page half: "Run AI Fix" must say when DeepSeek brought back
 * no answer, and why. It printed only "Processed 2 — 0 resolved", so an outage
 * read as "the AI could not tell", and a 503 with no counts read as
 * "Processed undefined — undefined resolved".
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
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

let fixReply: { ok: boolean; status: number; body: unknown };

vi.mock("@/lib/admin/admin-fetch", () => ({
  adminFetch: (url: string) =>
    Promise.resolve(
      url.startsWith("/admin/api/ai-fix")
        ? { ok: fixReply.ok, status: fixReply.status, json: async () => fixReply.body }
        : {
            ok: true,
            status: 200,
            json: async () => ({ runs: [run], totalDays: 1, scanTruncated: false }),
          },
    ),
}));

beforeEach(() => {
  fixReply = { ok: true, status: 200, body: {} };
});

describe("/admin/runs Run AI Fix when DeepSeek brings back no answer", () => {
  it("counts the unanswered rows apart, with their reason", async () => {
    fixReply.body = {
      processed: 2,
      resolved: 0,
      unavailable: 2,
      results: [
        { id: "e1", status: "unavailable", reason: "http_503" },
        { id: "e2", status: "unavailable", reason: "http_503" },
      ],
    };
    render(<AdminRunsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Run AI Fix" }));

    expect(
      await screen.findByText("AI fix: Processed 2 — 0 resolved, 2 unavailable (http_503)"),
    ).toBeTruthy();
  });

  it("shows the route's message when the run has nothing to ask about", async () => {
    fixReply.body = { processed: 0, resolved: 0, message: "No actionable events" };
    render(<AdminRunsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Run AI Fix" }));

    expect(await screen.findByText("AI fix: No actionable events")).toBeTruthy();
  });

  it("shows the route's error when it refuses to run", async () => {
    fixReply = {
      ok: false,
      status: 503,
      body: { error: "DEEPSEEK_API_KEY is not set, so the AI fix cannot run" },
    };
    render(<AdminRunsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Run AI Fix" }));

    expect(
      await screen.findByText("AI fix: DEEPSEEK_API_KEY is not set, so the AI fix cannot run"),
    ).toBeTruthy();
  });
});
