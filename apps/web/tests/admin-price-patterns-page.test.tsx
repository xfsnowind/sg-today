import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import AdminPricePatternsPage from "@/app/admin/price-patterns/page";

const mockRules = [
  {
    id: "p1",
    source: "visitsg",
    pattern_name: "stb_tickets_from",
    regex_pattern: "tickets?\\s+from\\s+\\$\\d+",
    // Arrow-fn shape — the preview must evaluate it in-browser.
    extract_logic:
      "(text) => { const m = text.match(/\\$(\\d+)/); return m ? { min: +m[1], max: +m[1], currency: 'SGD' } : null; }",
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
    // adminFetch() reads the session to attach the Bearer token.
    auth: { getSession: async () => ({ data: { session: { access_token: "test-token" } } }) },
    // The page walks pages via .range() (PostgREST clamps every response at
    // db-max-rows), so the chain must terminate on range(), not order().
    from: () => {
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      builder.select = chain;
      builder.order = chain;
      builder.range = () =>
        Promise.resolve({ data: mockRules, count: mockRules.length, error: null });
      builder.update = mockUpdate;
      builder.delete = mockDelete;
      return builder;
    },
  }),
}));

const originalFetch = global.fetch;

beforeEach(() => {
  vi.clearAllMocks();
  // Only rule-mutation uses fetch now; result preview evaluates in-browser.
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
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
    // M2 (round-4): the preview no longer auto-runs the untrusted extract_logic
    // on render — an admin clicks "Run preview" for a specific rule. Click it,
    // then p1's arrow-fn extract_logic runs in-browser and surfaces the price.
    const runButtons = await screen.findAllByRole("button", { name: /run preview/i });
    fireEvent.click(runButtons[0]);
    await waitFor(() => {
      expect(document.body.textContent ?? "").toMatch(/"min":\s*25/);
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
