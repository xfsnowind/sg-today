import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => import("../helpers/next-navigation"));
const track = vi.hoisted(() => vi.fn());
vi.mock("@sg-today/analytics", () => ({ trackEvent: track }));

import { parseDayRange } from "@sg-today/types";
import { useHomeFilters } from "@/app/[locale]/_home/use-home-filters";

const open = (query: string) => {
  window.history.replaceState(null, "", query ? `/?${query}` : "/");
  return renderHook(() =>
    useHomeFilters({ initial: {}, mockDate: undefined, onFilterUsed: () => {} }),
  ).result;
};

beforeEach(() => track.mockClear());

describe("useHomeFilters", () => {
  it("two picks before a render add up in the URL, the view and the report", () => {
    const home = open("");
    act(() => {
      home.current.applyRange(parseDayRange("2026-04-20", null));
      home.current.apply({ category: "arts" });
      home.current.apply({ date: "week" });
    });
    expect(window.location.search).toBe("?date=week&category=arts");
    expect(home.current.filters).toEqual({
      when: { kind: "preset", date: "week" },
      category: "arts",
    });
    expect(track.mock.calls.at(-2)).toEqual([
      "filter_change",
      expect.objectContaining({ filter_type: "date", old_value: "range", new_value: "week" }),
    ]);
  });

  it("a pick keeps a search the nav wrote since the last render", () => {
    const home = open("");
    act(() => {
      window.history.replaceState(null, "", "/?search=jazz");
      home.current.apply({ category: "music" });
    });
    expect(window.location.search).toBe("?category=music&search=jazz");
    expect(home.current.search).toBe("jazz");
  });

  it("clearSearch drops the search from the URL and the view", () => {
    const home = open("search=jazz&category=music");
    expect(home.current.search).toBe("jazz");
    act(() => home.current.clearSearch());
    expect(window.location.search).toBe("?category=music");
    expect(home.current.search).toBe("");
  });
});
