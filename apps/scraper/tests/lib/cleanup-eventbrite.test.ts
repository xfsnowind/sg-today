import { describe, it, expect, vi, beforeEach } from "vitest";

// Per-test supabase chain stub. Tests overwrite `selectResult` and
// observe `updateCalls` to assert the prune behaviour.
let selectResult: {
  data: Array<{ id: string; source_url: string | null }> | null;
  error: unknown;
} = {
  data: [],
  error: null,
};
const updateCalls: { id: string; status: string }[] = [];

vi.mock("../../src/lib/supabase.js", () => {
  function selectChain() {
    let pendingStatus: string | null = null;
    const chain: Record<string, unknown> = {};
    chain.eq = (col: string, val: string) => {
      if (col === "id" && pendingStatus) {
        updateCalls.push({ id: val, status: pendingStatus });
        return Promise.resolve({ error: null });
      }
      return chain;
    };
    chain.or = () => chain;
    chain.lt = () => chain;
    chain.limit = () => Promise.resolve(selectResult);
    chain.single = () => Promise.resolve({ data: null });
    chain.delete = () => chain;
    chain.update = (payload: { status: string }) => {
      pendingStatus = payload.status;
      return chain;
    };
    chain.select = () => chain;
    return chain;
  }
  return {
    supabase: {
      from: () => selectChain(),
    },
  };
});

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { pruneCancelledEventbriteEvents } from "../../src/lib/cleanup-eventbrite.js";

beforeEach(() => {
  selectResult = { data: [], error: null };
  updateCalls.length = 0;
  mockFetch.mockReset();
});

describe("pruneCancelledEventbriteEvents", () => {
  it("returns zero when no events", async () => {
    selectResult = { data: [], error: null };
    const r = await pruneCancelledEventbriteEvents();
    expect(r).toEqual({ checked: 0, cancelled: 0 });
  });

  it("marks 404 events as cancelled", async () => {
    selectResult = {
      data: [
        { id: "a", source_url: "https://www.eventbrite.sg/e/111?aff=sgtoday" },
        { id: "b", source_url: "https://www.eventbrite.sg/e/222?aff=sgtoday" },
      ],
      error: null,
    };
    mockFetch.mockResolvedValueOnce({ status: 404 }).mockResolvedValueOnce({ status: 200 });

    const r = await pruneCancelledEventbriteEvents();
    expect(r.checked).toBe(2);
    expect(r.cancelled).toBe(1);
    expect(updateCalls).toEqual([{ id: "a", status: "cancelled" }]);
  });

  it("strips ?aff/utm querystring before HEAD request", async () => {
    selectResult = {
      data: [
        {
          id: "a",
          source_url: "https://www.eventbrite.sg/e/111?aff=sgtoday&utm_source=x",
        },
      ],
      error: null,
    };
    mockFetch.mockResolvedValueOnce({ status: 200 });

    await pruneCancelledEventbriteEvents();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe("https://www.eventbrite.sg/e/111");
  });

  it("silently skips network errors (no cancel)", async () => {
    selectResult = {
      data: [{ id: "a", source_url: "https://www.eventbrite.sg/e/111" }],
      error: null,
    };
    mockFetch.mockRejectedValueOnce(new Error("ETIMEDOUT"));

    const r = await pruneCancelledEventbriteEvents();
    expect(r.cancelled).toBe(0);
    expect(updateCalls).toHaveLength(0);
  });

  it("skips rows with null source_url", async () => {
    selectResult = {
      data: [{ id: "a", source_url: null }],
      error: null,
    };
    const r = await pruneCancelledEventbriteEvents();
    expect(r.checked).toBe(1);
    expect(r.cancelled).toBe(0);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("returns zero when DB query errors", async () => {
    selectResult = { data: null, error: { message: "boom" } };
    const r = await pruneCancelledEventbriteEvents();
    expect(r).toEqual({ checked: 0, cancelled: 0 });
  });
});
