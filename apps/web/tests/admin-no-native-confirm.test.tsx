/**
 * No admin page may use the native `window.confirm()` / `alert()` for its
 * destructive actions.
 *
 * The native dialog renders "sgtoday.sg says" as browser chrome, cannot be
 * styled, blocks the main thread, and cannot name the row being deleted. A
 * reintroduced `confirm()` would still "work", so nothing else would fail — it
 * would just quietly look broken again. Each page renders over the shared
 * in-memory PostgREST fake with one row, and the tests delete it or flip its
 * Active/Disabled toggle.
 */
import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake");
  return fakeSupabase();
});
vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    ...db.client,
    // adminFetch() reads the session to attach the Bearer token.
    auth: { getSession: async () => ({ data: { session: { access_token: "test-token" } } }) },
  }),
}));

import AdminRulesPage from "@/app/admin/rules/page";
import AdminCategoryKeywordsPage from "@/app/admin/category-keywords/page";
import AdminPricePatternsPage from "@/app/admin/price-patterns/page";

const CREATED = "2026-01-15T08:00:00Z";

const PAGES: Array<{
  page: string;
  Page: ComponentType;
  table: string;
  row: Record<string, unknown>;
  label: string;
  title: string;
  failure: string;
  toggleFailure: string;
}> = [
  {
    page: "app/admin/rules/page.tsx",
    Page: AdminRulesPage,
    table: "date_format_rules",
    row: {
      id: "r1",
      source: "sistic",
      pattern_name: "iso_with_timezone",
      regex_pattern: "\\d{4}-\\d{2}-\\d{2}",
      extract_logic: "return null;",
      example_input: null,
      priority: 10,
      is_active: true,
      auto_generated: false,
      created_at: CREATED,
    },
    label: "iso_with_timezone",
    title: "Delete this rule?",
    failure: "Failed to delete the rule. Please retry.",
    toggleFailure: "Failed to update the rule. Please retry.",
  },
  {
    page: "app/admin/category-keywords/page.tsx",
    Page: AdminCategoryKeywordsPage,
    table: "category_keywords",
    row: {
      id: "k1",
      keyword: "jazz",
      category: "music",
      source: "meetup",
      match_scope: "title",
      priority: 5,
      is_active: true,
      auto_generated: false,
      source_event_count: 3,
      last_used_at: null,
      created_at: CREATED,
    },
    label: "jazz",
    title: "Delete this keyword rule?",
    failure: "Failed to delete the keyword rule. Please retry.",
    toggleFailure: "Failed to update the keyword rule. Please retry.",
  },
  {
    page: "app/admin/price-patterns/page.tsx",
    Page: AdminPricePatternsPage,
    table: "price_patterns",
    row: {
      id: "p1",
      source: "sistic",
      pattern_name: "from_price",
      regex_pattern: "from \\$(\\d+)",
      extract_logic: "return null;",
      example_input: null,
      example_output: null,
      priority: 5,
      is_active: true,
      auto_generated: false,
      match_count: 0,
      last_matched_at: null,
      created_at: CREATED,
    },
    label: "from_price",
    title: "Delete this price pattern?",
    failure: "Failed to delete the price pattern. Please retry.",
    toggleFailure: "Failed to update the price pattern. Please retry.",
  },
];

let confirmSpy: MockInstance<typeof window.confirm>;
let alertSpy: MockInstance<typeof window.alert>;
const fetchMock = vi.fn();

beforeEach(() => {
  // Were a page to call either, `true` would let its delete go ahead unseen.
  confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
  alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(PAGES)("$page", ({ Page, table, row, label, title, failure, toggleFailure }) => {
  async function clickDelete() {
    db.reset({ [table]: [row] });
    render(<Page />);
    await screen.findByText(label);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  }

  it("does not call the native confirm()", async () => {
    await clickDelete();
    expect(screen.getByRole("dialog", { name: title })).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
    // Nothing is deleted until the admin confirms in the dialog.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not call the native alert()", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: "boom" }) });
    await clickDelete();
    const dialog = screen.getByRole("dialog", { name: title });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    // The failure is an inline notice, and the row stays.
    expect(await screen.findByRole("alert")).toHaveTextContent(failure);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("reports a failed Active/Disabled toggle inline, not with the native alert()", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: "boom" }) });
    db.reset({ [table]: [row] });
    render(<Page />);
    await screen.findByText(label);
    fireEvent.click(screen.getByRole("button", { name: "Active" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(toggleFailure);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    // The rule keeps its state.
    expect(screen.getByRole("button", { name: "Active" })).toBeInTheDocument();
  });

  it("uses the in-app ConfirmDialog instead", async () => {
    await clickDelete();
    // The dialog names the row about to go, which the native one could not.
    const dialog = screen.getByRole("dialog", { name: title });
    expect(within(dialog).getByText(label)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByText(label)).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/admin/api/rule-mutation");
    expect(JSON.parse(init.body)).toEqual({ table, action: "delete", id: row.id });
  });
});
