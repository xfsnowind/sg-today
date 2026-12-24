/**
 * The whole markup of /admin/runs in each of its states, and every request it
 * sends. Only the network, the session and the clock are stand-ins.
 *
 * The recordings are in __snapshots__. A change that moves code around leaves
 * them as they are.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ExtractionReport, FailedEvent, ScraperRun } from "@sg-today/types";
import AdminRunsPage from "@/app/admin/runs/page";
import type {
  AiFixResponse,
  AuditRow,
  RunsResponse,
  SessionAuditResponse,
} from "@/lib/admin/contracts";

vi.mock("next/navigation", async () => ({
  ...(await import("./helpers/next-navigation")),
  useRouter: () => ({ replace: (url: string) => window.history.replaceState(null, "", url) }),
}));

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: "admin-token" } } }) },
  }),
}));

const NOW = "2026-08-13T04:30:00.000Z";

// ── The network ──────────────────────────────────────────────────────────────

type Reply = () => Response | Promise<Response>;
let replies: Record<"runs" | "ai-fix" | "session-audit" | "trigger", Reply>;
let requests: string[];

const json =
  (body: unknown, status = 200): Reply =>
  () =>
    Response.json(body, { status });
const never: Reply = () => new Promise<Response>(() => {});
const offline: Reply = () => Promise.reject(new TypeError("Failed to fetch"));
const errorPage: Reply = () => new Response("<html>Bad gateway</html>", { status: 502 });
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** A reply that comes when `arrive` is called. */
function held(reply: Reply) {
  let arrive = () => {};
  const here = new Promise<void>((resolve) => (arrive = resolve));
  return { reply: () => here.then(reply), arrive: () => (arrive(), settle()) };
}

function fakeFetch(url: string, init: RequestInit = {}) {
  const headers = Object.entries(init.headers ?? {}).map(([name, value]) => `${name}: ${value}`);
  requests.push([init.method ?? "GET", url, ...headers, init.body].filter(Boolean).join(" | "));
  const route = url.replace("/admin/api/", "").split("?")[0] as keyof typeof replies;
  return Promise.resolve().then(replies[route]);
}

// ── Runs ─────────────────────────────────────────────────────────────────────

const failed = (id: string, issue: FailedEvent["issue"], rest: Partial<FailedEvent> = {}) => ({
  id,
  title: `Event ${id} with a title that is longer than the forty-eight letters shown`,
  source_url: `https://example.com/${id}`,
  raw_date_text: "Sat 3 Jan 2026, 8pm",
  start_time: null,
  review_status: null,
  issue,
  ...rest,
});

const report = (
  source: string,
  [ok, midnight_utc, needs_review]: [number, number, number],
  rest: Partial<ExtractionReport> = {},
): ExtractionReport => ({
  generated_at: NOW,
  source,
  total: ok + midnight_utc + needs_review,
  ok,
  midnight_utc,
  needs_review,
  failed_events: [],
  ...rest,
});

const run = (
  source: string,
  started_at: string,
  finished_at: string | null,
  rest: Partial<ScraperRun> = {},
): ScraperRun => ({
  id: `${source}@${started_at.slice(5, 16)}`,
  source,
  started_at,
  finished_at,
  events_found: 10,
  events_created: 2,
  events_updated: 8,
  status: "success",
  error_message: null,
  extraction_report: null,
  ...rest,
});

/** 13 Aug, 03:00 SGT: a source that ran twice, a failed one, a running one and a clean one. */
const MIXED = "2026-08-12T19:00:00.120+00:00";
const mixedRuns = (audit: Partial<ExtractionReport> = {}) => [
  run("gbtb", "2026-08-12T19:12:00+00:00", null, {
    status: "running",
    events_found: 0,
    events_created: 0,
    events_updated: 0,
  }),
  run("sistic", "2026-08-12T19:10:00+00:00", "2026-08-12T19:11:05+00:00", {
    extraction_report: report("sistic", [5, 2, 1], {
      failed_events: [
        failed("e1", "midnight_utc"),
        failed("e2", "needs_review", { source_url: null, raw_date_text: null, title: "Gig" }),
        failed("e3", "no_time_in_source"),
      ],
      ...audit,
    }),
  }),
  run("eventbrite", "2026-08-12T19:05:00+00:00", "2026-08-12T19:05:42+00:00", {
    status: "failed",
    events_found: 3,
    events_created: 0,
    events_updated: 0,
    error_message: "HTTP 403\n  at fetchListing",
  }),
  run("visitsg", "2026-08-12T19:02:00+00:00", "2026-08-12T19:04:00+00:00", {
    extraction_report: report("visitsg", [4, 0, 0]),
  }),
  run("sistic", MIXED, "2026-08-12T19:01:00+00:00", {
    status: "failed",
    extraction_report: report("sistic", [1, 0, 0]),
  }),
];

/** Newest first, as the route answers. The last two started exactly 30 minutes apart. */
const history = () => [
  run("nparks", "2026-08-13T04:00:00+00:00", "2026-08-13T04:00:30+00:00"),
  ...mixedRuns(),
  run("nlb", "2026-08-11T19:00:00+00:00", "2026-08-11T19:03:00+00:00", {
    extraction_report: report("nlb", [6, 0, 0]),
  }),
  run("nlb", "2026-08-11T18:30:00+00:00", "2026-08-11T18:30:09+00:00", {
    extraction_report: report("nlb", [0, 0, 0]),
  }),
];

const answer = (runs: ScraperRun[], rest: Partial<RunsResponse> = {}): RunsResponse => ({
  runs,
  totalDays: 2,
  page: 0,
  pageSize: 7,
  pageCount: 1,
  from: null,
  to: null,
  scanTruncated: false,
  ...rest,
});

// ── Audit ────────────────────────────────────────────────────────────────────

const audited = (title: string, rest: Partial<AuditRow>) =>
  ({
    source: "sistic",
    title,
    source_url: null,
    raw_date_text: "Sat 3 Jan 2026, 8pm",
    issue: "midnight_utc",
    extracted_start: null,
    confidence: 30,
    ...rest,
  }) as AuditRow;

const audit: SessionAuditResponse = {
  audited_at: "2026-08-13T04:31:00.000Z",
  total: 13,
  by_rules: 10,
  midnight_utc: 2,
  needs_review: 1,
  ai_resolved: 1,
  ai_failed: 1,
  still_failed: 1,
  ai_unavailable: 1,
  ai_write_failed: 1,
  ai_gone: 1,
  ai_skipped_confirmed: 0,
  skipped: 4,
  by_source: [
    {
      source: "sistic",
      total: 9,
      by_rules: 6,
      midnight_utc: 2,
      needs_review: 1,
      ai_resolved: 1,
      ai_failed: 1,
    },
    {
      source: "visitsg",
      total: 4,
      by_rules: 4,
      midnight_utc: 0,
      needs_review: 0,
      ai_resolved: 0,
      ai_failed: 0,
    },
  ],
  audit_rows: [
    audited("Show with a title that is longer than the forty letters shown", {
      ai_result: "resolved",
      source_url: "https://example.com/show",
      extracted_start: "2026-01-03T20:00:00+08:00",
      confidence: 95,
    }),
    audited("Gig", { ai_result: "failed", raw_date_text: null }),
    audited("Play", { ai_result: "gone", confidence: null }),
    audited("Fair", {
      ai_result: "unavailable",
      unavailable_reason: "http_503",
      confidence: null,
    }),
    audited("Tour", { ai_result: "write_failed", write_error: "permission denied" }),
  ],
  report_write_errors: [{ source: "sistic", error: "statement timeout" }],
};

const STORED = {
  ai_resolved: 1,
  ai_failed: 2,
  ai_unavailable: 3,
  ai_write_failed: 4,
  ai_gone: 5,
  ai_audited_at: "2026-08-13T04:20:00.000Z",
};

// ── The page ─────────────────────────────────────────────────────────────────

/** One tag a line, so that a changed recording shows which tag changed. */
const lines = (html: string) => html.replaceAll("><", ">\n<");

/** Lets the replies that are due arrive and the page render them. */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done));
  });

/** Opens the page at an address and returns the recorder of its markup. */
async function open(search = "") {
  window.history.replaceState(null, "", `/admin/runs${search}`);
  const { container } = render(<AdminRunsPage />);
  await settle();
  return () => lines(container.innerHTML);
}
const openSession = (key = MIXED) => open(`?session=${encodeURIComponent(key)}`);

const button = (name: string, nth = 0) => screen.getAllByRole("button", { name })[nth];
async function click(name: string, nth = 0) {
  fireEvent.click(button(name, nth));
  await settle();
}
async function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
  await settle();
}

const RUNS = "GET | /admin/api/runs?page=0&pageSize=7 | authorization: Bearer admin-token";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date(NOW) });
  vi.stubGlobal("fetch", fakeFetch);
  requests = [];
  replies = {
    runs: json(answer(history())),
    "ai-fix": never,
    "session-audit": never,
    trigger: never,
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the list", () => {
  it("while it loads", async () => {
    replies.runs = never;
    const markup = await open();
    expect(markup()).toMatchSnapshot();
    expect(requests).toEqual([RUNS]);
  });

  it("after a failed load", async () => {
    replies.runs = json({ error: "statement timeout" }, 500);
    const markup = await open();
    expect(markup()).toMatchSnapshot();
    expect(requests).toEqual([RUNS]);
  });

  it("with no runs", async () => {
    replies.runs = json(answer([], { totalDays: 0 }));
    const markup = await open();
    expect(markup()).toMatchSnapshot();
    expect(requests).toEqual([RUNS]);
  });

  it("with several sessions on two days", async () => {
    const markup = await open();
    expect(markup()).toMatchSnapshot();
    expect(requests).toEqual([RUNS]);
  });

  it("shows the list when the session in the address is not on the page", async () => {
    const list = (await open())();
    cleanup();
    expect((await openSession("2026-01-01T00:00:00+00:00"))()).toBe(list);
  });

  it("on page 2, then with a date filter and another page size", async () => {
    replies.runs = json(answer(history(), { totalDays: 20, scanTruncated: true }));
    const markup = await open();
    await click("Next page");
    expect(markup()).toMatchSnapshot("page 2");

    replies.runs = json(answer(history().slice(-2), { totalDays: 1 }));
    await change("From", "2026-08-12");
    await change("To", "2026-08-12");
    expect(markup()).toMatchSnapshot("one day");

    await change("To", "2026-08-01");
    expect(screen.getByRole("status").outerHTML).toMatchSnapshot("inverted range");
    await click("Clear date range");
    await change("Days per page", "30");

    const query = (q: string) => RUNS.replace("page=0&pageSize=7", q);
    expect(requests).toEqual([
      RUNS,
      query("page=1&pageSize=7"),
      query("page=0&pageSize=7&from=2026-08-12"),
      query("page=0&pageSize=7&from=2026-08-12&to=2026-08-12"),
      RUNS,
      query("page=0&pageSize=30"),
    ]);
  });

  it("while it refreshes, and when that fails", async () => {
    const markup = await open();
    const list = markup();
    replies.runs = never;
    await click("Refresh");
    expect(button("Refreshing…").outerHTML).toMatchSnapshot("refreshing");
    expect(requests).toEqual([RUNS, RUNS]);

    cleanup();
    replies.runs = json(answer(history()));
    const again = await open();
    replies.runs = offline;
    await click("Refresh");
    const alert = screen.getByRole("alert");
    expect(alert.outerHTML).toMatchSnapshot("failed refresh");
    alert.remove();
    expect(again()).toBe(list);
  });
});

describe("Run Scraper", () => {
  const TRIGGER = "POST | /admin/api/trigger | authorization: Bearer admin-token";
  const corner = () => screen.getByRole("button", { name: /Run Scraper|Trigger|Failed/ });

  it("asks for a run, reloads the list after 5 seconds and is ready again after 12", async () => {
    let started = (_: Response) => {};
    replies.trigger = () => new Promise<Response>((resolve) => (started = resolve));
    await open();
    expect(corner().parentElement!.outerHTML).toMatchSnapshot("idle");
    await click("Run Scraper");
    expect(corner().parentElement!.outerHTML).toMatchSnapshot("triggering");
    started(Response.json({ success: true }));
    await settle();
    expect(corner().parentElement!.outerHTML).toMatchSnapshot("triggered");
    expect(requests).toEqual([RUNS, TRIGGER]);

    await later(5_000);
    expect(requests).toEqual([RUNS, TRIGGER, RUNS]);
    await later(7_000);
    expect(corner().textContent).toBe("Run Scraper");
  });

  it.each([
    ["a refusal", json({ error: "GitHub API error: 422" }, 502)],
    ["a refusal without a reason", json({}, 500)],
    ["no connection", offline],
    ["an error page", errorPage],
  ])("shows %s for 8 seconds", async (_, reply) => {
    replies.trigger = reply;
    await open();
    await click("Run Scraper");
    expect(corner().parentElement!.outerHTML).toMatchSnapshot();
    await later(8_000);
    expect(corner().textContent).toBe("Run Scraper");
  });

  it("takes no click until it is ready again, and keeps the reason until the next one", async () => {
    replies.trigger = json({ error: "GitHub API error: 422" }, 502);
    await open();
    await click("Run Scraper");
    await later(7_999);
    await click("Failed");
    expect(requests).toEqual([RUNS, TRIGGER]);

    await later(1);
    expect(corner()).toBeEnabled();
    expect(corner().parentElement!.textContent).toBe("Run ScraperGitHub API error: 422");
    replies.trigger = never;
    await click("Run Scraper");
    expect(corner().parentElement!.textContent).toBe("Triggering…");
    expect(requests).toEqual([RUNS, TRIGGER, TRIGGER]);
  });
});

describe("a session", () => {
  it("opens from the list and goes back to it", async () => {
    const markup = await open();
    const list = markup();
    fireEvent.click(screen.getByText("5 sources").closest("button")!);
    await settle();
    expect(window.location.search).toBe(`?session=${encodeURIComponent(MIXED)}`);
    const detail = markup();
    expect(detail).toMatchSnapshot();

    await click("← Back");
    expect(window.location.search).toBe("");
    expect(markup()).toBe(list);
    expect(requests).toEqual([RUNS]);
  });

  it("with a live audit answer", async () => {
    let answered = (_: Response) => {};
    replies["session-audit"] = () => new Promise<Response>((resolve) => (answered = resolve));
    const markup = await openSession();
    await click("Run AI Audit");
    expect(button("Running AI Audit…").parentElement!.outerHTML).toMatchSnapshot("running");
    answered(Response.json(audit));
    await settle();
    expect(markup()).toMatchSnapshot("done");
    expect(requests).toEqual([
      RUNS,
      "POST | /admin/api/session-audit | Content-Type: application/json | authorization: Bearer admin-token | " +
        JSON.stringify({
          run_ids: [
            "eventbrite@08-12T19:05",
            "gbtb@08-12T19:12",
            "sistic@08-12T19:00",
            "sistic@08-12T19:10",
            "visitsg@08-12T19:02",
          ],
        }),
    ]);
  });

  it("with a live audit answer that has nothing to list", async () => {
    replies["session-audit"] = json({
      ...audit,
      ai_unavailable: 0,
      ai_write_failed: 0,
      ai_gone: 0,
      by_source: [],
      audit_rows: [],
      report_write_errors: [],
    });
    await openSession();
    await click("Run AI Audit");
    const table = screen.getByText("AI Audit Report").closest(".mb-6")!;
    expect(lines(table.outerHTML)).toMatchSnapshot();
  });

  it("says nothing of skipped events when none were, and shows a confidence of 0", async () => {
    const [row] = audit.audit_rows;
    replies["session-audit"] = json({
      ...audit,
      skipped: 0,
      audit_rows: [{ ...row, title: "Unsure", confidence: 0 }],
    });
    await openSession();
    await click("Run AI Audit");
    expect(screen.getByText(/^Event detail/).textContent).toBe("Event detail — 1 processed");
    expect(screen.getByText("Unsure").closest("tr")!.lastElementChild!.textContent).toBe("0%");
  });

  it("with a stored audit", async () => {
    replies.runs = json(answer(mixedRuns(STORED)));
    const markup = await openSession();
    expect(markup()).toMatchSnapshot("stored");

    replies["session-audit"] = json(audit);
    await click("Re-run AI Audit");
    expect(markup()).toMatchSnapshot("audited again");
  });

  it("with a stored audit of no events", async () => {
    replies.runs = json(
      answer([
        run("nlb", MIXED, "2026-08-12T19:00:09+00:00", {
          extraction_report: report("nlb", [0, 0, 0], { ai_audited_at: STORED.ai_audited_at }),
        }),
      ]),
    );
    const markup = await openSession();
    expect(markup()).toMatchSnapshot();
  });

  it.each([
    ["a refusal", json({ error: "DEEPSEEK_API_KEY is not set" }, 503)],
    ["a refusal without a reason", json({}, 500)],
    ["no connection", offline],
    ["an error page", errorPage],
  ])("shows %s of the audit, and keeps the stored one", async (_, reply) => {
    replies.runs = json(answer(mixedRuns(STORED)));
    replies["session-audit"] = reply;
    const markup = await openSession();
    const before = markup().split("AI Audit Report")[1];
    await click("Re-run AI Audit");
    expect(button("Re-run AI Audit").parentElement!.outerHTML).toMatchSnapshot();
    expect(markup().split("AI Audit Report")[1]).toBe(before);
  });

  it("keeps the report of the last audit while another runs and when it fails", async () => {
    replies["session-audit"] = json(audit);
    const markup = await openSession();
    await click("Run AI Audit");
    const report = markup().split("AI Audit Report")[1];

    const second = held(json({ error: "DEEPSEEK_API_KEY is not set" }, 503));
    replies["session-audit"] = second.reply;
    await click("✓ Audit complete");
    expect(button("Running AI Audit…")).toBeDisabled();
    expect(markup().split("AI Audit Report")[1]).toBe(report);

    await second.arrive();
    expect(button("Run AI Audit").parentElement!.textContent).toBe(
      "Run AI AuditDEEPSEEK_API_KEY is not set",
    );
    expect(markup().split("AI Audit Report")[1]).toBe(report);

    replies["session-audit"] = never;
    await click("Run AI Audit");
    expect(button("Running AI Audit…").parentElement!.textContent).toBe("Running AI Audit…");
  });
});

describe("a run card", () => {
  const card = (source: string) =>
    screen.getAllByText(source).at(-1)!.closest<HTMLElement>(".overflow-hidden")!;

  it.each(["eventbrite", "gbtb", "sistic", "visitsg"])("open: %s", async (source) => {
    await openSession();
    const details = [...card(source).querySelectorAll("button")].at(-1)!;
    const shut = card(source).outerHTML;
    fireEvent.click(details);
    expect(lines(card(source).outerHTML)).toMatchSnapshot();
    fireEvent.click(details);
    expect(card(source).outerHTML).toBe(shut);
  });

  it("stays open, with the answer of its AI fix, while the session is audited", async () => {
    replies["ai-fix"] = json({ processed: 0, resolved: 0, message: "No actionable events" });
    replies["session-audit"] = json(audit);
    await openSession();
    await click("Run AI Fix");
    fireEvent.click([...card("sistic").querySelectorAll("button")].at(-1)!);
    const open = card("sistic").outerHTML;
    expect(open).toContain("▲");
    expect(open).toContain("No actionable events");
    await click("Run AI Audit");
    expect(screen.getByText("AI Audit Report")).toBeInTheDocument();
    expect(card("sistic").outerHTML).toBe(open);
  });

  const fixed: AiFixResponse = {
    processed: 7,
    resolved: 1,
    unavailable: 2,
    write_failed: 2,
    gone: 1,
    skipped_confirmed: 0,
    results: [
      { id: "e1", status: "resolved", confidence: 95 },
      { id: "e2", status: "failed", confidence: 10 },
      { id: "e3", status: "unavailable", reason: "http_503" },
      { id: "e4", status: "unavailable", reason: "truncated" },
      { id: "e5", status: "write_failed", error: "permission denied" },
      { id: "e6", status: "write_failed", error: "permission denied" },
      { id: "e7", status: "gone" },
    ],
  };

  it.each([
    ["mixed outcomes", json(fixed)],
    [
      "resolved rows only",
      json({
        ...fixed,
        unavailable: 0,
        write_failed: 0,
        gone: 0,
        results: fixed.results.slice(0, 2),
      }),
    ],
    ["nothing to ask", json({ processed: 0, resolved: 0, message: "No actionable events" })],
    ["a refusal", json({ error: "Run not found" }, 404)],
    ["a refusal without a reason", json({}, 500)],
    ["no connection", offline],
    ["an error page", errorPage],
  ])("Run AI Fix with %s", async (_, reply) => {
    const fix = held(reply);
    replies["ai-fix"] = fix.reply;
    await openSession();
    const shut = card("sistic").outerHTML;
    await click("Run AI Fix");
    expect(button("Running AI…")).toBeDisabled();
    await fix.arrive();

    const line = screen.getByText(/^AI fix:/);
    expect(line.outerHTML).toMatchSnapshot();
    line.remove();
    expect(card("sistic").outerHTML).toBe(shut);
    expect(requests).toEqual([
      RUNS,
      'POST | /admin/api/ai-fix | Content-Type: application/json | authorization: Bearer admin-token | {"run_id":"sistic@08-12T19:10"}',
    ]);
  });

  it("drops its last answer when it runs again", async () => {
    replies["ai-fix"] = json({ error: "Run not found" }, 404);
    await openSession();
    await click("Run AI Fix");
    replies["ai-fix"] = never;
    await click("Run AI Fix");
    expect(button("Running AI…")).toBeDisabled();
    expect(screen.queryByText(/^AI fix:/)).toBeNull();
  });

  it("is ready again while another button still waits for its answer", async () => {
    const fix = held(json(fixed));
    replies["ai-fix"] = fix.reply;
    await openSession();
    await click("Run AI Audit");
    await click("Run AI Fix");
    await fix.arrive();
    expect(button("Run AI Fix")).toBeEnabled();
    expect(screen.getByText(/^AI fix: Processed 7/)).toBeInTheDocument();
    expect(button("Running AI Audit…")).toBeDisabled();
  });
});
