/**
 * `/admin/category-keywords` paginates its RENDER, not its fetch.
 *
 * The distinction matters and is easy to collapse by accident:
 *
 *   - the FETCH must stay an exhaustive count-driven walk. That is what
 *     `admin-category-keywords-paging.test.tsx` pins, and it exists because an
 *     un-paged `select("*")` once hid 491 of 1,491 rows *including from the
 *     "N total" counter*, which read like a complete number.
 *   - the RENDER is what these tests pin. Building ~1,500 rule cards at once is
 *     what makes the page slow to open and impossible to scan; an admin looking
 *     for one anchor scrolls past everything else.
 *
 * So pagination here must NOT reintroduce hiding: the header counters, the source
 * filter's option list, and the status filter all keep operating over the FULL
 * row set, and every row stays reachable by walking pages. A pagination control
 * that silently dropped rows from the counter would be the original bug wearing a
 * different hat.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import AdminCategoryKeywordsPage from "@/app/admin/category-keywords/page";

const TOTAL = 250;

function makeRow(i: number) {
  return {
    id: `k${i}`,
    // Index in the keyword so a rendered row proves WHICH row it is.
    keyword: `keyword-${String(i).padStart(3, "0")}`,
    category: "music",
    // Two sources so grouping stays exercised under pagination.
    source: i % 2 === 0 ? "sistic" : "onepa",
    match_scope: "both",
    priority: 5,
    // Row 7 is the only inactive one, so a status filter result is unambiguous.
    is_active: i !== 7,
    auto_generated: true,
    source_event_count: 1,
    last_used_at: null,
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
        Promise.resolve({
          data: ALL_ROWS.slice(from, to + 1),
          count: TOTAL,
          error: null,
        });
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
  render(<AdminCategoryKeywordsPage />);
  await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());
}

/** Every rule keyword currently in the DOM, in document order. */
function renderedKeywords(): string[] {
  return Array.from(document.querySelectorAll("[data-rule-keyword]")).map(
    (el) => el.getAttribute("data-rule-keyword") ?? "",
  );
}

/**
 * The pager is rendered both above and below the list (deliberately — with a full
 * page of cards the bottom one is what's in reach after scanning). Queries must
 * therefore pick one, or `getByRole` is ambiguous.
 */
function nav(name: RegExp): HTMLButtonElement {
  return within(screen.getAllByRole("navigation", { name: "Pagination" })[0]).getByRole("button", {
    name,
  }) as HTMLButtonElement;
}

describe("/admin/category-keywords render pagination", () => {
  it("renders only one page of rules, not all 250", async () => {
    await renderLoaded();

    const shown = renderedKeywords();
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(TOTAL);
    // The first row of the (source, priority) ordering leads page 1.
    expect(screen.getByText("keyword-000")).toBeInTheDocument();
    // A row far down the list must NOT be in the DOM yet — that is the point.
    expect(screen.queryByText("keyword-249")).not.toBeInTheDocument();
  });

  it("still reports the true total across ALL rows, not the rendered page", async () => {
    await renderLoaded();
    // Regression guard against re-creating the 2026-08-10 bug in the UI layer:
    // a counter that follows the visible page reads like a complete number and
    // gives no hint that rows exist beyond it.
    expect(screen.getByText(new RegExp(`${TOTAL} total`))).toBeInTheDocument();
    expect(document.body.textContent ?? "").toMatch(new RegExp(`${TOTAL - 1}\\s*active`));
  });

  it("reaches later rows via the next-page control", async () => {
    await renderLoaded();
    const firstPage = renderedKeywords();

    fireEvent.click(nav(/next/i));

    await waitFor(() => {
      const secondPage = renderedKeywords();
      expect(secondPage.length).toBeGreaterThan(0);
      // Page 2 must be genuinely different content, not a re-render of page 1.
      expect(secondPage).not.toEqual(firstPage);
      expect(secondPage.some((k) => firstPage.includes(k))).toBe(false);
    });
  });

  it("walks every row across pages with no gaps and no repeats", async () => {
    // The load-bearing property: pagination must partition the rows. A stride bug
    // (page*size vs rows-collected — the same class of mistake fetchAllPages guards
    // against) skips rows silently, and an admin cannot delete a rule that never
    // renders on any page.
    await renderLoaded();

    const seen: string[] = [];
    for (let guard = 0; guard < 50; guard++) {
      seen.push(...renderedKeywords());
      const next = nav(/next/i);
      if (next.disabled) break;
      fireEvent.click(next);
      await waitFor(() => expect(renderedKeywords()[0]).not.toBe(seen[seen.length - 1]));
    }

    expect(new Set(seen).size).toBe(TOTAL);
    expect(seen.length).toBe(TOTAL);
  });

  it("disables Previous on the first page and Next on the last", async () => {
    await renderLoaded();
    // Assert on EVERY pager: a disabled state applied to only one of the two
    // would leave a live "Prev" on page 1 that walks to a negative index.
    for (const b of screen.getAllByRole("button", { name: /previous/i })) {
      expect(b).toBeDisabled();
    }
    for (const b of screen.getAllByRole("button", { name: /next/i })) {
      expect(b).not.toBeDisabled();
    }

    // Jump to the end via the last-page control.
    fireEvent.click(nav(/last page/i));

    await waitFor(() => {
      for (const b of screen.getAllByRole("button", { name: /next/i })) {
        expect(b).toBeDisabled();
      }
      for (const b of screen.getAllByRole("button", { name: /previous/i })) {
        expect(b).not.toBeDisabled();
      }
      expect(screen.getByText("keyword-249")).toBeInTheDocument();
    });
  });

  it("announces which page of how many is showing", async () => {
    await renderLoaded();
    // Without this an admin has no idea whether they are looking at 1 of 2 pages
    // or 1 of 13 — i.e. no idea how much is out of view.
    expect(document.body.textContent ?? "").toMatch(/page\s*1\s*(?:of|\/)\s*\d+/i);
  });

  it("returns to page 1 when a filter changes", async () => {
    // Staying on page 9 of an unfiltered list after narrowing to 1 matching row
    // renders an empty page, which reads as "no results" — a filter that looks
    // broken. The row exists; the viewport is just past the end.
    await renderLoaded();

    fireEvent.click(nav(/next/i));
    await waitFor(() =>
      expect(document.body.textContent ?? "").toMatch(/page\s*2\s*(?:of|\/)\s*\d+/i),
    );

    fireEvent.change(screen.getByLabelText(/status/i), { target: { value: "inactive" } });

    await waitFor(() => {
      expect(document.body.textContent ?? "").toMatch(/page\s*1\s*(?:of|\/)\s*\d+/i);
      // Row 7 is the single inactive row and must be visible immediately.
      expect(screen.getByText("keyword-007")).toBeInTheDocument();
    });
  });

  it("paginates the FILTERED set, not the full one", async () => {
    await renderLoaded();

    fireEvent.change(screen.getByLabelText(/status/i), { target: { value: "inactive" } });

    await waitFor(() => {
      expect(renderedKeywords()).toEqual(["keyword-007"]);
      // One matching row fits on one page, so there is nowhere to page to and the
      // control hides itself rather than rendering four dead buttons.
      expect(screen.queryAllByRole("button", { name: /next page/i })).toHaveLength(0);
    });
  });

  it("keeps the source filter offering sources from beyond the current page", async () => {
    // The <option> list is derived from the loaded rows. If it were derived from
    // the RENDERED page instead, filtering to a source would depend on having
    // already scrolled to it — a filter you can only use once you no longer need
    // it. "onepa" rows are odd-indexed, so they exist on page 1 too; assert the
    // option list is complete rather than page-shaped.
    await renderLoaded();

    const sourceFilter = screen.getByLabelText(/source filter/i) as HTMLSelectElement;
    const options = Array.from(sourceFilter.options).map((o) => o.value);
    expect(options).toContain("sistic");
    expect(options).toContain("onepa");
  });

  it("lets the page size be changed", async () => {
    await renderLoaded();
    const perPage = screen.getByLabelText(/per page/i) as HTMLSelectElement;

    const before = renderedKeywords().length;
    fireEvent.change(perPage, { target: { value: "200" } });

    await waitFor(() => expect(renderedKeywords().length).toBeGreaterThan(before));
  });
});
