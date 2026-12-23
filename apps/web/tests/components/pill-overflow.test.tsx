/**
 * How many pills the category tabs and the date pills show in their row, and
 * which ones go behind "More". jsdom has no layout, so the widths are given:
 * 100px a pill, 60px for More, 8px between them.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The same `t` on every render, as next-intl gives: a new one is a new list of
// pills, and the row would measure again on its own.
vi.mock("next-intl", async () => {
  const intl = await import("../helpers/intl").then((m) => m.nextIntl("en"));
  const t = intl.useTranslations("filters");
  return { ...intl, useTranslations: () => t };
});

import { CategoryTabs } from "@/components/category-tabs";
import { DatePills } from "@/components/date-pills";
import { RenderClockOverride } from "@/lib/render-clock";

let rowWidth = 0;
function widthOf(el: HTMLElement): number {
  const text = el.textContent ?? "";
  if (text.startsWith("More")) return 60;
  if (text.startsWith("Pick dates")) return text.length > 12 ? 250 : 150;
  return text.includes("·") ? 140 : 100;
}

const observers = new Set<() => void>();
class FakeResizeObserver {
  constructor(private readonly changed: () => void) {}
  observe() {
    observers.add(this.changed);
  }
  unobserve() {}
  disconnect() {
    observers.delete(this.changed);
  }
}
const resizeRow = (width: number) =>
  act(() => {
    rowWidth = width;
    observers.forEach((changed) => changed());
  });

const restore: (() => void)[] = [];
beforeAll(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  for (const [prop, get] of [
    ["clientWidth", () => rowWidth],
    [
      "offsetWidth",
      function (this: HTMLElement) {
        return widthOf(this);
      },
    ],
  ] as const) {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop);
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get });
    restore.push(() => {
      if (original) Object.defineProperty(HTMLElement.prototype, prop, original);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
    });
  }
});
afterAll(() => {
  restore.forEach((undo) => undo());
  vi.unstubAllGlobals();
});
beforeEach(() => observers.clear());

/** The names on the row, without the emoji in front of a category. */
const row = () =>
  screen.getAllByRole("button").map((el) => el.textContent!.replace(/^[^\p{L}]+/u, ""));

describe("CategoryTabs", () => {
  const ALL = [
    "All",
    "Music & Nightlife",
    "Arts & Culture",
    "Food & Drink",
    "Sports & Fitness",
    "Family & Kids",
    "Tech",
    "Workshops & Classes",
    "Others",
  ];
  const show = (width: number, active = "all") => {
    rowWidth = width;
    render(<CategoryTabs active={active} onChange={() => {}} />);
  };

  it.each([
    // Nine pills and eight gaps are 964px.
    [964, ALL],
    [963, [...ALL.slice(0, 8), "More ▾"]],
    // Two pills, More and the gaps between the three are 276px.
    [276, ["All", "Music & Nightlife", "More ▾"]],
    [275, ["All", "More ▾"]],
    [100, ["More ▾"]],
  ])("in %ipx", (width, names) => {
    show(width);
    expect(row()).toEqual(names);
  });

  it("the active category takes the last place in the row", () => {
    show(276, "tech");
    expect(row()).toEqual(["All", "Tech", "More ▾"]);
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    expect(row().slice(3)).toEqual([
      "Arts & Culture",
      "Food & Drink",
      "Sports & Fitness",
      "Family & Kids",
      "Music & Nightlife",
      "Workshops & Classes",
      "Others",
    ]);
  });

  it("follows the width of the row", () => {
    show(276);
    resizeRow(964);
    expect(row()).toEqual(ALL);
    resizeRow(275);
    expect(row()).toEqual(["All", "More ▾"]);
    // A row that is not laid out says nothing about what fits.
    resizeRow(0);
    expect(row()).toEqual(["All", "More ▾"]);
  });
});

describe("DatePills", () => {
  const ALL = ["Today", "Tomorrow", "This Weekend", "This Week", "Past Events"];
  // Wednesday 15 April 2026, 14:00 SGT.
  const strip = (props: Partial<React.ComponentProps<typeof DatePills>> = {}) => (
    <RenderClockOverride now={new Date("2026-04-15T06:00:00Z")}>
      <DatePills active="today" onChange={() => {}} {...props} />
    </RenderClockOverride>
  );
  const picker = (label = "Pick dates") => <button type="button">{label}</button>;

  it("leaves room for the picker behind the pills", () => {
    // Five pills and their gaps are 532px, the picker and its gap 158px.
    rowWidth = 690;
    render(strip({ trailing: picker() }));
    expect(row()).toEqual([...ALL, "Pick dates"]);
    resizeRow(689);
    expect(row()).toEqual([...ALL.slice(0, 4), "More ▾", "Pick dates"]);
  });

  it("measures again when the picker's label grows", () => {
    rowWidth = 690;
    const { rerender } = render(strip({ trailing: picker() }));
    rerender(strip({ trailing: picker("Pick dates 11 Jul → 12 Jul") }));
    expect(row()).toEqual([...ALL.slice(0, 3), "More ▾", "Pick dates 11 Jul → 12 Jul"]);
  });

  it("measures again when the active pill gets a count", () => {
    rowWidth = 690;
    const { rerender } = render(strip({ trailing: picker() }));
    rerender(strip({ trailing: picker(), count: 78 }));
    expect(row()).toEqual(["Today · 78", ...ALL.slice(1, 4), "More ▾", "Pick dates"]);
  });

  it("the active preset takes the last place in the row", () => {
    rowWidth = 276;
    render(strip({ active: "past" }));
    expect(row()).toEqual(["Today", "Past Events", "More ▾"]);
  });
});
