import { describe, expect, it, vi } from "vitest";

vi.mock("@/i18n/navigation", () => ({ Link: () => null }));

import { emptyStateOf } from "@/app/[locale]/_home/home-empty-state";

const shown = (patch: Partial<Parameters<typeof emptyStateOf>[0]> = {}) =>
  emptyStateOf({
    eventCount: 0,
    concertCount: 0,
    loading: false,
    fetchError: false,
    search: "",
    ...patch,
  });

describe("emptyStateOf", () => {
  it("says nothing while cards are on screen, also when the last read failed", () => {
    expect(shown({ eventCount: 1 })).toBeNull();
    expect(shown({ eventCount: 1, fetchError: true })).toBeNull();
  });

  it("leaves the first words to the loading overlay", () => {
    expect(shown({ loading: true, search: "art" })).toBeNull();
  });

  it("reports a failed read before a search that found nothing", () => {
    expect(shown({ fetchError: true, search: "art" })).toEqual({ kind: "error" });
    expect(shown({ fetchError: true, search: "bts", concertCount: 1 })).toEqual({ kind: "error" });
  });

  it("names the search that found nothing, unless a concert answers it", () => {
    expect(shown({ search: "art" })).toEqual({ kind: "noMatch", term: "art" });
    expect(shown({ search: "bts", concertCount: 1 })).toBeNull();
  });

  it("without a search the concert rail answers nothing", () => {
    expect(shown({ concertCount: 8 })).toEqual({ kind: "nothing" });
  });
});
