/**
 * Issue #103: when /admin/api/runs fails, the runs page says the load failed.
 * "No runs found." is the empty-history message, and a 401, a 500, a network
 * error or a non-JSON error page is not an empty history. adminFetch is mocked,
 * so nothing leaves the process.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import AdminRunsPage from "@/app/admin/runs/page";

let searchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => searchParams,
}));

let reply: () => Promise<Response>;
vi.mock("@/lib/admin/admin-fetch", () => ({ adminFetch: () => reply() }));

const STARTED_AT = "2026-08-13T02:00:00+08:00";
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
  extraction_report: null,
};
const history = async () => Response.json({ runs: [run], totalDays: 1 });
const outage = async () => Response.json({ error: "statement timeout" }, { status: 500 });

beforeEach(() => {
  searchParams = new URLSearchParams();
  reply = async () => Response.json({ runs: [], totalDays: 0 });
});

describe("runs page on a failed load", () => {
  it.each([
    [401, "unauthorized"],
    [500, "canceling statement due to statement timeout"],
  ])("HTTP %i shows the status and the route's error", async (status, error) => {
    reply = async () => Response.json({ error }, { status });
    render(<AdminRunsPage />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(`HTTP ${status}`);
    expect(alert).toHaveTextContent(error);
    expect(screen.queryByText("No runs found.")).not.toBeInTheDocument();
  });

  it("a non-JSON error page shows the status", async () => {
    reply = async () => new Response("<html>Bad gateway</html>", { status: 502 });
    render(<AdminRunsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 502");
    expect(screen.queryByText("No runs found.")).not.toBeInTheDocument();
  });

  it("a network error shows its message", async () => {
    reply = async () => {
      throw new TypeError("Failed to fetch");
    };
    render(<AdminRunsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to fetch");
    expect(screen.queryByText("No runs found.")).not.toBeInTheDocument();
  });

  it("an empty history still reads as empty", async () => {
    render(<AdminRunsPage />);
    expect(await screen.findByText("No runs found.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("runs page when a later load fails", () => {
  it("a failed refresh keeps the runs on screen and shows the error above them", async () => {
    reply = history;
    render(<AdminRunsPage />);
    expect(await screen.findByText(/^1 sources/)).toBeInTheDocument();

    reply = outage;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 500");
    expect(screen.getByText(/^1 sources/)).toBeInTheDocument();
  });

  it("the quiet reload after Run Scraper keeps an open session's detail view", async () => {
    const timers: { cb: () => void; ms?: number }[] = [];
    const realSetTimeout = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      cb: () => void,
      ms?: number,
    ) => {
      if (ms === 5000) {
        timers.push({ cb, ms });
        return 0;
      }
      return realSetTimeout(cb, ms);
    }) as typeof setTimeout);
    try {
      reply = history;
      const { rerender } = render(<AdminRunsPage />);
      expect(await screen.findByText(/^1 sources/)).toBeInTheDocument();

      reply = async () => Response.json({ success: true });
      fireEvent.click(screen.getByRole("button", { name: "Run Scraper" }));
      expect(await screen.findByText("✓ Triggered")).toBeInTheDocument();

      // The admin opens a session before the 5 s reload fires.
      searchParams = new URLSearchParams({ session: STARTED_AT });
      rerender(<AdminRunsPage />);
      expect(screen.getByText(/1 sources ·/)).toBeInTheDocument();

      reply = outage;
      await act(async () => {
        for (const t of timers) t.cb();
      });

      expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 500");
      expect(screen.getByText(/1 sources ·/)).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });

  it("a failed load for a new date range shows no runs from the old range", async () => {
    reply = history;
    render(<AdminRunsPage />);
    expect(await screen.findByText(/^1 sources/)).toBeInTheDocument();

    reply = outage;
    await act(async () => {
      fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-01-01" } });
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 500");
    expect(screen.queryByText(/^1 sources/)).not.toBeInTheDocument();
    expect(screen.queryByText("No runs found.")).not.toBeInTheDocument();
  });
});
