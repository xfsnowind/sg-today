/**
 * Issue #256: /admin/category-keywords, /admin/rules and /admin/price-patterns
 * say when their rule read fails.
 *
 * supabase-js does not throw on a failed read. It resolves
 * `{ data: null, count: null, error }`, and a page that drops `error` reads that
 * as an empty page, which ends the walk. A failed first page then rendered as an
 * empty table ("0 total", "No … yet"), and a failed later page as a complete
 * list of the rows read so far. Supabase is mocked, so nothing leaves the
 * process.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType } from "react";
import AdminCategoryKeywordsPage from "@/app/admin/category-keywords/page";
import AdminRulesPage from "@/app/admin/rules/page";
import AdminPricePatternsPage from "@/app/admin/price-patterns/page";

// The mock answers at most CLAMP rows a request, as PostgREST's db-max-rows
// does, so TOTAL rows take two requests and the second one is a later page.
const TOTAL = 5;
const CLAMP = 3;

// One row carrying every column the three pages read.
const ROWS = Array.from({ length: TOTAL }, (_, i) => ({
  id: `row-${i}`,
  source: "sistic",
  keyword: `rule-${i}`,
  pattern_name: `rule-${i}`,
  category: "music",
  match_scope: "title",
  regex_pattern: "\\d{4}",
  extract_logic: "return null;",
  example_input: null,
  example_output: null,
  priority: 5,
  is_active: true,
  auto_generated: false,
  source_event_count: 0,
  last_used_at: null,
  match_count: 0,
  last_matched_at: null,
  created_at: "2026-04-15T08:00:00Z",
}));

// What postgrest-js resolves for an HTTP error: a plain object, not an Error.
const READ_ERROR = {
  message: "canceling statement due to statement timeout",
  details: null,
  hint: null,
  code: "57014",
};

// What postgrest-js resolves for a 502/503 whose body is empty: it uses the body
// as the message, so the message is "".
const EMPTY_BODY_ERROR = { message: "", details: null, hint: null, code: "" };

// The `from` offset whose request fails, or null when every request succeeds.
let failFrom: number | null = null;
let readError: { message: string } = READ_ERROR;

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    from: () => {
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.order = () => builder;
      builder.range = (from: number, to: number) =>
        Promise.resolve(
          from === failFrom
            ? { data: null, count: null, error: readError, status: 503 }
            : {
                data: ROWS.slice(from, Math.min(to + 1, from + CLAMP)),
                count: TOTAL,
                error: null,
                status: 200,
              },
        );
      return builder;
    },
  }),
}));

let sendChange: () => Promise<Response>;
vi.mock("@/lib/admin/admin-fetch", () => ({ mutateRule: () => sendChange() }));

const PAGES: Array<{ name: string; Page: ComponentType; emptyText: string }> = [
  {
    name: "/admin/category-keywords",
    Page: AdminCategoryKeywordsPage,
    emptyText: "No category keywords yet",
  },
  { name: "/admin/rules", Page: AdminRulesPage, emptyText: "No rules yet" },
  {
    name: "/admin/price-patterns",
    Page: AdminPricePatternsPage,
    emptyText: "No price patterns yet",
  },
];

beforeEach(() => {
  failFrom = null;
  readError = READ_ERROR;
});

async function renderLoaded(Page: ComponentType) {
  render(<Page />);
  await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());
}

describe.each(PAGES)("$name rule read (#256)", ({ Page, emptyText }) => {
  it("lists every rule across both requests, with no error", async () => {
    await renderLoaded(Page);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(`${TOTAL} total`, { exact: false })).toBeInTheDocument();
    for (const row of ROWS) expect(screen.getByText(row.keyword)).toBeInTheDocument();
  });

  it("says the read failed when the first page fails, not that there are no rules", async () => {
    failFrom = 0;
    await renderLoaded(Page);
    expect(screen.getByRole("alert")).toHaveTextContent(READ_ERROR.message);
    expect(screen.queryByText(emptyText)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d+ total/);
  });

  it("says the read failed when a later page fails, and shows no partial list", async () => {
    failFrom = CLAMP;
    await renderLoaded(Page);
    expect(screen.getByRole("alert")).toHaveTextContent(READ_ERROR.message);
    for (const row of ROWS) expect(screen.queryByText(row.keyword)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d+ total/);
  });

  it("says the read failed when the error message is empty, naming the HTTP status", async () => {
    failFrom = 0;
    readError = EMPTY_BODY_ERROR;
    await renderLoaded(Page);
    expect(screen.getByRole("alert")).toHaveTextContent("HTTP 503");
    expect(screen.queryByText(emptyText)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d+ total/);
  });
});

/** #609: without a connection `fetch` throws, and nothing said that the rule was not changed. */
describe.each(PAGES)("$name without a connection", ({ Page }) => {
  beforeEach(() => {
    sendChange = async () => {
      throw new TypeError("Failed to fetch");
    };
  });

  it("says that a rule was not switched off, and leaves it on", async () => {
    await renderLoaded(Page);

    fireEvent.click(screen.getAllByRole("button", { name: "Active" })[0]);

    expect(await screen.findByRole("alert")).toHaveTextContent(/^Failed to update the .*retry/);
    expect(screen.getAllByRole("button", { name: "Active" })).toHaveLength(TOTAL);
  });

  it("says that a rule was not deleted, and keeps it in the list", async () => {
    await renderLoaded(Page);

    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/^Failed to delete the .*retry/);
    expect(screen.getByText("rule-0")).toBeInTheDocument();
  });
});

describe.each(PAGES)("$name with no rule that matches the filters", ({ Page, emptyText }) => {
  it("does not say that there are no rules (#609)", async () => {
    await renderLoaded(Page);

    fireEvent.change(screen.getByLabelText("Status filter"), { target: { value: "inactive" } });

    expect(screen.queryByText(emptyText)).not.toBeInTheDocument();
    expect(screen.getByText(/^No .* match the filters$/)).toBeInTheDocument();
  });
});
