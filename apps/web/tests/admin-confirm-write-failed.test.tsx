/**
 * Issue #286: a failed confirm looked like a successful one.
 *   - POST /admin/api/confirm dropped the `error` of its `events` UPDATE and of
 *     its `date_format_rules` INSERT, and always answered 200 `{ ok: true }`.
 *   - /admin/review's Save, and the frozen /admin/review/[id] page's, never
 *     read the response, so even the route's own 400 ("unsafe rule body")
 *     closed the editor with no message.
 * The operator read a confirmed event and a saved rule where neither changed.
 *
 * The page and the route share one row-storing Supabase fake, and the page's
 * adminFetch calls the route handler directly, so nothing leaves the process.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const db = await vi.hoisted(async () => {
  const { addReplaceOccurrences, fakeSupabase } = await import("./helpers/supabase-fake");
  const fake = fakeSupabase({
    schema: {
      date_format_rules: {
        unique: [
          ["source", "pattern_name"],
          ["source", "regex_pattern"],
        ],
      },
    },
  });
  addReplaceOccurrences(fake);
  return fake;
});
// When set, adminFetch answers with this instead of calling the route.
const network = vi.hoisted(() => ({ answer: null as null | (() => Response) }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ getSupabase: () => db.client }));
vi.mock("@/lib/admin/supabase-admin", () => ({ getAdminSupabase: () => db.client }));
vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: async () => ({ ok: true, email: "admin@example.com" }),
}));
vi.mock("@/lib/admin/admin-fetch", () => ({
  adminFetch: async (url: string, init: RequestInit) => {
    if (network.answer) return network.answer();
    const { POST } = await import("@/app/admin/api/confirm/route");
    return POST(new Request(`https://sgtoday.sg${url}`, init));
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: "e1" }),
}));

import { POST } from "@/app/admin/api/confirm/route";
import AdminReviewPage from "@/app/admin/review/page";
import EventReviewDetail from "@/app/admin/review/[id]/page";

const denied = { message: "permission denied for table events", code: "42501" };
const rule = {
  source: "sistic",
  pattern_name: "sistic-day-month-year",
  regex_pattern: "(\\d{1,2}) (\\w{3}) (\\d{4})",
  extract_function: "return { start_date: '2026-01-03', start_time: '20:00' };",
};

function pendingEvent(extractFunction = rule.extract_function) {
  return {
    id: "e1",
    title: "Confirm test event",
    source: "sistic",
    source_url: null,
    raw_date_text: "Sat 3 Jan 2026, 8pm",
    start_time: "2026-01-03T00:00:00+08:00",
    end_time: null,
    review_status: "needs_review",
    reviewed_at: null,
    is_recurring: false,
    status: "active",
    created_at: "2026-01-01T00:00:00Z",
    deepseek_response: {
      extracted: { start_date: "2026-01-03", start_time: "20:00", end_date: null, end_time: null },
      is_reusable: true,
      confidence: 90,
      rule: { ...rule, extract_function: extractFunction },
    },
  };
}
const untouched = { review_status: "needs_review", start_time: "2026-01-03T00:00:00+08:00" };

/** Fail every `op` request to `table`. */
function failRequests(table: string, op: "update" | "insert", error: { message: string }) {
  db.fault = (req) => (req.table === table && req.op === op ? { error, status: 403 } : undefined);
}

const event = () => db.rows("events")[0];

const confirm = (body: unknown) =>
  POST(
    new Request("https://sgtoday.sg/admin/api/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  network.answer = null;
  router.push.mockClear();
  db.reset({ events: [pendingEvent()], event_occurrences: [], date_format_rules: [] });
});

describe("POST /admin/api/confirm when a write fails", () => {
  it("answers 500 naming the error when the events UPDATE failed, and saves no rule", async () => {
    failRequests("events", "update", denied);

    const res = await confirm({
      eventId: "e1",
      startTime: "2026-01-03T20:00:00+08:00",
      saveRule: true,
      rule,
    });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "event not updated: permission denied for table events",
    });
    expect(event()).toMatchObject(untouched);
    expect(db.rows("date_format_rules")).toEqual([]);
  });

  // PostgREST answers an UPDATE that matched no row without an error (#510).
  it("answers 404 for an event that is gone, and saves no rule", async () => {
    const res = await confirm({
      eventId: "deleted-since",
      startTime: "2026-01-03T20:00:00+08:00",
      saveRule: true,
      rule,
    });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: "event not updated: it is no longer in the database",
    });
    expect(event()).toMatchObject(untouched);
    expect(db.rows("date_format_rules")).toEqual([]);
  });

  it("answers 500 saying the event was confirmed but the rule was not, when the INSERT failed", async () => {
    // The same source and pattern name were saved before: a real 23505.
    db.rows("date_format_rules").push({ ...rule, id: "r0", regex_pattern: "older" });

    const res = await confirm({
      eventId: "e1",
      startTime: "2026-01-03T20:00:00+08:00",
      saveRule: true,
      rule,
    });

    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(
      /^event confirmed, but the rule was not saved: duplicate key value violates unique constraint/,
    );
    expect(event()).toMatchObject({
      review_status: "confirmed",
      start_time: "2026-01-03T20:00:00+08:00",
    });
    expect(db.rows("date_format_rules")).toHaveLength(1);
  });
});

const editors = [
  {
    page: "/admin/review",
    async open() {
      render(<AdminReviewPage />);
      fireEvent.click(await screen.findByText("Confirm test event"));
      await screen.findByRole("button", { name: "Save Event Only" });
    },
    closed: () => screen.queryByRole("button", { name: "Save Event Only" }) === null,
  },
  {
    // Frozen (WEB-01) but still served, so it gets the defect fix too.
    page: "/admin/review/[id]",
    async open() {
      render(<EventReviewDetail />);
      await screen.findByRole("button", { name: "Save Event Only" });
    },
    closed: () => router.push.mock.calls.some(([to]) => to === "/admin/review"),
  },
];

// gbtb's "borealis": DeepSeek had read a later start than the stored one, months ago. The
// form offered that start, and saving it unchanged cost the event its sessions (#401).
describe.each(editors)("$page Save of an event with sessions", ({ open, closed }) => {
  const sessions = ["2026-01-01", "2026-01-03"].map((date) => ({
    event_id: "e1",
    date,
    start_time: "19:00:00",
    end_time: null,
  }));
  const stored = { start_time: "2026-01-01T11:00:00+00:00", is_recurring: true };

  beforeEach(() => {
    db.reset({ events: [{ ...pendingEvent(), ...stored }], event_occurrences: sessions });
  });

  it("changes neither its time nor its sessions when nothing was typed", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Save Event Only" }));
    await waitFor(() => expect(closed()).toBe(true));

    expect(event()).toMatchObject({
      review_status: "confirmed",
      start_time: "2026-01-01T19:00:00+08:00",
      is_recurring: true,
    });
    expect(db.rows("event_occurrences")).toEqual(sessions);
  });

  it("does not save a time that costs sessions without asking", async () => {
    await open();
    const startDate = screen
      .getByText("Start Date", { selector: "label" })
      .parentElement!.querySelector("input")!;
    fireEvent.change(startDate, { target: { value: "2026-01-03" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Event Only" }));

    expect(await screen.findByText(/1 of (its )?2 sessions/)).toBeInTheDocument();
    expect(closed()).toBe(false);
    expect(event()).toMatchObject({ review_status: "needs_review", ...stored });
    expect(db.rows("event_occurrences")).toEqual(sessions);
  });
});

describe.each(editors)("$page Save when the confirm fails", ({ open, closed }) => {
  it("shows the route's 400 and keeps the editor open", async () => {
    // Reaches a host global, which the route's isRuleBodySafe gate refuses.
    db.reset({ events: [pendingEvent("globalThis.x = 1; return null;")], event_occurrences: [] });
    await open();

    fireEvent.click(screen.getByRole("button", { name: "Save Event + Rule" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Save failed: unsafe rule body");
    expect(screen.getByRole("button", { name: "Save Event + Rule" })).toBeEnabled();
    expect(closed()).toBe(false);
    expect(event()).toMatchObject(untouched);
  });

  it("shows a failed event write, and closes once a retry goes through", async () => {
    await open();
    failRequests("events", "update", denied);

    fireEvent.click(screen.getByRole("button", { name: "Save Event Only" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Save failed: event not updated: permission denied for table events",
    );
    expect(screen.getByRole("button", { name: "Save Event Only" })).toBeEnabled();
    expect(closed()).toBe(false);
    expect(event()).toMatchObject(untouched);

    db.fault = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Save Event Only" }));

    await waitFor(() => expect(closed()).toBe(true));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(event()).toMatchObject({ review_status: "confirmed" });
  });

  it("shows a request that never reached the route, and re-enables Save", async () => {
    await open();
    network.answer = () => {
      throw new TypeError("Failed to fetch");
    };

    fireEvent.click(screen.getByRole("button", { name: "Save Event Only" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Save failed: Failed to fetch");
    expect(screen.getByRole("button", { name: "Save Event Only" })).toBeEnabled();
    expect(closed()).toBe(false);
  });

  // An empty message is what #256 found on reads: the alert must still name something.
  it("names the status when the failed response's error is empty", async () => {
    await open();
    network.answer = () => Response.json({ error: "" }, { status: 502 });

    fireEvent.click(screen.getByRole("button", { name: "Save Event Only" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Save failed: HTTP 502");
  });

  it("names the error type when a thrown request has an empty message", async () => {
    await open();
    network.answer = () => {
      throw new TypeError("");
    };

    fireEvent.click(screen.getByRole("button", { name: "Save Event Only" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Save failed: TypeError");
  });
});
