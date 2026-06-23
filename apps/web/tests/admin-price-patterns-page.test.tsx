import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import AdminPricePatternsPage from "@/app/admin/price-patterns/page";

const mockRules = [
  {
    id: "p1",
    source: "visitsg",
    pattern_name: "stb_tickets_from",
    regex_pattern: "tickets?\\s+from\\s+\\$\\d+",
    extract_logic: "return null;",
    example_input: "Tickets from $25",
    example_output: { min: 25, max: 25, currency: "SGD" },
    priority: 5,
    is_active: true,
    auto_generated: false,
    match_count: 12,
    last_matched_at: "2026-05-02T10:00:00Z",
    created_at: "2026-04-15T08:00:00Z",
  },
  {
    id: "p2",
    source: "mandai",
    pattern_name: "per_pax",
    regex_pattern: "\\$\\d+ per pax",
    extract_logic: "return null;",
    example_input: "$25 per pax",
    example_output: null,
    priority: 5,
    is_active: false, // pending review
    auto_generated: true,
    match_count: 0,
    last_matched_at: null,
    created_at: "2026-05-02T08:00:00Z",
  },
];

// Writes must go through the server route (service role), never this anon
// client — RLS blocks anon writes on price_patterns.
const mockUpdate = vi.fn();
const mockDelete = vi.fn();

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    from: () => ({
      select: () => ({
        order: () => ({
          order: () => Promise.resolve({ data: mockRules, error: null }),
        }),
      }),
      update: mockUpdate,
      delete: mockDelete,
    }),
  }),
}));

const originalFetch = global.fetch;

function routedFetch(url: string) {
  if (typeof url === "string" && url.includes("rule-evaluate")) {
    return Promise.resolve({
      ok: true,
      json: async () => ({ result: { min: 25, max: 25, currency: "SGD" }, matched: true }),
    });
  }
  return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  global.fetch = vi.fn((url: string) => routedFetch(url)) as unknown as typeof fetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe("/admin/price-patterns page", () => {
  it("renders all patterns grouped by source", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("stb_tickets_from")).toBeInTheDocument();
    });
    expect(screen.getByText("per_pax")).toBeInTheDocument();
  });

  it("shows split active vs inactive counts in the header", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("stb_tickets_from")).toBeInTheDocument();
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/1\s*active/i);
    expect(text).toMatch(/1\s*(?:inactive|pending|needs review)/i);
  });

  it("status filter narrows to inactive rules", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("stb_tickets_from")).toBeInTheDocument();
    });

    const statusFilter = screen.getByLabelText(/status|show:/i);
    fireEvent.change(statusFilter, { target: { value: "inactive" } });

    await waitFor(() => {
      expect(screen.queryByText("stb_tickets_from")).not.toBeInTheDocument();
      expect(screen.getByText("per_pax")).toBeInTheDocument();
    });
  });

  it("shows 'needs review' badge on auto-generated inactive rules", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("per_pax")).toBeInTheDocument();
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/(needs review|pending review)/i);
  });

  it("displays match_count and example_input", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("stb_tickets_from")).toBeInTheDocument();
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/12\s*(?:hits?|matches?|fired)/i);
    expect(text).toContain("Tickets from $25");
  });

  it("shows the pattern's evaluated result against its example_input", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("stb_tickets_from")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/admin/api/rule-evaluate",
        expect.objectContaining({ method: "POST" }),
      );
    });
    await waitFor(() => {
      const text = document.body.textContent ?? "";
      expect(text).toMatch(/"min":\s*25/);
    });
  });

  it("approves a pending pattern through the server route, not the anon client", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("per_pax")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /approve/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/admin/api/rule-mutation",
        expect.objectContaining({ method: "POST" }),
      );
    });
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();

    const call = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0] === "/admin/api/rule-mutation",
    )!;
    const sent = JSON.parse((call[1] as RequestInit).body as string);
    expect(sent).toMatchObject({
      table: "price_patterns",
      action: "setActive",
      id: "p2",
      active: true,
    });
  });
});
