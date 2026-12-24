/**
 * `/admin/rules` paginates its RENDER, mirroring `/admin/category-keywords`.
 *
 * The fetch stays the exhaustive `fetchAllPages` walk (`readRules` in
 * `app/admin/rule-list-page.tsx`). The table sits at ~244 rows so the walk exits
 * in one round-trip today, and it is there so growth past PostgREST's db-max-rows
 * cap cannot silently hide rules.
 *
 * Render pagination matters more here than the row count suggests: each card
 * mounts a `<RuleResultPreview>` alongside the regex and example input, so the
 * per-row cost is far higher than a keyword row's.
 *
 * As on category-keywords, the header counters and the source-filter <option>
 * list must keep reading the FULL loaded set — a counter that followed the
 * visible page reads like a complete number and re-creates the clamp bug in the
 * UI layer.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import AdminRulesPage from "@/app/admin/rules/page";

const TOTAL = 244;

function makeRow(i: number) {
  return {
    id: `r${i}`,
    // Rows 0..199 are esplanade, 200+ sistic — so the second group only exists
    // past the first rendered page.
    source: i < 200 ? "esplanade" : "sistic",
    pattern_name: `pattern-${String(i).padStart(3, "0")}`,
    regex_pattern: `^(\\d{1,2}) (Jan|Feb) (\\d{4})$`,
    extract_logic: "return null;",
    example_input: "3 Feb 2026",
    priority: 5,
    // Row 11 is the only inactive one, so a status-filter result is unambiguous.
    is_active: i !== 11,
    auto_generated: true,
    created_at: "2026-04-15T08:00:00Z",
  };
}

const ALL_ROWS = Array.from({ length: TOTAL }, (_, i) => makeRow(i));

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: "test-token" } } }) },
    from: () => {
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      builder.select = chain;
      builder.order = chain;
      builder.range = (from: number, to: number) =>
        Promise.resolve({ data: ALL_ROWS.slice(from, to + 1), count: TOTAL, error: null });
      builder.update = vi.fn();
      builder.delete = vi.fn();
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

async function renderLoaded() {
  render(<AdminRulesPage />);
  await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());
}

function renderedRules(): string[] {
  return Array.from(document.querySelectorAll("[data-rule-name]")).map(
    (el) => el.getAttribute("data-rule-name") ?? "",
  );
}

/** The pager renders above and below the list, so queries must pick one. */
function nav(name: RegExp): HTMLButtonElement {
  return within(screen.getAllByRole("navigation", { name: "Pagination" })[0]).getByRole("button", {
    name,
  }) as HTMLButtonElement;
}

describe("/admin/rules render pagination", () => {
  it("renders one page of rules, not all 244", async () => {
    await renderLoaded();
    const shown = renderedRules();
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(TOTAL);
    expect(screen.getByText("pattern-000")).toBeInTheDocument();
    expect(screen.queryByText("pattern-243")).not.toBeInTheDocument();
  });

  it("still reports the true total across ALL rows", async () => {
    await renderLoaded();
    expect(screen.getByText(new RegExp(`${TOTAL} total`))).toBeInTheDocument();
    // 244 rows, one inactive.
    expect(document.body.textContent ?? "").toMatch(/243\s*active/);
  });

  it("walks every rule across pages with no gaps and no repeats", async () => {
    await renderLoaded();
    const seen: string[] = [];
    for (let guard = 0; guard < 50; guard++) {
      seen.push(...renderedRules());
      const next = nav(/next page/i);
      if (next.disabled) break;
      fireEvent.click(next);
      await waitFor(() => expect(renderedRules()[0]).not.toBe(seen[seen.length - 1]));
    }
    expect(new Set(seen).size).toBe(TOTAL);
    expect(seen.length).toBe(TOTAL);
  });

  it("reaches the last rule via the last-page control", async () => {
    await renderLoaded();
    fireEvent.click(nav(/last page/i));
    await waitFor(() => {
      expect(screen.getByText("pattern-243")).toBeInTheDocument();
      expect(nav(/next page/i)).toBeDisabled();
    });
  });

  it("returns to page 1 when a filter changes", async () => {
    await renderLoaded();
    fireEvent.click(nav(/next page/i));
    await waitFor(() => expect(document.body.textContent ?? "").toMatch(/page\s*2\s*of\s*\d+/i));

    fireEvent.change(screen.getByLabelText(/status/i), { target: { value: "inactive" } });

    await waitFor(() => {
      // The single inactive rule must be visible immediately, not on page 2 of a
      // one-page result.
      expect(screen.getByText("pattern-011")).toBeInTheDocument();
    });
  });

  it("keeps the source filter offering sources from beyond the current page", async () => {
    // "sistic" rows all sit at index >= 200, past the first page. A filter built
    // from the rendered page could not offer it.
    await renderLoaded();
    const sourceFilter = screen.getByLabelText(/source filter/i) as HTMLSelectElement;
    expect(Array.from(sourceFilter.options).map((o) => o.value)).toContain("sistic");

    fireEvent.change(sourceFilter, { target: { value: "sistic" } });
    await waitFor(() => expect(screen.getByText("pattern-200")).toBeInTheDocument());
  });

  it("lets the page size be changed", async () => {
    await renderLoaded();
    const before = renderedRules().length;
    fireEvent.change(screen.getByLabelText(/per page/i), { target: { value: "200" } });
    await waitFor(() => expect(renderedRules().length).toBeGreaterThan(before));
  });
});
