/**
 * The local audit's validation pass must PAGE its read (#125).
 *
 * `runValidationAndAutoFix` read its candidates in one unpaged request, which
 * PostgREST clamps at db-max-rows (1000), so every candidate past the first
 * 1000 was never validated or sent to autofix. It also dropped `error`, so a
 * failed read printed "No events to validate" like an empty table.
 *
 * The fake below clamps every response at 1000 rows and serves the CURRENT
 * table: a row the loop has already marked (`review_status` set) leaves the
 * `review_status is null` result set, as it does in Postgres.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const MAX_ROWS = 1000;

interface Row {
  id: string;
  title: string;
  source: string;
  start_time: string;
  end_time: string | null;
  raw_date_text: string;
  review_status: string | null;
  created_at: string | null;
}

const { state, processAutoFixMock } = vi.hoisted(() => ({
  state: { rows: [] as Row[], failRead: false, orders: [] as string[][], selects: [] as string[] },
  processAutoFixMock: vi.fn(),
}));

function readQuery() {
  const orders: string[] = [];
  let range: [number, number] | null = null;
  let wantCount = false;
  const q = {
    select: (cols: string, opts?: { count?: string }) => {
      state.selects.push(cols);
      wantCount = opts?.count === "exact";
      return q;
    },
    eq: () => q,
    is: () => q,
    not: () => q,
    in: () => q,
    order: (col: string) => {
      orders.push(col);
      return q;
    },
    range: (from: number, to: number) => {
      range = [from, to];
      return q;
    },
    then: (resolve: (v: unknown) => void) => {
      state.orders.push(orders);
      if (state.failRead) {
        resolve({ data: null, error: { message: "boom" }, count: null });
        return;
      }
      const live = state.rows.filter((r) => r.review_status === null);
      const [from, to] = range ?? [0, live.length - 1];
      const data = live.slice(from, Math.min(to + 1, from + MAX_ROWS)).map((r) => ({ ...r }));
      resolve({ data, error: null, count: wantCount ? live.length : null });
    },
  };
  return q;
}

vi.mock("../src/lib/store/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: (cols: string, opts?: { count?: string }) => readQuery().select(cols, opts),
      update: (patch: Partial<Row>) => ({
        eq: (_col: string, id: string) => {
          const row = state.rows.find((r) => r.id === id);
          if (row) Object.assign(row, patch);
          return Promise.resolve({ error: null });
        },
      }),
    }),
  },
}));

vi.mock("../src/lib/autofix/auto-fix.js", () => ({ processAutoFix: processAutoFixMock }));

// Inverted end (end before start): invalid under every validator rule.
function invalidRow(i: number): Row {
  return {
    id: `id-${i}`,
    title: `Event ${i}`,
    source: "nlb",
    start_time: "2027-01-01T10:00:00.000Z",
    end_time: "2027-01-01T09:00:00.000Z",
    raw_date_text: `1 Jan 2027 ${i}`,
    review_status: null,
    created_at: "2026-12-01T19:00:00.000Z",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.rows = Array.from({ length: 1500 }, (_, i) => invalidRow(i));
  state.failRead = false;
  state.orders = [];
  state.selects = [];
  processAutoFixMock.mockResolvedValue({ resolved: false, answer: { kind: "skipped" } });
});

describe("runValidationAndAutoFix paging", () => {
  it("validates every candidate past the 1000-row clamp", async () => {
    const { runValidationAndAutoFix } = await import("../src/audit.js");
    await runValidationAndAutoFix();

    expect(processAutoFixMock).toHaveBeenCalledTimes(1500);
    expect(state.rows.every((r) => r.review_status === "needs_review")).toBe(true);
  });

  it("orders each page by a unique id tiebreaker", async () => {
    const { runValidationAndAutoFix } = await import("../src/audit.js");
    await runValidationAndAutoFix();

    expect(state.orders.length).toBeGreaterThan(0);
    for (const cols of state.orders) expect(cols.at(-1)).toBe("id");
  });

  it("throws on a failed read instead of reporting no events", async () => {
    state.failRead = true;
    const { runValidationAndAutoFix } = await import("../src/audit.js");

    await expect(runValidationAndAutoFix()).rejects.toThrow(/boom/);
    expect(processAutoFixMock).not.toHaveBeenCalled();
  });
});

// #277: ended events stay `status = active` (the Past archive lists them), so
// an end in the past is not a sign the stored date is wrong.
describe("runValidationAndAutoFix on ended rows (#277)", () => {
  // An nlb talk on Sun 1 Nov 2026, 10am to 12pm SGT, stored right.
  const endedRow: Row = {
    id: "ended-ok",
    title: "Library talk",
    source: "nlb",
    start_time: "2026-11-01T02:00:00.000Z",
    end_time: "2026-11-01T04:00:00.000Z",
    raw_date_text: "Sun, 1 Nov 2026, 10:00am - 12:00pm",
    review_status: null,
    // First stored by the 03:00 SGT scrape of 21 Oct, before it took place.
    created_at: "2026-10-20T19:00:00.000Z",
  };

  it("leaves an ended row whose dates are right alone", async () => {
    state.rows = [{ ...endedRow }];
    const { runValidationAndAutoFix } = await import("../src/audit.js");
    await runValidationAndAutoFix();

    expect(processAutoFixMock).not.toHaveBeenCalled();
    expect(state.rows[0].review_status).toBeNull();
  });

  it("still sends an ended row whose start lost its time", async () => {
    // Start fell to SGT midnight while the text names 10:00am.
    state.rows = [{ ...endedRow, id: "ended-lost-time", start_time: "2026-10-31T16:00:00.000Z" }];
    const { runValidationAndAutoFix } = await import("../src/audit.js");
    await runValidationAndAutoFix();

    expect(processAutoFixMock).toHaveBeenCalledTimes(1);
    expect(state.rows[0].review_status).toBe("needs_review");
  });

  it("sends a row that was already over when first stored to autofix", async () => {
    // Scraped 11 Dec as "Sat 15 Jan", stored in 2026 instead of 2027.
    state.rows = [
      {
        ...endedRow,
        id: "stored-past",
        start_time: "2026-01-15T02:00:00.000Z",
        end_time: "2026-01-15T04:00:00.000Z",
        raw_date_text: "Sat 15 Jan, 10:00am - 12:00pm",
        created_at: "2026-12-10T19:00:00.000Z",
      },
    ];
    const { runValidationAndAutoFix } = await import("../src/audit.js");
    await runValidationAndAutoFix();

    expect(processAutoFixMock).toHaveBeenCalledWith("nlb", "Sat 15 Jan, 10:00am - 12:00pm");
    expect(state.rows[0].review_status).toBe("needs_review");
  });

  it("reads created_at, which the stored-past check needs", async () => {
    state.rows = [{ ...endedRow }];
    const { runValidationAndAutoFix } = await import("../src/audit.js");
    await runValidationAndAutoFix();

    expect(state.selects.every((cols) => cols.split(/,\s*/).includes("created_at"))).toBe(true);
    expect(state.selects.length).toBeGreaterThan(0);
  });
});
