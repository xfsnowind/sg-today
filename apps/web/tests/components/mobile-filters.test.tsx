import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MobileFilters } from "@/components/mobile-filters";

const trackEventMock = vi.fn();
vi.mock("@sg-today/analytics", () => ({
  trackEvent: (name: string, params: Record<string, unknown>) => trackEventMock(name, params),
}));

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (ns: string) => (key: string) => {
    const flat: Record<string, Record<string, string>> = {
      filters: {
        today: "Today",
        tomorrow: "Tomorrow",
        weekend: "This Weekend",
        week: "This Week",
        nextWeek: "Next Week",
        past: "Past Events",
        more: "More ▾",
        dateFilterAriaLabel: "Date filter",
        categoryFilterAriaLabel: "Category filter",
        eventCategoriesAriaLabel: "Event categories",
        all: "All",
        music: "Music & Nightlife",
        arts: "Arts & Culture",
        food: "Food & Drink",
        sports: "Sports & Fitness",
        family: "Family & Kids",
        workshops: "Workshops & Classes",
        others: "Others",
        customRange: "Custom dates",
      },
      // Shared <DateRangePicker> copy — only the keys the trigger needs.
      dateRange: {
        trigger: "Pick dates…",
        ariaLabel: "Filter by dates",
        ariaDialog: "Choose dates",
      },
    };
    return flat[ns]?.[key] ?? key;
  },
}));

const FAKE_NOW = new Date("2026-04-15T06:00:00Z");

beforeEach(() => {
  trackEventMock.mockClear();
});

describe("<MobileFilters>", () => {
  it("does NOT render the active dot when filters are at default values (audit #120)", () => {
    const { container } = render(
      <MobileFilters
        date="today"
        category="all"
        onDateChange={() => {}}
        onCategoryChange={() => {}}
        mockNow={FAKE_NOW}
      />,
    );
    // Two SelectPills, both default — dot has shadow-[0_0_0_2px_rgba(255,255,255,0.25)]
    expect(container.querySelectorAll(".rounded-full.bg-white").length).toBe(0);
  });

  it("renders an active dot on the date pill when date != today (audit #120)", () => {
    const { container } = render(
      <MobileFilters
        date="weekend"
        category="all"
        onDateChange={() => {}}
        onCategoryChange={() => {}}
        mockNow={FAKE_NOW}
      />,
    );
    // Exactly one dot (date pill)
    expect(container.querySelectorAll(".rounded-full.bg-white").length).toBe(1);
  });

  it("renders an active dot on the category pill when category != all (audit #120)", () => {
    const { container } = render(
      <MobileFilters
        date="today"
        category="music"
        onDateChange={() => {}}
        onCategoryChange={() => {}}
        mockNow={FAKE_NOW}
      />,
    );
    expect(container.querySelectorAll(".rounded-full.bg-white").length).toBe(1);
  });

  it("fires mobile_filter_open onFocus with filter_type=date (audit #140)", () => {
    render(
      <MobileFilters
        date="today"
        category="all"
        onDateChange={() => {}}
        onCategoryChange={() => {}}
        mockNow={FAKE_NOW}
      />,
    );
    const dateSelect = screen.getByLabelText("Date filter");
    fireEvent.focus(dateSelect);
    expect(trackEventMock).toHaveBeenCalledWith("mobile_filter_open", {
      filter_type: "date",
    });
  });

  it("fires mobile_filter_open onFocus with filter_type=category (audit #140)", () => {
    render(
      <MobileFilters
        date="today"
        category="all"
        onDateChange={() => {}}
        onCategoryChange={() => {}}
        mockNow={FAKE_NOW}
      />,
    );
    const categorySelect = screen.getByLabelText("Category filter");
    fireEvent.focus(categorySelect);
    expect(trackEventMock).toHaveBeenCalledWith("mobile_filter_open", {
      filter_type: "category",
    });
  });

  // Issue #45 — custom date range on mobile. When a range is active the date
  // <select> shows a "Custom dates" sentinel option (the native select can't
  // render "no selection") and picking any real preset hands control back to
  // onDateChange, whose caller clears the range.
  describe("date range (issue #45)", () => {
    const range = { from: "2026-04-18", to: "2026-04-19" };

    it("renders the range-picker trigger when onRangeChange is provided", () => {
      render(
        <MobileFilters
          date="today"
          category="all"
          onDateChange={() => {}}
          onCategoryChange={() => {}}
          mockNow={FAKE_NOW}
          range={{ from: null, to: null }}
          onRangeChange={() => {}}
        />,
      );
      expect(screen.getByRole("button", { name: "Filter by dates" })).toBeInTheDocument();
    });

    it("shows the Custom dates sentinel as the selected date option while a range is active", () => {
      render(
        <MobileFilters
          date="today"
          category="all"
          onDateChange={() => {}}
          onCategoryChange={() => {}}
          mockNow={FAKE_NOW}
          range={range}
          onRangeChange={() => {}}
        />,
      );
      const dateSelect = screen.getByLabelText("Date filter") as HTMLSelectElement;
      expect(dateSelect.value).toBe("custom-range");
      expect(screen.getByRole("option", { name: "Custom dates" })).toBeInTheDocument();
    });

    it("omits the sentinel option when no range is active", () => {
      render(
        <MobileFilters
          date="today"
          category="all"
          onDateChange={() => {}}
          onCategoryChange={() => {}}
          mockNow={FAKE_NOW}
          range={{ from: null, to: null }}
          onRangeChange={() => {}}
        />,
      );
      expect(screen.queryByRole("option", { name: "Custom dates" })).not.toBeInTheDocument();
    });

    it("selecting a real preset from the sentinel state calls onDateChange", () => {
      const onDateChange = vi.fn();
      render(
        <MobileFilters
          date="today"
          category="all"
          onDateChange={onDateChange}
          onCategoryChange={() => {}}
          mockNow={FAKE_NOW}
          range={range}
          onRangeChange={() => {}}
        />,
      );
      fireEvent.change(screen.getByLabelText("Date filter"), { target: { value: "tomorrow" } });
      expect(onDateChange).toHaveBeenCalledWith("tomorrow");
    });

    it("marks the date pill active while a range is applied", () => {
      const { container } = render(
        <MobileFilters
          date="today"
          category="all"
          onDateChange={() => {}}
          onCategoryChange={() => {}}
          mockNow={FAKE_NOW}
          range={range}
          onRangeChange={() => {}}
        />,
      );
      // Active dot on the date pill (same cue as a non-default preset).
      expect(container.querySelectorAll(".rounded-full.bg-white").length).toBe(1);
    });
  });
});
