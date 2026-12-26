/**
 * Issue #654, /admin/review: an answer that comes after the filter or the page
 * has changed was shown as the current one.
 *   - A slow read of the first filter replaced the list and the total of the
 *     filter that was lit.
 *   - Slow dates of page 1 replaced those of page 2, whose recurring events
 *     then said "recurring, no occurrences yet".
 *   - Every recurring event said so until its dates were read.
 * Issue #672, the same page while it reads:
 *   - The answer to a save closed whatever editor was open, and what was typed
 *     in it was lost.
 *   - The total and the alerts of the filter before stayed until the new list
 *     came.
 *   - A read from before a save, answered last, replaced the one after it.
 * Issue #682, the same page after a save:
 *   - A save that failed after its editor was closed said so nowhere.
 *   - The last page, once its last event was confirmed, said "No events to
 *     review" with the pages before it still full.
 *   - The open row lost its dates when the new list no longer had it.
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
const titles = () => screen.queryAllByText(/^Event /, { selector: "h3" }).map((h) => h.textContent);
/** Opens the row of an event, or closes it. */
const click = async (title: string) => {
  fireEvent.click(screen.getByText(title));
  await settle();
};
/** The first field of the open editor. Its label is not tied to it. */
const startDate = () =>
  screen
    .queryByText("Start Date", { selector: "label" })
    ?.parentElement!.querySelector<HTMLInputElement>("input");

let saved: (response: Response) => void;
const answerSave = (response = Response.json({ ok: true })) => act(async () => saved(response));
const refuseSave = (reason: string) =>
  answerSave(Response.json({ error: `event not updated: ${reason}` }, { status: 500 }));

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
    await answerSave();

    expect(titles()).toEqual(["Event a", "Event c"]);
    expect(screen.getByText("2 total")).toBeInTheDocument();
  });

  it("keeps the list read after a save when one from before it is answered last", async () => {
    render(<AdminReviewPage />);
    await settle();
    await click("Event a");
    await press("Save Event Only");
    const answerFirst = answerLate("events");
    await press("confirmed");

    db.rows("events")[0].review_status = "confirmed";
    await answerSave();
    expect(titles()).toEqual(["Event a", "Event c"]);

    await answerFirst();
    expect(titles()).toEqual(["Event a", "Event c"]);
    expect(screen.getByText("2 total")).toBeInTheDocument();
  });

  it("shows no total before the first list is there", async () => {
    const answerFirst = answerLate("events");
    render(<AdminReviewPage />);
    await settle();
    expect(document.body.textContent).not.toMatch(/\d+ total/);
    await answerFirst();
    expect(screen.getByText("2 total")).toBeInTheDocument();
  });

  it("does not show the total of the filter before while the chosen one is read", async () => {
    render(<AdminReviewPage />);
    expect(await screen.findByText("2 total")).toBeInTheDocument();
    const answerSecond = answerLate("events");
    await press("confirmed");
    expect(document.body.textContent).not.toMatch(/\d+ total/);
    await answerSecond();
    expect(screen.getByText("1 total")).toBeInTheDocument();
  });

  it.each(["events", "event_occurrences"])(
    "does not keep the alert of a failed %s read for the chosen filter",
    async (table) => {
      db.rows("events")[0].is_recurring = true;
      db.fault = (request) => (request.table === table ? FAILED : undefined);
      render(<AdminReviewPage />);
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      db.fault = undefined;

      const answerSecond = answerLate("events");
      await press("confirmed");
      expect(screen.queryByRole("alert")).toBeNull();
      await answerSecond();
      expect(titles()).toEqual(["Event c"]);
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );
});

describe("/admin/review, a save answered while another editor is open", () => {
  /** Saves event "a", then types a date for "b" before the save is answered. */
  async function saveAndGoOn(turnPage = false) {
    render(<AdminReviewPage />);
    await settle();
    await click("Event a");
    await press("Save Event Only");
    if (turnPage) await press("Next page");
    await click("Event b");
    fireEvent.change(startDate()!, { target: { value: "2026-10-09" } });
    db.rows("events")[0].review_status = "confirmed";
  }
  /** 49 events for the places after `age`. With two more, the list has a second page. */
  const plain = (age: number) =>
    Array.from({ length: 49 }, (_, i) => event(`plain-${i}`, age + 1 + i));
  beforeEach(() => db.reset({ events: [event("a", 0), event("b", 1), event("c", 2)] }));

  it("keeps what was typed while the list is read again, and after", async () => {
    await saveAndGoOn();
    const answerList = answerLate("events");
    await answerSave();
    expect(startDate()?.value).toBe("2026-10-09");

    await answerList();
    expect(startDate()?.value).toBe("2026-10-09");
    expect(titles()).toEqual(["Event b", "Event c"]);
    expect(screen.getByText("2 total")).toBeInTheDocument();
  });

  it("keeps the open event when it is no longer on the page that is read again", async () => {
    // Without "a", the first event of page 2 is the last of page 1.
    db.reset({ events: [event("a", 0), ...plain(0), event("b", 50), event("c", 51)] });
    await saveAndGoOn(true);
    await answerSave();
    expect(startDate()?.value).toBe("2026-10-09");
    expect(titles()).toEqual(["Event b", "Event c"]);

    await click("Event b");
    expect(titles()).toEqual(["Event c"]);
  });

  it("keeps only the open event when the list cannot be read again", async () => {
    db.reset({ events: [event("a", 0), event("b", 1), ...plain(1)] });
    await saveAndGoOn();
    expect(screen.getAllByRole("navigation", { name: "Pagination" })).toHaveLength(2);
    db.fault = () => FAILED;
    await answerSave();
    expect(screen.getByRole("alert").textContent).toBe(
      `Couldn't load events: ${FAILED.error.message}`,
    );
    expect(startDate()?.value).toBe("2026-10-09");
    expect(titles()).toEqual(["Event b"]);
    expect(screen.queryByRole("navigation", { name: "Pagination" })).toBeNull();

    await click("Event b");
    expect(titles()).toEqual([]);
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("keeps the editor of the saved event when it was opened again before the answer", async () => {
    render(<AdminReviewPage />);
    await settle();
    await click("Event a");
    await press("Save Event Only");
    await click("Event a");
    await click("Event a");
    fireEvent.change(startDate()!, { target: { value: "2026-10-09" } });
    db.rows("events")[0].review_status = "confirmed";
    await answerSave();
    expect(startDate()?.value).toBe("2026-10-09");
  });

  it("leaves the open editor with its list, and only for another filter", async () => {
    await saveAndGoOn();
    await press("needs review");
    expect(startDate()?.value).toBe("2026-10-09");

    const answerList = answerLate("events");
    await press("all");
    expect(screen.getByText("Loading...")).toBeInTheDocument();
    expect(titles()).toEqual([]);
    await answerList();
    expect(titles()).toEqual(["Event a", "Event b", "Event c"]);
    expect(startDate()).toBeUndefined();
  });
});

describe("/admin/review, a save that fails after its editor was closed", () => {
  beforeEach(() =>
    db.reset({
      events: [event("a", 0), event("b", 1), event("c", 2, { review_status: "confirmed" })],
    }),
  );

  async function saveA() {
    render(<AdminReviewPage />);
    await settle();
    await click("Event a");
    await press("Save Event Only");
  }

  it("names the event and the reason beside the editor that is open now", async () => {
    await saveA();
    await click("Event b");
    fireEvent.change(startDate()!, { target: { value: "2026-10-09" } });
    await refuseSave("statement timeout");

    expect(screen.getByRole("alert").textContent).toContain(
      'Save failed for "Event a": event not updated: statement timeout',
    );
    expect(startDate()?.value).toBe("2026-10-09");
  });

  it.each([
    ["its row was closed", () => click("Event a")],
    ["its row was closed and opened again", () => click("Event a").then(() => click("Event a"))],
    ["another filter was chosen", () => press("confirmed")],
  ])("says so when %s", async (_, leave) => {
    await saveA();
    await leave();
    await refuseSave("statement timeout");
    expect(screen.getByRole("alert").textContent).toContain('Save failed for "Event a"');
  });

  it("says so for each event until it is dismissed", async () => {
    await saveA();
    await click("Event b");
    await refuseSave("statement timeout");
    await press("Save Event Only");
    await click("Event b");
    await refuseSave("permission denied");

    expect(screen.getByRole("alert").textContent).toMatch(
      /"Event a".*statement timeout.*"Event b".*permission denied/,
    );
    await press("Dismiss");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stops saying so once the event is saved", async () => {
    await saveA();
    await click("Event b");
    await refuseSave("statement timeout");
    await click("Event a");
    await press("Save Event Only");
    db.rows("events")[0].review_status = "confirmed";
    await answerSave();

    expect(titles()).toEqual(["Event b"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves it to the editor while that is open", async () => {
    await saveA();
    await refuseSave("statement timeout");
    expect(screen.getByRole("alert").textContent).toBe(
      "Save failed: event not updated: statement timeout",
    );
    await click("Event a");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("/admin/review, a page whose last event was confirmed", () => {
  const NOTHING_LEFT = "No events to review";
  const page1 = Array.from({ length: 50 }, (_, i) => event(`p${i}`, i));
  const confirmed = (id: string) => {
    db.rows("events").find((row) => row.id === id)!.review_status = "confirmed";
  };

  /** Opens page 2 and saves its first event. */
  async function saveOnPage2(...page2: Row[]) {
    db.reset({ events: [...page1, ...page2] });
    render(<AdminReviewPage />);
    await settle();
    await press("Next page");
    expect(titles()).toEqual(page2.map((row) => row.title));
    await click(String(page2[0].title));
    await press("Save Event Only");
    confirmed(String(page2[0].id));
  }

  it("shows the page before it, and never says that nothing is left", async () => {
    await saveOnPage2(event("last", 50));
    let answerPage1 = () => Promise.resolve();
    db.fault = ({ range }) => {
      if (range?.[0] === 50) answerPage1 = answerLate("events");
      return undefined;
    };
    await answerSave();
    expect(screen.queryByText(NOTHING_LEFT)).toBeNull();
    expect(screen.getByText("Loading...")).toBeInTheDocument();

    await answerPage1();
    expect(titles()).toEqual(page1.map((row) => row.title));
    expect(screen.getByText("50 total")).toBeInTheDocument();
  });

  // PostgREST refuses a counted range that starts past the end (416).
  it("shows the page before it when that one got shorter as well", async () => {
    await saveOnPage2(event("last", 50));
    confirmed("p0");
    confirmed("p1");
    await answerSave();
    expect(titles()).toEqual(page1.slice(2).map((row) => row.title));
    expect(screen.getByText("48 total")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stays there for an open editor, and shows the page before it when that is closed", async () => {
    await saveOnPage2(event("last", 50), event("open", 51));
    await click("Event open");
    fireEvent.change(startDate()!, { target: { value: "2026-10-09" } });
    confirmed("open");
    await answerSave();
    expect(titles()).toEqual(["Event open"]);
    expect(startDate()?.value).toBe("2026-10-09");

    await click("Event open");
    expect(titles()).toEqual(page1.map((row) => row.title));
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

  it.each([
    ["an answer", undefined],
    ["a failure", FAILED],
  ])("keeps the dates read after a save for %s from before it", async (_, fault) => {
    const answerFirst = answerLate("event_occurrences");
    db.fault = (request) => (request.table === "event_occurrences" ? fault : undefined);
    render(<AdminReviewPage />);
    await settle();
    db.fault = undefined;

    await click("Event plain-0");
    await press("Save Event Only");
    db.rows("events")[1].review_status = "confirmed";
    await answerSave();
    // "second" has moved up to page 1, so the read from before the save did not ask for its dates.
    expect(screen.getByText("3 dates")).toBeInTheDocument();
    const shown = document.body.textContent;

    await answerFirst();
    expect(document.body.textContent).toBe(shown);
  });

  const leaves = () => {
    db.rows("events")[1].review_status = "confirmed";
  };
  it.each([
    ["the new list no longer has it", leaves],
    ["the list cannot be read again", () => void (db.fault = () => FAILED)],
    [
      "the new list no longer has it and the dates cannot be read again",
      () => {
        leaves();
        db.fault = ({ table }) => (table === "event_occurrences" ? FAILED : undefined);
      },
    ],
  ])("keeps the dates of the open event when %s", async (_, change) => {
    db.reset({
      events: ["a", "open", "c"].map((id, age) => event(id, age, { is_recurring: true })),
      event_occurrences: occurrences("open", [1, 3, 5]),
    });
    render(<AdminReviewPage />);
    await settle();
    await click("Event a");
    await press("Save Event Only");
    await click("Event open");
    expect(screen.getByText("3 dates")).toBeInTheDocument();

    change();
    await answerSave();
    expect(titles()).toContain("Event open");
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
