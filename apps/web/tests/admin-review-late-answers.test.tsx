/**
 * Issue #654, /admin/review: an answer that comes after the filter or the page
 * has changed was shown as the current one.
 *   - A slow read of the first filter replaced the list and the total of the
 *     filter that was lit.
 *   - Slow dates of page 1 replaced those of page 2, whose recurring events
 *     then said "recurring, no occurrences yet".
 *   - Every recurring event said so until its dates were read.
 * Supabase is the in-memory fake and fetch a stand-in, so nothing leaves the
 * process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake");
  return fakeSupabase();
});
const held = vi.hoisted(() => new Map<string, Promise<void>>());

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: (table: string) => {
      const wait = held.get(table);
      if (!wait) return db.client.from(table);
      held.delete(table);
      return {
        select: (...columns: Parameters<ReturnType<typeof db.client.from>["select"]>) => {
          const query = db.client.from(table).select(...columns);
          const send = query.then;
          return Object.assign(query, {
            // The request goes out at once. Its answer waits.
            // oxlint-disable-next-line no-thenable
            then: (...on: Parameters<typeof send>) =>
              Promise.all([send((response) => response), wait])
                .then(([response]) => response)
                .then(...on),
          });
        },
      };
    },
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import AdminReviewPage from "@/app/admin/review/page";

/** Holds back the answer of the next read of `table` until the function it returns is called. */
function answerLate(table: "events" | "event_occurrences") {
  let release = () => {};
  held.set(table, new Promise<void>((resolve) => (release = resolve)));
  return () => act(async () => release());
}

type Row = Record<string, unknown>;

/** Events are listed newest first, so `age` is the place in the list. */
const event = (id: string, age: number, rest: Row = {}): Row => ({
  id,
  title: `Event ${id}`,
  source: "sistic",
  source_url: null,
  raw_date_text: null,
  start_time: "2026-10-02T16:00:00+00:00",
  end_time: null,
  review_status: "needs_review",
  deepseek_response: null,
  is_recurring: false,
  status: "active",
  created_at: new Date(Date.UTC(2026, 7, 25) - age * 60_000).toISOString(),
  ...rest,
});
const occurrences = (eventId: string, days: number[]): Row[] =>
  days.map((day) => ({
    id: `${eventId}-${day}`,
    event_id: eventId,
    date: `2026-10-0${day}`,
    start_time: null,
    end_time: null,
  }));

const NO_DATES = "recurring, no occurrences yet";
const FAILED = { error: { message: "canceling statement due to statement timeout" }, status: 503 };

const settle = () => act(async () => {});
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getAllByRole("button", { name })[0]);
  await settle();
};
const titles = () => screen.queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);

let saved: (response: Response) => void;

beforeEach(() => {
  held.clear();
  vi.stubGlobal("fetch", () => new Promise<Response>((resolve) => (saved = resolve)));
});
afterEach(() => vi.unstubAllGlobals());

describe("/admin/review, a list that comes after another filter was chosen", () => {
  beforeEach(() =>
    db.reset({
      events: [
        event("a", 0),
        event("b", 1),
        event("c", 2, { review_status: "confirmed" }),
        event("d", 3, { review_status: "auto_resolved" }),
      ],
    }),
  );

  it.each([
    ["an answer", undefined],
    ["a failure", FAILED],
  ])("keeps the list of the chosen filter for %s", async (_, fault) => {
    const answerFirst = answerLate("events");
    db.fault = () => fault;
    render(<AdminReviewPage />);
    await settle();
    db.fault = undefined;

    await press("confirmed");
    expect(titles()).toEqual(["Event c"]);
    expect(screen.getByText("1 total")).toBeInTheDocument();
    const shown = document.body.textContent;

    await answerFirst();
    expect(document.body.textContent).toBe(shown);
  });

  it("waits for the chosen filter when the answer of an earlier one comes first", async () => {
    const answerFirst = answerLate("events");
    render(<AdminReviewPage />);
    await settle();
    const answerSecond = answerLate("events");
    await press("confirmed");

    await answerFirst();
    expect(screen.getByText("Loading...")).toBeInTheDocument();
    expect(titles()).toEqual([]);

    await answerSecond();
    expect(titles()).toEqual(["Event c"]);
  });

  it("reads the list of the chosen filter again when a save is answered after the choice", async () => {
    render(<AdminReviewPage />);
    fireEvent.click(await screen.findByText("Event a"));
    fireEvent.click(await screen.findByRole("button", { name: "Save Event Only" }));
    await settle();
    await press("confirmed");
    expect(titles()).toEqual(["Event c"]);

    db.rows("events")[0].review_status = "confirmed";
    await act(async () => saved(Response.json({ ok: true })));

    expect(titles()).toEqual(["Event a", "Event c"]);
    expect(screen.getByText("2 total")).toBeInTheDocument();
  });
});

describe("/admin/review, the dates of recurring events", () => {
  // 50 events to a page: "first" is on page 1, "second" and "undated" are on page 2.
  const twoPages = () => ({
    events: [
      event("first", 0, { is_recurring: true }),
      ...Array.from({ length: 49 }, (_, i) => event(`plain-${i}`, i + 1)),
      event("second", 50, { is_recurring: true }),
      event("undated", 51, { is_recurring: true }),
    ],
    event_occurrences: [...occurrences("first", [1, 3]), ...occurrences("second", [1, 3, 5])],
  });
  beforeEach(() => db.reset(twoPages()));

  it.each([
    ["an answer", undefined],
    ["a failure", FAILED],
  ])("keeps the dates of page 2 for %s that belongs to page 1", async (_, fault) => {
    const answerFirst = answerLate("event_occurrences");
    db.fault = (request) => (request.table === "event_occurrences" ? fault : undefined);
    render(<AdminReviewPage />);
    await settle();
    db.fault = undefined;

    await press("Next page");
    expect(titles()).toEqual(["Event second", "Event undated"]);
    expect(screen.getByText("3 dates")).toBeInTheDocument();
    expect(screen.getAllByText(NO_DATES)).toHaveLength(1);
    const shown = document.body.textContent;

    await answerFirst();
    expect(document.body.textContent).toBe(shown);
  });

  it("does not say that an event has no occurrences before its dates are read", async () => {
    render(<AdminReviewPage />);
    await screen.findByText("2 dates");
    const answerSecond = answerLate("event_occurrences");
    await press("Next page");
    expect(titles()).toEqual(["Event second", "Event undated"]);
    expect(screen.queryByText(NO_DATES)).toBeNull();

    await answerSecond();
    expect(screen.getByText("3 dates")).toBeInTheDocument();
    expect(screen.getAllByText(NO_DATES)).toHaveLength(1);
  });

  it("does not call the dates of page 2 failed while they are read, when those of page 1 did", async () => {
    db.fault = (request) => (request.table === "event_occurrences" ? FAILED : undefined);
    render(<AdminReviewPage />);
    expect(await screen.findByText("occurrence dates not loaded")).toBeInTheDocument();
    db.fault = undefined;

    const answerSecond = answerLate("event_occurrences");
    await press("Next page");
    expect(titles()).toEqual(["Event second", "Event undated"]);
    expect(screen.queryByText("occurrence dates not loaded")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    await answerSecond();
    expect(screen.getByText("3 dates")).toBeInTheDocument();
  });

  it("asks once for each list and once for its dates", async () => {
    render(<AdminReviewPage />);
    await screen.findByText("2 dates");
    await press("Next page");
    await press("confirmed");
    expect(db.requests.map(({ table, range }) => [table, range])).toEqual([
      ["events", [0, 49]],
      ["event_occurrences", [0, 999]],
      ["events", [50, 99]],
      ["event_occurrences", [0, 999]],
      ["events", [0, 49]],
    ]);
  });
});
