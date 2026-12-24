import { describe, expect, it } from "vitest";
import {
  buildHomeQueries,
  mergeConcertReads,
  type HomeView,
} from "@/app/[locale]/_home/home-queries";
import { parseDayRange } from "@sg-today/types";
import { makeEvent } from "../helpers/event";

const view = (patch: Partial<HomeView> = {}): HomeView => ({
  dateView: "weekend",
  from: null,
  to: null,
  category: "all",
  search: "",
  mockDate: undefined,
  ...patch,
});

describe("buildHomeQueries", () => {
  it("passes no category for 'all' and no search for an empty one", () => {
    const queries = Object.values(buildHomeQueries(view(), 0));
    expect(queries).toHaveLength(3);
    for (const query of queries) {
      expect(query.category).toBeUndefined();
      expect(query.search).toBeUndefined();
    }
  });

  it("narrows all three reads by category and search together", () => {
    for (const query of Object.values(
      buildHomeQueries(view({ category: "music", search: "jazz" }), 0),
    )) {
      expect(query).toMatchObject({ category: "music", search: "jazz" });
    }
  });

  it("bounds only the list by date and offset", () => {
    const { list, concerts, headliners } = buildHomeQueries(view(), 200);
    expect(list).toMatchObject({ date: "weekend", offset: 200 });
    for (const rail of [concerts, headliners]) {
      expect(rail).not.toHaveProperty("date");
      expect(rail).not.toHaveProperty("from");
      expect(rail).not.toHaveProperty("offset");
    }
  });

  it("reads a range as today with its bounds", () => {
    const range = view({ dateView: "range", ...parseDayRange("2026-04-20", "2026-04-21") });
    expect(buildHomeQueries(range, 0).list).toMatchObject({
      date: "today",
      from: "2026-04-20",
      to: "2026-04-21",
    });
  });
});

describe("mergeConcertReads", () => {
  it("keeps a headliner that is in both reads once, in its release-order place", () => {
    const [bts, recital, jay] = ["bts", "recital", "jay"].map((id) => makeEvent({ id }));
    expect(mergeConcertReads([bts, recital], [jay, bts]).map((e) => e.id)).toEqual([
      "bts",
      "recital",
      "jay",
    ]);
  });
});
