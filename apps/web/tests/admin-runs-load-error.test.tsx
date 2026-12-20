/**
 * Issue #103: when /admin/api/runs fails, the runs page says the load failed.
 * "No runs found." is the empty-history message, and a 401, a 500, a network
 * error or a non-JSON error page is not an empty history. adminFetch is mocked,
 * so nothing leaves the process.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import AdminRunsPage from "@/app/admin/runs/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

let reply: () => Promise<Response>;
vi.mock("@/lib/admin-fetch", () => ({ adminFetch: () => reply() }));

beforeEach(() => {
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
