/**
 * The pills and the section headings take their day from Singapore, not from the
 * visitor's own zone: on a Friday evening in New York it is Saturday there.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => import("../helpers/intl").then((m) => m.nextIntl("en")));
vi.mock("@/components/event-grid", () => ({ EventGrid: () => null }));

import { getDateLabels } from "@/components/date-pills";
import { TimeSections } from "@/components/time-section";
import { RenderClockOverride } from "@/lib/render-clock";
import { makeEvent } from "../helpers/event";

const weekPill = (now: string) => getDateLabels(new Date(now)).map((o) => o.value)[3];

describe("the week pill of getDateLabels", () => {
  it.each([
    ["2026-12-25T23:59:00+08:00", "week"], // Friday
    ["2026-12-26T00:00:00+08:00", "next-week"], // Saturday, Friday in UTC
    ["2026-12-27T23:59:00+08:00", "next-week"], // Sunday
    ["2026-12-28T00:00:00+08:00", "week"], // Monday, Sunday in UTC
  ])("at %s is %s", (now, pill) => {
    expect(weekPill(now)).toBe(pill);
  });
});

describe("the day headings of TimeSections", () => {
  afterEach(cleanup);

  const headings = (now: string) => {
    const events = ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"].map((day) =>
      makeEvent({ id: day, start_time: `${day}T19:00:00+08:00`, end_time: null }),
    );
    render(
      <RenderClockOverride now={new Date(now)}>
        <TimeSections events={events} dateFilter="range" />
      </RenderClockOverride>,
    );
    return screen.getAllByRole("region").map((s) => s.getAttribute("aria-label"));
  };

  it("names today and tomorrow just after midnight in Singapore, across the year", () => {
    expect(headings("2026-12-31T00:30:00+08:00")).toEqual([
      "Wednesday, 30 Dec",
      "Today",
      "Tomorrow",
      "Saturday, 2 Jan",
    ]);
  });

  it("holds them until the next midnight", () => {
    expect(headings("2026-12-31T23:59:00+08:00").slice(1, 3)).toEqual(["Today", "Tomorrow"]);
  });
});
