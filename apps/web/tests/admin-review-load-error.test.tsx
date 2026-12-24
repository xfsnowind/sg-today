/**
 * Issue #256, /admin/review: a failed read says so, instead of rendering as an
 * empty queue, a short date list, or a page stuck on "Loading...".
 *
 * supabase-js does not throw on a failed read. It resolves `{ data: null, error }`,
 * and the page dropped `error` on all three of its reads:
 *   - the events read rendered "0 total" and "No events to review";
 *   - a failed occurrences chunk came back as an empty batch, which ended the
 *     loop, so a recurring event showed only the dates read so far;
 *   - the single-event read behind the editor left "Loading..." on screen.
 * Supabase is mocked, so nothing leaves the process.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import AdminReviewPage from "@/app/admin/review/page";
import EventReviewDetail from "@/app/admin/review/[id]/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: "e-series" }),
}));

const EVENT = {
  id: "e-series",
  title: "Every Other Day Market",
  source: "eventbrite",
  source_url: null,
  raw_date_text: "Every other day",
  start_time: "2026-01-01T02:00:00Z",
  end_time: "2030-02-08T10:00:00Z",
  review_status: "needs_review",
  deepseek_response: null,
  is_recurring: true,
};

// More occurrences than one 1000-row response holds, so the page needs two
// requests and the second one is a later chunk. Every other day, so the summary
// is a "series" and the page prints its count as "N dates".
const OCCURRENCE_COUNT = 1500;
const OCCURRENCES = Array.from({ length: OCCURRENCE_COUNT }, (_, i) => ({
  event_id: EVENT.id,
  date: new Date(Date.UTC(2026, 0, 1 + 2 * i)).toISOString().slice(0, 10),
  start_time: "10:00:00",
  end_time: "18:00:00",
}));
const CLAMP = 1000;

const TIMEOUT = {
  message: "canceling statement due to statement timeout",
  details: null,
  hint: null,
  code: "57014",
};
// postgrest-js uses the body as the message when it is not JSON, so a 502/503
// with an empty body resolves with message "".
const EMPTY_BODY = { message: "", details: null, hint: null, code: "" };

type ReadError = { message: string } | null;
let eventsError: ReadError = null;
let singleError: ReadError = null;
let occurrencesError: ReadError = null;
let occurrencesFailFrom = 0;

const failed = (error: ReadError) => ({ data: null, count: null, error, status: 503 });

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    from: (table: string) => {
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      for (const m of ["select", "not", "eq", "order", "in"]) builder[m] = chain;
      builder.single = () =>
        Promise.resolve(
          singleError ? failed(singleError) : { data: EVENT, error: null, status: 200 },
        );
      builder.range = (from: number, to: number) => {
        if (table === "events") {
          return Promise.resolve(
            eventsError
              ? failed(eventsError)
              : { data: [EVENT], count: 1, error: null, status: 200 },
          );
        }
        if (occurrencesError && from >= occurrencesFailFrom) {
          return Promise.resolve(failed(occurrencesError));
        }
        return Promise.resolve({
          data: OCCURRENCES.slice(from, Math.min(to + 1, from + CLAMP)),
          error: null,
          status: 200,
        });
      };
      return builder;
    },
  }),
}));

beforeEach(() => {
  eventsError = null;
  singleError = null;
  occurrencesError = null;
  occurrencesFailFrom = 0;
});

async function renderLoaded() {
  render(<AdminReviewPage />);
  await waitFor(() => expect(screen.queryByText("Loading...")).not.toBeInTheDocument());
}

describe("/admin/review events read (#256)", () => {
  it("lists the event with every occurrence date when every read succeeds", async () => {
    await renderLoaded();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("1 total")).toBeInTheDocument();
    expect(await screen.findByText(`${OCCURRENCE_COUNT} dates`)).toBeInTheDocument();
  });

  it.each([
    { name: "a database error", error: TIMEOUT, shown: TIMEOUT.message },
    { name: "an empty-body 503", error: EMPTY_BODY, shown: "HTTP 503" },
  ])(
    "says the events read failed on $name, not that the queue is empty",
    async ({ error, shown }) => {
      eventsError = error;
      await renderLoaded();
      expect(screen.getByRole("alert")).toHaveTextContent(shown);
      expect(screen.queryByText("No events to review")).not.toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/\d+ total/);
    },
  );
});

describe("/admin/review occurrences read (#256)", () => {
  it.each([
    { name: "the first chunk", failFrom: 0 },
    { name: "a later chunk", failFrom: CLAMP },
  ])(
    "says the occurrence dates failed when $name fails, and shows no count",
    async ({ failFrom }) => {
      occurrencesError = TIMEOUT;
      occurrencesFailFrom = failFrom;
      await renderLoaded();
      expect(await screen.findByRole("alert")).toHaveTextContent(TIMEOUT.message);
      expect(document.body.textContent).not.toMatch(/\d+ dates/);
      expect(screen.queryByText("recurring, no occurrences yet")).not.toBeInTheDocument();
      // The event itself was read, so it is still listed.
      expect(screen.getByText(EVENT.title)).toBeInTheDocument();
    },
  );
});

describe("/admin/review single-event read (#256)", () => {
  it("shows the error in the inline editor instead of Loading... forever", async () => {
    singleError = TIMEOUT;
    await renderLoaded();
    fireEvent.click(screen.getByText(EVENT.title));
    expect(await screen.findByRole("alert")).toHaveTextContent(TIMEOUT.message);
    expect(screen.queryByText("Loading...")).not.toBeInTheDocument();
  });

  it("shows the error on /admin/review/[id] instead of Loading... forever", async () => {
    singleError = EMPTY_BODY;
    render(<EventReviewDetail />);
    expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 503");
    expect(screen.queryByText("Loading...")).not.toBeInTheDocument();
  });
});

describe("/admin/review read-error alerts, as they look (#256)", () => {
  const BLOCK = "text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3";

  async function theAlert() {
    const alert = await screen.findByRole("alert");
    return { tag: alert.localName, className: alert.className, text: alert.textContent };
  }

  it("shows a failed events read above the list", async () => {
    eventsError = TIMEOUT;
    await renderLoaded();
    expect(await theAlert()).toEqual({
      tag: "p",
      className: BLOCK,
      text: `Couldn't load events: ${TIMEOUT.message}`,
    });
  });

  it("shows a failed occurrences read above the list", async () => {
    occurrencesError = TIMEOUT;
    await renderLoaded();
    expect(await theAlert()).toEqual({
      tag: "p",
      className: BLOCK,
      text: `Couldn't load occurrence dates: ${TIMEOUT.message}`,
    });
  });

  it("shows a failed single-event read inside the opened row", async () => {
    singleError = TIMEOUT;
    await renderLoaded();
    fireEvent.click(screen.getByText(EVENT.title));
    expect(await theAlert()).toEqual({
      tag: "p",
      className: "text-sm text-red-700 bg-red-50 px-4 py-3",
      text: `Couldn't load this event: ${TIMEOUT.message}`,
    });
  });
});
