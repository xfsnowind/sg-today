import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import AdminCategoryKeywordsPage from "@/app/admin/category-keywords/page";

const mockRules = [
  {
    id: "k1",
    keyword: "world tour",
    category: "music",
    source: "sistic",
    match_scope: "both",
    priority: 5,
    is_active: true,
    auto_generated: false,
    source_event_count: 1,
    last_used_at: null,
    created_at: "2026-04-15T08:00:00Z",
  },
  {
    id: "k2",
    keyword: "toastmasters public speaking",
    category: "workshops",
    source: "meetup",
    match_scope: "both",
    priority: 5,
    is_active: true,
    auto_generated: true,
    source_event_count: 3,
    last_used_at: "2026-05-02T10:00:00Z",
    created_at: "2026-04-30T08:00:00Z",
  },
  {
    id: "k3",
    keyword: "ambiguous",
    category: "others",
    source: "eventbrite",
    match_scope: "both",
    priority: 5,
    is_active: false, // pending review
    auto_generated: true,
    source_event_count: 1,
    last_used_at: null,
    created_at: "2026-05-02T08:00:00Z",
  },
];

// Writes must go through the server route (service role), never this anon
// client — RLS blocks anon writes on category_keywords.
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
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe("/admin/category-keywords page", () => {
  it("renders all keyword rules grouped by source", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("world tour")).toBeInTheDocument();
    });
    expect(screen.getByText("toastmasters public speaking")).toBeInTheDocument();
    expect(screen.getByText("ambiguous")).toBeInTheDocument();
  });

  it("shows split active vs inactive counts in the header", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("world tour")).toBeInTheDocument();
    });
    const text = document.body.textContent ?? "";
    // 3 total = 2 active + 1 inactive
    expect(text).toMatch(/2\s*active/i);
    expect(text).toMatch(/1\s*(?:inactive|pending|needs review)/i);
  });

  it("status filter narrows to inactive rules only", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("world tour")).toBeInTheDocument();
    });

    const statusFilter = screen.getByLabelText(/status|show:/i);
    fireEvent.change(statusFilter, { target: { value: "inactive" } });

    await waitFor(() => {
      expect(screen.queryByText("world tour")).not.toBeInTheDocument();
      expect(screen.queryByText("toastmasters public speaking")).not.toBeInTheDocument();
      expect(screen.getByText("ambiguous")).toBeInTheDocument();
    });
  });

  it("renders 'needs review' badge for inactive auto-generated rules", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("ambiguous")).toBeInTheDocument();
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/(needs review|pending review)/i);
  });

  it("renders the source_event_count for auto-generated rules", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("toastmasters public speaking")).toBeInTheDocument();
    });
    // The rule has source_event_count=3 — should show somewhere visible
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/3\s*(?:events?|samples?|sources?|hits?)/i);
  });

  // `created_at` is how an admin judges whether an anchor is old enough that
  // "never fired" means dead rather than "learned this morning". Without it the
  // 1,506-row list gives no way to tell a stale rule from a fresh one.
  it("renders the created date for every rule", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("world tour")).toBeInTheDocument();
    });
    const text = document.body.textContent ?? "";
    // Locale-formatted, so match on the label plus the year rather than an
    // exact date string.
    expect(text).toMatch(/added[^·]*2026/i);
  });

  it("renders 'never used' when last_used_at is null", async () => {
    // All 1,506 production rows were null because nothing wrote the column;
    // a blank where the telemetry should be reads as "no data available",
    // which is the state that hid the missing writer for months.
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("world tour")).toBeInTheDocument();
    });
    expect(document.body.textContent ?? "").toMatch(/never used/i);
  });

  it("approves a pending rule through the server route, not the anon client", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("ambiguous")).toBeInTheDocument();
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
      table: "category_keywords",
      action: "setActive",
      id: "k3",
      active: true,
    });
  });
});
