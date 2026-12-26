/**
 * #608: which report a source's card shows, which run "Run AI Fix" asks for, and
 * what the refresh after "Run Scraper" loads.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import AdminRunsPage from "@/app/admin/runs/page";

const STARTED_AT = "2026-08-13T02:00:00+08:00";
let session: string | null;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(session ? { session } : {}),
}));

const report = {
  generated_at: STARTED_AT,
  source: "sistic",
  total: 1,
  ok: 0,
  midnight_utc: 1,
  needs_review: 0,
  failed_events: [
    {
      id: "e1",
      title: "Show of the older run",
      source_url: null,
      raw_date_text: "Sat 3 Jan 2026, 8pm",
      start_time: null,
      review_status: null,
      issue: "midnight_utc",
    },
  ],
};
const run = (id: string, started_at: string, extraction_report: unknown) => ({
  id,
  source: "sistic",
  started_at,
  finished_at: null,
  status: "success",
  events_found: 1,
  events_created: 0,
  events_updated: 1,
  error_message: null,
  extraction_report,
});

let runs: ReturnType<typeof run>[];
let requests: { url: string; body?: string }[];
/** Holds back the answer to the runs request that it is given. */
let answerLate: (url: string) => Promise<void> | undefined;
vi.mock("@/lib/admin/admin-fetch", () => ({
  adminFetch: async (url: string, init?: { body?: string }) => {
    requests.push({ url, body: init?.body });
    if (url.startsWith("/admin/api/runs")) {
      await answerLate(url);
      return Response.json({ runs, totalDays: 20, scanTruncated: false });
    }
    return Response.json({ processed: 1, resolved: 1, results: [] });
  },
}));

beforeEach(() => {
  requests = [];
  answerLate = () => undefined;
  session = STARTED_AT;
});
afterEach(() => vi.useRealTimers());

describe("/admin/runs, the reports of a session", () => {
  it("opens the card of a run whose report has only what an AI audit wrote", async () => {
    runs = [run("run-1", STARTED_AT, { ai_resolved: 0, ai_audited_at: STARTED_AT })];
    render(<AdminRunsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /details/ }));

    expect(screen.getByText(/No extraction report/)).toBeInTheDocument();
  });

  it("fixes the run whose report the card shows, not a later one without a report", async () => {
    runs = [
      run("run-older", STARTED_AT, report),
      run("run-newer", "2026-08-13T02:10:00+08:00", null),
    ];
    render(<AdminRunsPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Run AI Fix" }));

    await screen.findByText(/Processed 1/);
    const fix = requests.find((r) => r.url === "/admin/api/ai-fix");
    expect(JSON.parse(fix!.body!)).toEqual({ run_id: "run-older" });
  });
});

describe("/admin/runs, a scrape in which the report of one source is missing (#699)", () => {
  const reported = run("run-1", STARTED_AT, { ...report, total: 100, ok: 95, midnight_utc: 5 });
  const unread = {
    ...run("run-2", "2026-08-13T02:01:00+08:00", null),
    source: "eventbrite",
    events_found: 300,
  };

  it("counts its events, but not as events that the rules could not read, in the list", async () => {
    session = null;
    runs = [reported, unread];
    render(<AdminRunsPage />);

    expect(await screen.findByText("400 events")).toBeInTheDocument();
    expect(screen.getByText("95%")).toBeInTheDocument();
  });

  it("shows the same rate on the page of that scrape", async () => {
    runs = [reported, unread];
    render(<AdminRunsPage />);

    expect(await screen.findByText("95% extracted")).toBeInTheDocument();
  });

  it("shows the same rate in the audit report, beside the count of all events", async () => {
    const audit = { ai_audited_at: STARTED_AT, ai_resolved: 0, ai_failed: 5 };
    const stored = { ...report, ...audit, total: 100, ok: 95, midnight_utc: 5 };
    runs = [run("run-1", STARTED_AT, stored), unread];
    render(<AdminRunsPage />);

    const cells = async (label: string) =>
      within((await screen.findByText(label)).closest("tr")!)
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
    expect(await cells("Total events audited")).toEqual(["Total events audited", "400", "100%"]);
    expect(await cells("Extracted by rule chain")).toEqual([
      "Extracted by rule chain",
      "95",
      "95%",
    ]);
  });
});

describe("/admin/runs, the refresh after Run Scraper", () => {
  it("loads the page on screen, not the one that was on screen at the click", async () => {
    session = null;
    runs = [run("run-1", STARTED_AT, null)];
    render(<AdminRunsPage />);
    const trigger = await screen.findByRole("button", { name: "Run Scraper" });

    vi.useFakeTimers();
    await act(async () => void fireEvent.click(trigger));
    await act(
      async () => void fireEvent.click(screen.getAllByRole("button", { name: /next/i })[0]),
    );
    requests = [];
    await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));

    const pages = requests.map((r) =>
      new URL(r.url, "https://sgtoday.sg").searchParams.get("page"),
    );
    expect(pages).toEqual(["1"]);
  });
});

describe("/admin/runs, an answer that comes after the page was turned", () => {
  const pageOf = (url: string) => new URL(url, "https://sgtoday.sg").searchParams.get("page");

  it.each([
    ["an answer", () => undefined],
    [
      "a failure",
      () => {
        throw new Error("connection lost");
      },
    ],
  ])("keeps the page on screen for %s", async (_, late) => {
    session = null;
    runs = [run("run-1", STARTED_AT, null)];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve)).then(late);
    render(<AdminRunsPage />);
    await screen.findByRole("button", { name: "Run Scraper" });
    const next = () => screen.getAllByRole("button", { name: /next/i })[0];

    answerLate = (url) => (pageOf(url) === "1" ? held : undefined);
    await act(async () => void fireEvent.click(next()));
    runs = [{ ...run("run-2", STARTED_AT, null), source: "page-three" }];
    await act(async () => void fireEvent.click(next()));
    const shown = document.body.textContent;
    expect(shown).toContain("Page 3");

    runs = [run("run-1", "2026-08-01T02:00:00+08:00", null)];
    await act(async () => release());

    expect(document.body.textContent).toBe(shown);
  });
});

describe("/admin/runs, which read ends Refreshing…", () => {
  /** Holds back the answer to every request from now on. Answers them one by one, by number. */
  function hold() {
    const releases: (() => void)[] = [];
    answerLate = () => new Promise((resolve) => releases.push(resolve));
    return (n: number) => act(async () => releases[n]());
  }
  const refresh = () => screen.getByRole("button", { name: /^Refresh/ });
  const next = () =>
    act(async () => void fireEvent.click(screen.getAllByRole("button", { name: /next/i })[0]));
  const openList = async () => {
    session = null;
    runs = [run("run-1", STARTED_AT, null)];
    render(<AdminRunsPage />);
    await screen.findByRole("button", { name: "Refresh" });
  };

  it("goes on for the page on screen when the answer to an earlier one comes", async () => {
    await openList();
    const answer = hold();
    await next();
    await next();

    await answer(0);
    expect(refresh()).toHaveTextContent("Refreshing…");
    expect(refresh()).toBeDisabled();

    await answer(1);
    expect(refresh()).toHaveTextContent(/^Refresh$/);
    expect(refresh()).toBeEnabled();
  });

  it("ends when the dates became unusable while the runs were read", async () => {
    await openList();
    const answer = hold();
    const type = (label: RegExp, value: string) =>
      act(async () => void fireEvent.change(screen.getByLabelText(label), { target: { value } }));
    await type(/^from$/i, "2026-08-01");
    await type(/^to$/i, "0002-08-12");
    expect(refresh()).toHaveTextContent("Refreshing…");

    await answer(0);
    expect(refresh()).toHaveTextContent(/^Refresh$/);
  });

  it("keeps the runs of the refresh after Run Scraper when an earlier read is answered last", async () => {
    await openList();
    vi.useFakeTimers();
    await act(
      async () => void fireEvent.click(screen.getByRole("button", { name: "Run Scraper" })),
    );
    const answer = hold();
    await next();
    await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));

    runs = [{ ...run("run-2", STARTED_AT, null), source: "after-the-trigger" }];
    await answer(1);
    const shown = document.body.textContent;
    runs = [run("run-1", "2026-08-01T02:00:00+08:00", null)];
    await answer(0);
    expect(document.body.textContent).toBe(shown);
  });
});
