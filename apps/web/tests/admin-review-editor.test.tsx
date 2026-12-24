/**
 * The editor of an opened /admin/review row: what its form starts with, and
 * what Save sends. Supabase is the in-memory fake and fetch a stand-in, so
 * nothing leaves the process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake");
  return fakeSupabase();
});
/** Set to hold back the answer of every occurrences read. */
const occurrences = vi.hoisted(() => ({ held: undefined as Promise<void> | undefined }));

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: "admin-token" } } }) },
    from: (table: string) => {
      const { held } = occurrences;
      if (table !== "event_occurrences" || !held) return db.client.from(table);
      return {
        select: (columns: string) => {
          const query = db.client.from(table).select(columns);
          const answer = query.then;
          return Object.assign(query, {
            // oxlint-disable-next-line no-thenable
            then: (...then: Parameters<typeof answer>) => held.then(() => answer(...then)),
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

const TIMES = { start_date: "2026-01-03", start_time: "20:00", end_date: null, end_time: null };
const RULE = {
  pattern_name: "sistic-day-month",
  regex_pattern: "\\d{4}",
  extract_function: "function (text) { return { year: text }; }",
};
const ATTEMPT = { extracted: TIMES, is_reusable: true, confidence: 90, rule: RULE };

const event = (deepseek_response: unknown, rest: Record<string, unknown> = {}) => ({
  id: "e1",
  title: "Review me",
  source: "sistic",
  source_url: "https://example.com/e1",
  raw_date_text: "Sat 3 Jan 2026, 8pm",
  start_time: "2026-01-02T16:00:00+00:00",
  end_time: null,
  review_status: "needs_review",
  deepseek_response,
  is_recurring: false,
  status: "active",
  created_at: "2026-01-01T00:00:00Z",
  ...rest,
});

let sent: { url: string; init: RequestInit }[];
let answer: () => Response | Promise<Response>;

beforeEach(() => {
  sent = [];
  answer = () => Response.json({ ok: true });
  occurrences.held = undefined;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return answer();
  });
});
afterEach(() => vi.unstubAllGlobals());

async function open(deepseek_response: unknown, rest?: Record<string, unknown>) {
  db.reset({ events: [event(deepseek_response, rest)], event_occurrences: [] });
  const { container } = render(<AdminReviewPage />);
  fireEvent.click(await screen.findByText("Review me"));
  await screen.findByRole("button", { name: "Save Event Only" });
  return container;
}

/** The control below a label. The labels are not tied to their controls. */
const field = (label: string) =>
  screen
    .queryByText(label, { selector: "label" })
    ?.parentElement!.querySelector<HTMLInputElement>("input, textarea");
const type = (label: string, value: string) =>
  fireEvent.change(field(label)!, { target: { value } });
const saveRule = () => screen.getByLabelText<HTMLInputElement>("Save rule to rule list");
const save = (name: string) => screen.getByRole("button", { name });

const TIME_FIELDS = ["Start Date", "Start Time (SGT)", "End Date", "End Time (SGT)"];
const RULE_FIELDS = ["Rule Name", "Regex Pattern", "JS Extract Function"];
const values = (labels: string[]) => labels.map((label) => field(label)?.value);

describe("the form of an opened event", () => {
  const rule = [RULE.pattern_name, RULE.regex_pattern, RULE.extract_function];

  it.each([
    ["an attempt with a reusable rule", ATTEMPT, true, rule],
    ["a rule for this event only", { ...ATTEMPT, is_reusable: false }, false, rule],
    ["a reusable attempt without a rule", { ...ATTEMPT, rule: null }, false, ["", "", ""]],
    [
      "a rule with no name, and no date read",
      { is_reusable: true, rule: { ...RULE, pattern_name: null } },
      true,
      ["", RULE.regex_pattern, RULE.extract_function],
    ],
    ["no attempt", null, false, ["", "", ""]],
  ])("takes its rule from %s", async (_, attempt, ticked, ruleFields) => {
    await open(attempt);
    expect(saveRule().checked).toBe(ticked);
    expect(field("Rule Name") !== undefined).toBe(ticked);
    if (!ticked) fireEvent.click(saveRule());
    expect(values(RULE_FIELDS)).toEqual(ruleFields);
  });

  // The answer can be weeks old and wrong. Saved unchanged, it replaced a time that was
  // right, and its sessions went with it (#401).
  it.each([
    ["a day", {}, ["2026-01-03", "", "", ""]],
    [
      "a day and a clock, with an end",
      { start_time: "2026-01-05T11:30:00+00:00", end_time: "2026-01-09T14:30:00+00:00" },
      ["2026-01-05", "19:30", "2026-01-09", "22:30"],
    ],
  ])("starts from the stored time, not from the attempt: %s", async (_, stored, times) => {
    await open(ATTEMPT, stored);
    expect(values(TIME_FIELDS)).toEqual(times);
  });

  it.each([
    ["a start", TIMES, ["2026-01-03", "20:00", "", ""]],
    [
      "an end too",
      { ...TIMES, end_date: "2026-01-04", end_time: "22:30" },
      ["2026-01-03", "20:00", "2026-01-04", "22:30"],
    ],
  ])("takes the times of the attempt on a click: %s", async (_, extracted, times) => {
    await open({ ...ATTEMPT, extracted }, { end_time: "2026-01-09T14:30:00+00:00" });
    fireEvent.click(save("Use these times"));
    expect(values(TIME_FIELDS)).toEqual(times);
    expect(saveRule().checked).toBe(true);
    expect(sent).toEqual([]);
  });

  it("has no times to take from an attempt that read no date", async () => {
    await open({ ...ATTEMPT, extracted: { ...TIMES, start_date: null } });
    expect(screen.queryByRole("button", { name: "Use these times" })).toBeNull();
  });

  it("shows the source page, the raw text and the attempt above the fields", async () => {
    const container = await open(ATTEMPT);
    expect(container.querySelector(".border-t.p-4.space-y-5")!.outerHTML).toMatchSnapshot();
  });

  it("leaves out what the event does not have", async () => {
    const container = await open(null, { source_url: null, raw_date_text: null });
    expect(container.querySelector(".border-t.p-4.space-y-5")!.outerHTML).toMatchSnapshot();
  });
});

describe("the note on what a saved time does to the sessions (#401)", () => {
  const note = () => screen.queryByText(/^The site lists this event by its sessions\./);

  it("is there for a recurring event", async () => {
    await open(ATTEMPT, { is_recurring: true });
    expect(note()).not.toBeNull();
  });

  it("is not there for another one", async () => {
    await open(ATTEMPT);
    expect(note()).toBeNull();
  });
});

const body = () => JSON.parse(String(sent.at(-1)!.init.body));

describe("a time that costs sessions (#401)", () => {
  const ask = (sessionsToRemove: number, sessions = 5) =>
    Response.json(
      { error: "event not updated: it removes some", sessionsToRemove, sessions },
      { status: 409 },
    );
  const dialog = () => screen.queryByRole("dialog");
  /** Saves the event with another start day, which the route answers with `ask(2)`. */
  async function saveLaterStart(name = "Save Event Only") {
    await open(ATTEMPT, { is_recurring: true });
    type("Start Date", "2026-01-10");
    answer = () => ask(2);
    fireEvent.click(save(name));
    await waitFor(() => expect(dialog()).not.toBeNull());
  }

  it("says how many go, and that they do not come back, before anything is saved", async () => {
    await saveLaterStart();
    expect(dialog()!.textContent).toContain("Remove 2 of 5 sessions?");
    expect(dialog()!.textContent).toContain("This cannot be undone.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(body()).not.toHaveProperty("removeSessions");
  });

  it("counts a single session as one", async () => {
    await saveLaterStart();
    answer = () => ask(1, 1);
    fireEvent.click(save("Remove and save"));
    await waitFor(() => expect(dialog()?.textContent).toContain("Remove 1 of 1 session?"));
  });

  // Save is disabled while it runs, so the dialog opens with the focus on no control.
  it.each(["Save Event Only", "Save Event + Rule"])(
    "gives the focus back to %s after Escape",
    async (name) => {
      await saveLaterStart(name);
      await waitFor(() => expect(save("Keep editing")).toHaveFocus());
      fireEvent.keyDown(save("Keep editing"), { key: "Escape" });
      expect(dialog()).toBeNull();
      expect(save(name)).toHaveFocus();
    },
  );

  it("keeps the edits when they are not to go", async () => {
    await saveLaterStart();
    fireEvent.click(save("Keep editing"));
    expect(dialog()).toBeNull();
    expect(field("Start Date")!.value).toBe("2026-01-10");
    expect(save("Save Event Only")).toBeEnabled();
    expect(sent).toHaveLength(1);
  });

  it.each(["Save Event Only", "Save Event + Rule"])(
    "saves the same again, with the number agreed to, after %s",
    async (name) => {
      await saveLaterStart(name);
      const first = body();
      answer = () => Response.json({ ok: true });
      db.rows("events")[0].review_status = "confirmed";

      fireEvent.click(save("Remove and save"));

      expect(await screen.findByText("No events to review")).toBeInTheDocument();
      expect(dialog()).toBeNull();
      expect(sent).toHaveLength(2);
      expect(body()).toEqual({ ...first, removeSessions: 2 });
    },
  );

  it("asks again when the sessions have changed meanwhile", async () => {
    await saveLaterStart();
    answer = () => ask(3);
    fireEvent.click(save("Remove and save"));
    await waitFor(() => expect(dialog()?.textContent).toContain("Remove 3 of 5 sessions?"));
  });

  it("says why the agreed save failed", async () => {
    await saveLaterStart();
    answer = () => Response.json({ error: "event not updated: timeout" }, { status: 500 });
    fireEvent.click(save("Remove and save"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Save failed: event not updated: timeout",
    );
    expect(dialog()).toBeNull();
  });
});

describe("Save", () => {
  it.each([
    ["the stored time as it is", {}, "2026-01-03T00:00:00+08:00", null],
    ["a clock", { "Start Time (SGT)": "20:00" }, "2026-01-03T20:00:00+08:00", null],
    [
      "an end with its time",
      { "End Date": "2026-01-04", "End Time (SGT)": "22:30" },
      "2026-01-03T00:00:00+08:00",
      "2026-01-04T22:30:00+08:00",
    ],
    [
      "an end day alone as the start of that day",
      { "End Date": "2026-01-04" },
      "2026-01-03T00:00:00+08:00",
      "2026-01-04T00:00:00+08:00",
    ],
    [
      "a time without its day as nothing",
      { "Start Date": "", "End Time (SGT)": "22:30" },
      null,
      null,
    ],
  ])("sends %s", async (_, edits: Record<string, string>, startTime, endTime) => {
    await open(ATTEMPT);
    for (const [label, value] of Object.entries(edits)) type(label, value);
    fireEvent.click(save("Save Event Only"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      url: "/admin/api/confirm",
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json", authorization: "Bearer admin-token" },
      },
    });
    expect(body()).toEqual({ eventId: "e1", startTime, endTime, saveRule: false, rule: null });
  });

  it("sends the edited rule, its function without the wrapper", async () => {
    await open({ ...ATTEMPT, is_reusable: false });
    expect(screen.queryByRole("button", { name: "Save Event + Rule" })).toBeNull();
    fireEvent.click(saveRule());
    type("Rule Name", "renamed");
    type("Regex Pattern", "\\d{2}");
    fireEvent.click(save("Save Event + Rule"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(body()).toEqual({
      eventId: "e1",
      startTime: "2026-01-03T00:00:00+08:00",
      endTime: null,
      saveRule: true,
      rule: {
        source: "sistic",
        pattern_name: "renamed",
        regex_pattern: "\\d{2}",
        extract_function: "return { year: text };",
        example_input: "Sat 3 Jan 2026, 8pm",
      },
    });
  });

  it("takes no second click while it runs, then closes the editor and reads the list again", async () => {
    await open(ATTEMPT);
    let arrive = (_: Response) => {};
    answer = () => new Promise<Response>((resolve) => (arrive = resolve));
    fireEvent.click(save("Save Event Only"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(save("Save Event Only")).toBeDisabled();
    expect(save("Save Event + Rule")).toBeDisabled();
    fireEvent.click(save("Save Event + Rule"));
    expect(sent).toHaveLength(1);

    // The confirmed event has left the default filter by the time of the second read.
    db.rows("events")[0].review_status = "confirmed";
    await act(async () => arrive(Response.json({ ok: true })));
    expect(await screen.findByText("No events to review")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save Event Only" })).toBeNull();
  });

  it("keeps the edits and the reason of a failed save on screen while it is tried again", async () => {
    await open(ATTEMPT);
    type("Start Time (SGT)", "19:30");
    answer = () => new Response("<html>Bad gateway</html>", { status: 502 });
    fireEvent.click(save("Save Event Only"));
    expect((await screen.findByRole("alert")).textContent).toBe("Save failed: HTTP 502");

    answer = () => new Promise<Response>(() => {});
    fireEvent.click(save("Save Event Only"));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(save("Save Event Only")).toBeDisabled();
    expect(screen.getByRole("alert").textContent).toBe("Save failed: HTTP 502");
    expect(body().startTime).toBe("2026-01-03T19:30:00+08:00");
  });
});

describe("the list", () => {
  it("shows the events before the dates of the recurring ones have arrived", async () => {
    let arrive = () => {};
    occurrences.held = new Promise<void>((resolve) => (arrive = resolve));
    const dates = ["2026-01-02", "2026-01-05", "2026-01-09"];
    db.reset({
      events: [event(null, { is_recurring: true })],
      event_occurrences: dates.map((date) => ({
        event_id: "e1",
        date,
        start_time: null,
        end_time: null,
      })),
    });
    render(<AdminReviewPage />);
    expect(await screen.findByText("Review me")).toBeInTheDocument();
    expect(screen.queryByText("3 dates")).toBeNull();
    await act(async () => arrive());
    expect(await screen.findByText("3 dates")).toBeInTheDocument();
  });
});
