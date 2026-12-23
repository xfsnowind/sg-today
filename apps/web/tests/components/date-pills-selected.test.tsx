/**
 * #489: which day the homepage list is filtered by was shown by colour alone, so
 * a screen reader could not tell. The chosen pill says it is pressed, in the row
 * and in the More list.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => import("../helpers/intl").then((m) => m.nextIntl("en")));

import { DatePills } from "@/components/date-pills";

const WEDNESDAY = new Date("2026-04-22T06:00:00Z");

/** The names of the pills that announce themselves as pressed. */
const pressed = () =>
  screen.queryAllByRole("button", { pressed: true }).map((b) => b.textContent?.trim());

/** jsdom has no layout: a row of `width` px holding pills of 100 px each. */
function layout(width: number) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DatePills: the chosen day is announced", () => {
  it("marks only the chosen pill as pressed", () => {
    render(<DatePills active="tomorrow" onChange={() => {}} mockNow={WEDNESDAY} />);
    expect(pressed()).toEqual(["Tomorrow"]);
    expect(screen.getByRole("button", { name: "Today", pressed: false })).toBeTruthy();
  });

  it("marks none while a custom date range is applied", () => {
    render(<DatePills active={null} onChange={() => {}} mockNow={WEDNESDAY} />);
    expect(pressed()).toEqual([]);
  });

  it("says which options of the More list are not chosen", () => {
    layout(300);
    render(<DatePills active="today" onChange={() => {}} mockNow={WEDNESDAY} />);
    fireEvent.click(screen.getByRole("button", { name: /^More/ }));
    expect(screen.getByRole("button", { name: "Past Events", pressed: false })).toBeTruthy();
    expect(pressed()).toEqual(["Today"]);
  });
});
