/**
 * #357: the "More ▾" button of the category tabs and of the date pills opens a
 * list of filter buttons. That is a disclosure, not an ARIA menu: the button
 * must not announce aria-haspopup="menu" (a screen reader promises arrow keys
 * and menuitems that are not there), it names the list it opens with
 * aria-controls, and Escape closes the list and leaves focus on the button.
 * The mobile ••• on an event card opens a role="dialog", so it announces one.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => import("../helpers/intl").then((m) => m.nextIntl("en")));
vi.mock("@sg-today/analytics", () => ({ trackEvent: vi.fn() }));

import { CategoryTabs } from "@/components/category-tabs";
import { DatePills } from "@/components/date-pills";
import { EventCard } from "@/components/event-card";
import { RenderClockOverride } from "@/lib/render-clock";
import { makeEvent } from "../helpers/event";

// jsdom has no layout. A 300px strip of 100px pills overflows into "More".
const restore: Array<() => void> = [];
beforeAll(() => {
  for (const [prop, value] of [
    ["clientWidth", 300],
    ["offsetWidth", 100],
  ] as const) {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop);
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
    restore.push(() => original && Object.defineProperty(HTMLElement.prototype, prop, original));
  }
});
afterAll(() => restore.forEach((r) => r()));

const STRIPS = [
  {
    name: "CategoryTabs",
    renderStrip: (onChange: (v: string) => void) =>
      render(<CategoryTabs active="all" onChange={onChange} />),
    overflowItem: "Others",
    value: "others",
  },
  {
    name: "DatePills",
    renderStrip: (onChange: (v: string) => void) =>
      render(
        <RenderClockOverride now={new Date("2026-04-22T06:00:00Z")}>
          <DatePills active="today" onChange={onChange} />
        </RenderClockOverride>,
      ),
    overflowItem: "Past Events",
    value: "past",
  },
];

describe.each(STRIPS)("$name More button (#357)", ({ renderStrip, overflowItem, value }) => {
  function openMore(onChange: (v: string) => void = () => {}) {
    renderStrip(onChange);
    const more = screen.getByRole("button", { name: /More/ });
    fireEvent.click(more);
    return more;
  }

  it("control: the strip overflows and More opens its hidden options", () => {
    const more = openMore();
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: new RegExp(overflowItem) })).toBeInTheDocument();
  });

  it("does not announce a menu: the list is plain filter buttons", () => {
    const more = openMore();
    expect(more).not.toHaveAttribute("aria-haspopup");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("names the list it opens with aria-controls", () => {
    const more = openMore();
    const id = more.getAttribute("aria-controls");
    expect(id).toBeTruthy();
    const list = document.getElementById(id!);
    expect(list).not.toBeNull();
    expect(list).toContainElement(screen.getByRole("button", { name: new RegExp(overflowItem) }));
  });

  it("Escape on the button closes the list and keeps focus there", () => {
    const more = openMore();
    more.focus();
    fireEvent.keyDown(more, { key: "Escape" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: new RegExp(overflowItem) })).toBeNull();
    expect(more).toHaveFocus();
  });

  it("Escape on an option closes the list and returns focus to the button", () => {
    const more = openMore();
    const item = screen.getByRole("button", { name: new RegExp(overflowItem) });
    item.focus();
    fireEvent.keyDown(item, { key: "Escape" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(more).toHaveFocus();
  });

  it("clicking an option still selects it and closes the list", () => {
    const onChange = vi.fn();
    const more = openMore(onChange);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(overflowItem) }));
    expect(onChange).toHaveBeenCalledWith(value);
    expect(more).toHaveAttribute("aria-expanded", "false");
  });
});

describe("EventCard mobile ••• (#357)", () => {
  it("announces the dialog it opens", () => {
    render(<EventCard event={makeEvent()} />);
    const trigger = screen.getByRole("button", { name: "More actions" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
