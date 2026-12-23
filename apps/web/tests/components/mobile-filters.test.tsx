import type { ComponentProps } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { parseDayRange } from "@sg-today/types";
import { MobileFilters } from "@/components/mobile-filters";
import { RenderClockOverride } from "@/lib/render-clock";

const trackEventMock = vi.fn();
vi.mock("@sg-today/analytics", () => ({
  trackEvent: (name: string, params: Record<string, unknown>) => trackEventMock(name, params),
}));

// The pills, their options and the range trigger read the shipped copy.
vi.mock("next-intl", () => import("../helpers/intl").then((m) => m.nextIntl("en")));

const FAKE_NOW = new Date("2026-04-15T06:00:00Z");

function renderFilters(props: Partial<ComponentProps<typeof MobileFilters>> = {}) {
  return render(
    <RenderClockOverride now={FAKE_NOW}>
      <MobileFilters
        date="today"
        category="all"
        onDateChange={() => {}}
        onCategoryChange={() => {}}
        {...props}
      />
    </RenderClockOverride>,
  );
}

// Audit #120's cue that a filter is applied: a dot drawn inside the pill whose
// native <select> carries `label`. It is decorative (aria-hidden), so there is
// no role or name to find it by; it is the one aria-hidden element a pill has.
function hasActiveDot(label: string): boolean {
  const pill = screen.getByLabelText(label).parentElement!;
  return pill.querySelector('[aria-hidden="true"]') !== null;
}

beforeEach(() => {
  trackEventMock.mockClear();
});

describe("<MobileFilters>", () => {
  it.each([
    {
      title: "does NOT render the active dot when filters are at default values (audit #120)",
      props: {},
      dateDot: false,
      categoryDot: false,
    },
    {
      title: "renders an active dot on the date pill when date != today (audit #120)",
      props: { date: "weekend" as const },
      dateDot: true,
      categoryDot: false,
    },
    {
      title: "renders an active dot on the category pill when category != all (audit #120)",
      props: { category: "music" },
      dateDot: false,
      categoryDot: true,
    },
  ])("$title", ({ props, dateDot, categoryDot }) => {
    renderFilters(props);
    expect(hasActiveDot("Date filter")).toBe(dateDot);
    expect(hasActiveDot("Category filter")).toBe(categoryDot);
  });

  it("fires mobile_filter_open onFocus with filter_type=date (audit #140)", () => {
    renderFilters();
    fireEvent.focus(screen.getByLabelText("Date filter"));
    expect(trackEventMock).toHaveBeenCalledWith("mobile_filter_open", {
      filter_type: "date",
    });
  });

  it("fires mobile_filter_open onFocus with filter_type=category (audit #140)", () => {
    renderFilters();
    fireEvent.focus(screen.getByLabelText("Category filter"));
    expect(trackEventMock).toHaveBeenCalledWith("mobile_filter_open", {
      filter_type: "category",
    });
  });

  // Issue #45 — custom date range on mobile. When a range is active the date
  // <select> shows a "Custom dates" sentinel option (the native select can't
  // render "no selection") and picking any real preset hands control back to
  // onDateChange, whose caller clears the range.
  describe("date range (issue #45)", () => {
    const range = parseDayRange("2026-04-18", "2026-04-19");
    const noRange = { from: null, to: null };

    it("renders the range-picker trigger when onRangeChange is provided", () => {
      renderFilters({ range: noRange, onRangeChange: () => {} });
      expect(screen.getByRole("button", { name: "Filter by dates" })).toBeInTheDocument();
    });

    it("shows the Custom dates sentinel as the selected date option while a range is active", () => {
      renderFilters({ range, onRangeChange: () => {} });
      const dateSelect = screen.getByLabelText("Date filter") as HTMLSelectElement;
      expect(dateSelect.value).toBe("custom-range");
      expect(screen.getByRole("option", { name: "Custom dates" })).toBeInTheDocument();
    });

    it("omits the sentinel option when no range is active", () => {
      renderFilters({ range: noRange, onRangeChange: () => {} });
      expect(screen.queryByRole("option", { name: "Custom dates" })).not.toBeInTheDocument();
    });

    it("selecting a real preset from the sentinel state calls onDateChange", () => {
      const onDateChange = vi.fn();
      renderFilters({ onDateChange, range, onRangeChange: () => {} });
      fireEvent.change(screen.getByLabelText("Date filter"), { target: { value: "tomorrow" } });
      expect(onDateChange).toHaveBeenCalledWith("tomorrow");
    });

    it("marks the date pill active while a range is applied", () => {
      renderFilters({ range, onRangeChange: () => {} });
      // Same cue as a non-default preset.
      expect(hasActiveDot("Date filter")).toBe(true);
      expect(hasActiveDot("Category filter")).toBe(false);
    });
  });
});
