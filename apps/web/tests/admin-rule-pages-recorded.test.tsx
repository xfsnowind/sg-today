/**
 * What an operator sees on the three learned-rule pages, and what each page
 * asks the network for: /admin/rules, /admin/price-patterns and
 * /admin/category-keywords, recorded in every state a click can reach.
 *
 * The real pages run with the real supabase-js. Only the network is a stub. A
 * snapshot holds one line per element with all its attributes, and its text in
 * quotes. After a click, a part that looks as it did when the page
 * loaded is given by name only: "loads > rows" has it in full.
 *
 * The pages differ from one another in small ways on purpose (names, badges,
 * the pager, a data attribute). A change here is a change the operator sees.
 */
import type { ComponentType } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import AdminCategoryKeywordsPage from "@/app/admin/category-keywords/page";
import AdminPricePatternsPage from "@/app/admin/price-patterns/page";
import AdminRulesPage from "@/app/admin/rules/page";

const SUPABASE = "https://test-project.supabase.co";
type Row = Record<string, unknown>;

// ── The network ──────────────────────────────────────────────────────────────

let rows: Row[];
/** PostgREST's db-max-rows. */
let maxRows: number;
/** Answers every read instead of the rows. */
let readFailure: { status: number; body: unknown } | "down" | null;
let answerMutation: () => Promise<Response> | Response;
let sent: string[];

async function network(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const url = decodeURIComponent(String(input)).replace(`${SUPABASE}/rest/v1/`, "db/");
  const shown = ["authorization", "content-type", "prefer"].flatMap((name) =>
    headers.has(name) ? [`${name}: ${headers.get(name)}`] : [],
  );
  sent.push(
    [`${init.method ?? "GET"} ${url}`, ...shown, ...(init.body ? [init.body] : [])].join(" | "),
  );

  if (url === "/admin/api/rule-mutation") return answerMutation();
  if (!url.startsWith("db/")) throw new Error(`unexpected request ${url}`);
  if (readFailure === "down") throw new TypeError("fetch failed");
  if (readFailure) {
    return new Response(JSON.stringify(readFailure.body), { status: readFailure.status });
  }
  const query = new URL(String(input)).searchParams;
  const from = Number(query.get("offset"));
  const page = rows.slice(from, from + Math.min(Number(query.get("limit")), maxRows));
  return Response.json(page, {
    headers: { "content-range": `${from}-${from + page.length - 1}/${rows.length}` },
  });
}

// ── The recording ────────────────────────────────────────────────────────────

/** The outlines of the elements that a later screen may give by name. */
let known: Set<string>;
const remember = (selector: string) => {
  known = new Set(Array.from(document.querySelectorAll(selector), (el) => outline(el)));
};

/** The name of the rule whose card this is. */
const ruleOf = (el: Element) =>
  el.classList.contains("rounded-xl") ? el.querySelector(".font-medium")!.textContent! : undefined;

/** One line for an element, then its children one step further in. */
function outline(el: Element, indent = "", elide = false): string {
  const attributes = Array.from(el.attributes, ({ name, value }) =>
    // useId counts every component the file has mounted so far.
    name === "id" || name === "aria-labelledby" ? ` ${name}` : ` ${name}="${value}"`,
  ).sort();
  const value = el instanceof HTMLSelectElement ? ` (value: ${el.value})` : "";
  const line = `${indent}<${el.localName}${attributes.join("")}>${value}`;
  if (el.children.length === 0) return `${line} ${JSON.stringify(el.textContent)}`;

  const inner: string[] = [];
  let text = "";
  let same: string[] = [];
  const flush = () => {
    if (text) inner.push(`${indent}  ${JSON.stringify(text)}`);
    if (same.length > 0) inner.push(`${indent}  = as before: ${same.join(", ")}`);
    text = "";
    same = [];
  };
  for (const node of el.childNodes) {
    if (!(node instanceof Element)) {
      if (same.length > 0) flush();
      text += node.textContent;
    } else if (elide && node.children.length > 0 && known.has(outline(node))) {
      if (text) flush();
      same.push(ruleOf(node) ?? `${node.localName} "${node.textContent!.slice(0, 24)}…"`);
    } else {
      flush();
      inner.push(outline(node, `${indent}  `, elide));
    }
  }
  flush();
  return [line, ...inner].join("\n");
}

/** The whole page as it is now, and where the focus is. */
function screenNow() {
  const focus = document.activeElement!;
  const around = focus.closest(".rounded-xl");
  const at = focus === document.body ? "nowhere" : outline(focus);
  return `\n${outline(document.body, "", true)}\nfocus: ${at}${around ? ` of ${ruleOf(around)}` : ""}\n`;
}

/** Print the text as it is, without quotes around it or escapes inside. */
expect.addSnapshotSerializer({
  test: (value) => typeof value === "string" && value.startsWith("\n<body"),
  serialize: (value) => value,
});

// ── The pages and their rows ─────────────────────────────────────────────────

const LONG_EXAMPLE = `Every Saturday until ${"the very last day of the season, ".repeat(3)}8pm`;

/** Active or not, learned or not: a card looks different in each case. */
const STATES = {
  on: { is_active: true, auto_generated: false },
  learned: { is_active: true, auto_generated: true },
  pending: { is_active: false, auto_generated: true },
  off: { is_active: false, auto_generated: false },
};
type State = keyof typeof STATES;

const base = (id: string, source: string | null, state: State, priority: number) => ({
  id,
  source,
  priority,
  created_at: "2026-04-15T08:00:00Z",
  ...STATES[state],
});

const regexRule = (
  id: string,
  source: string,
  state: State,
  priority: number,
  example_input: string | null,
) => ({
  ...base(id, source, state, priority),
  pattern_name: `name-${id}`,
  regex_pattern: "\\d{4}",
  extract_logic: "const m = text.match(/\\d{4}/); return { year: m[0] };",
  example_input,
  example_output: null,
});

const pricePattern = (...args: [...Parameters<typeof regexRule>, number, string | null]) => {
  const [id, source, state, priority, example, match_count, last_matched_at] = args;
  return { ...regexRule(id, source, state, priority, example), match_count, last_matched_at };
};

const keyword = (
  id: string,
  source: string | null,
  state: State,
  priority: number,
  match_scope: string,
  source_event_count: number,
  last_used_at: string | null,
) => ({
  ...base(id, source, state, priority),
  keyword: `name-${id}`,
  category: "music",
  match_scope,
  source_event_count,
  last_used_at,
});

const USED = "2026-05-02T10:00:00Z";

interface PageCase {
  path: string;
  Page: ComponentType;
  rows: Row[];
  /** One plain row for a long list. */
  plain: (id: string, state: State) => Row;
  paged: "with a pager" | "without a pager";
}

// In each list the source "stb" has only a pending rule.
const PAGES: PageCase[] = [
  {
    path: "/admin/rules",
    Page: AdminRulesPage,
    rows: [
      regexRule("a", "esplanade", "on", 10, "3 Feb 2026"),
      regexRule("b", "esplanade", "pending", 5, LONG_EXAMPLE),
      regexRule("c", "sistic", "learned", 5, "in 2026"),
      regexRule("d", "sistic", "off", 0, null),
      regexRule("e", "stb", "pending", 5, ""),
    ],
    plain: (id, state) => regexRule(id, "sistic", state, 5, null),
    paged: "with a pager",
  },
  {
    path: "/admin/price-patterns",
    Page: AdminPricePatternsPage,
    rows: [
      pricePattern("a", "mandai", "on", 10, "From $2026", 12, USED),
      pricePattern("b", "mandai", "pending", 5, LONG_EXAMPLE, 0, null),
      pricePattern("c", "sistic", "learned", 5, "in 2026", 1, USED),
      pricePattern("d", "sistic", "off", 0, null, 0, null),
      pricePattern("e", "stb", "pending", 5, "", 0, null),
    ],
    plain: (id, state) => pricePattern(id, "sistic", state, 5, null, 0, null),
    paged: "without a pager",
  },
  {
    path: "/admin/category-keywords",
    Page: AdminCategoryKeywordsPage,
    rows: [
      keyword("a", "meetup", "on", 10, "title", 1, null),
      keyword("b", "meetup", "pending", 5, "description", 0, null),
      keyword("e", "stb", "pending", 5, "both", 2, null),
      // `order=source` puts NULL last.
      keyword("c", null, "learned", 5, "both", 3, USED),
      keyword("d", null, "off", 0, "both", 1, USED),
    ],
    plain: (id, state) => keyword(id, "meetup", state, 5, "both", 1, null),
    paged: "with a pager",
  },
];

// ── Driving a page ───────────────────────────────────────────────────────────

async function open(Page: ComponentType) {
  render(<Page />);
  await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());
}

/** As a mouse does: the button takes focus, then it is clicked. */
function press(name: string, scope: HTMLElement = document.body) {
  const button = within(scope).getAllByRole("button", { name })[0];
  button.focus();
  fireEvent.click(button);
}
const card = (name: string) => screen.getByText(name).closest<HTMLElement>(".rounded-xl")!;
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** Let a pending answer land. */
const settle = () => act(async () => new Promise((done) => setTimeout(done)));

beforeAll(() => {
  // The client is made once and keeps the fetch and the settings it was made with.
  vi.stubGlobal("fetch", network);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  localStorage.setItem(
    "sb-test-project-auth-token",
    JSON.stringify({
      access_token: "admin-token",
      refresh_token: "refresh-token",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: 4102444800,
      user: { id: "u1", aud: "authenticated", email: "owner@example.com" },
    }),
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
});

beforeEach(() => {
  maxRows = 1000;
  readFailure = null;
  answerMutation = () => Response.json({ ok: true });
  sent = [];
  known = new Set();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  // The machine's own language and time zone decide what this prints.
  vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (this: Date, ...args) {
    return `[local date of ${this.toISOString()}${args.length ? JSON.stringify(args) : ""}]`;
  });
});

afterEach(() => {
  // React reports a missing key or a bad attribute here.
  expect(console.error).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe.each(PAGES)("$path", ({ Page, rows: pageRows, plain, paged }) => {
  beforeEach(() => {
    rows = pageRows;
  });

  it("loads", async () => {
    render(<Page />);
    expect(screenNow()).toMatchSnapshot("loading");
    await screen.findByText("name-a");
    expect(screenNow()).toMatchSnapshot("rows");
    expect(sent).toMatchSnapshot("requests");
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("has no rows", async () => {
    rows = [];
    await open(Page);
    expect(screenNow()).toMatchSnapshot();
  });

  it("fails to read", async () => {
    readFailure = { status: 503, body: { message: "canceling statement due to timeout" } };
    await open(Page);
    expect(screenNow()).toMatchSnapshot("the database answers with an error");
    expect(sent).toHaveLength(1);
  });

  it("has no connection", async () => {
    readFailure = "down";
    await open(Page);
    expect(screen.getByRole("alert").textContent).toMatchSnapshot();
  });

  it("reads a table larger than one answer, and warns when it gives up", async () => {
    maxRows = 3;
    await open(Page);
    expect(screen.getByText("name-e")).toBeInTheDocument();
    expect(sent).toMatchSnapshot("requests for five rows, three to an answer");

    sent.length = 0;
    maxRows = 1;
    rows = Array.from({ length: 21 }, (_, i) => plain(`many-${i}`, "on"));
    await open(Page);
    expect(sent).toHaveLength(20);
    expect(vi.mocked(console.warn).mock.calls).toMatchSnapshot("warnings");
  });

  it("filters", async () => {
    await open(Page);
    remember("*");
    choose("Status filter", "active");
    expect(screenNow()).toMatchSnapshot("active only");
    choose("Status filter", "inactive");
    expect(screenNow()).toMatchSnapshot("inactive only");
    choose("Source filter", "stb");
    expect(screenNow()).toMatchSnapshot("inactive only, from stb");
    choose("Status filter", "active");
    expect(screenNow()).toMatchSnapshot("active only, from stb: nothing left");
    choose("Status filter", "all");
    choose("Source filter", String(pageRows[3].source ?? "(any)"));
    expect(screenNow()).toMatchSnapshot("from the source of name-c and name-d");
    expect(sent).toHaveLength(1);
  });

  it("switches a rule on and off", async () => {
    await open(Page);
    remember("*");
    press("Approve", card("name-b"));
    expect(screenNow()).toMatchSnapshot("approved, no answer yet");
    await settle();
    expect(screenNow()).toMatchSnapshot("approved");
    press("Active", card("name-a"));
    await settle();
    press("Disabled", card("name-d"));
    await settle();
    expect(screenNow()).toMatchSnapshot("name-a off, name-d on");
    expect(sent.slice(1)).toMatchSnapshot("requests");
  });

  it("deletes a rule after asking", async () => {
    await open(Page);
    remember("*");
    press("Delete", card("name-c"));
    expect(screenNow()).toMatchSnapshot("asking");
    press("Cancel", screen.getByRole("dialog"));
    expect(screenNow()).toMatchSnapshot("declined");
    expect(sent).toHaveLength(1);

    press("Delete", card("name-c"));
    press("Delete", screen.getByRole("dialog"));
    expect(screenNow()).toMatchSnapshot("agreed, no answer yet");
    await settle();
    expect(screenNow()).toMatchSnapshot("deleted");
    expect(sent.slice(1)).toMatchSnapshot("requests");
  });

  it("says when a change fails, until the notice is dismissed", async () => {
    answerMutation = () => Response.json({ error: "boom" }, { status: 500 });
    await open(Page);
    remember("*");
    press("Active", card("name-a"));
    await settle();
    expect(screenNow()).toMatchSnapshot("the switch failed");

    press("Delete", card("name-a"));
    press("Delete", screen.getByRole("dialog"));
    await settle();
    expect(screenNow()).toMatchSnapshot("the delete failed");

    // A change that works leaves the notice of the last failure.
    answerMutation = () => Response.json({ ok: true });
    press("Active", card("name-a"));
    await settle();
    expect(screenNow()).toMatchSnapshot("the next switch worked");

    press("Dismiss");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it(`shows a long list ${paged}`, async () => {
    rows = Array.from({ length: 52 }, (_, i) => plain(String(i), i % 26 === 25 ? "off" : "on"));
    await open(Page);
    remember(".rounded-xl");
    expect(screenNow()).toMatchSnapshot("loaded");
    remember("*");
    if (paged === "without a pager") {
      expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
      return;
    }

    const perPage = screen.getByLabelText(/per page/).getAttribute("aria-label")!;
    press("Next page");
    expect(screenNow()).toMatchSnapshot("page 2");
    choose("Status filter", "active");
    expect(screenNow()).toMatchSnapshot("page 2, then active only");
    choose("Status filter", "all");
    expect(screen.getByText("name-0")).toBeInTheDocument();
    press("Last page");
    choose("Source filter", String(rows[0].source));
    expect(screenNow()).toMatchSnapshot("page 2, then from the one source");
    press("Next page");
    choose(perPage, "100");
    expect(screenNow()).toMatchSnapshot("page 2, then 100 to a page");
    choose(perPage, "50");
    expect(screenNow()).toMatchSnapshot("50 to a page again");

    // The rows of page 2 go, and page 1 takes its place.
    press("Next page");
    for (const name of ["name-50", "name-51"]) {
      press("Delete", card(name));
      press("Delete", screen.getByRole("dialog"));
      await settle();
    }
    expect(screenNow()).toMatchSnapshot("page 2, then its rows deleted");
  });
});

describe.each(PAGES.slice(0, 2))("$path", ({ Page, rows: pageRows }) => {
  it("keeps a preview result when its rule is switched off", async () => {
    rows = pageRows;
    await open(Page);
    remember("*");
    press("Run preview", card("name-c"));
    await within(card("name-c")).findByText("Result:");
    press("Active", card("name-c"));
    await settle();
    expect(screenNow()).toMatchSnapshot();
  });
});
