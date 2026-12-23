import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { DateRangePicker, parseRangeParams } from "@/components/date-range-picker";
import { VisitDatePicker } from "@/app/[locale]/exhibitions/visit-date-picker";
import { RenderClockOverride } from "@/lib/render-clock";

const trackEventMock = vi.fn();
vi.mock("@sg-today/analytics", () => ({
  trackEvent: (name: string, params: Record<string, unknown>) => trackEventMock(name, params),
}));

// Both consumers share one key set; the namespace decides the copy. The mock
// mirrors that: same keys under "dateRange" (home) and "exhibitions.visitDate".
function tTable(prefix: string): Record<string, string> {
  return {
    trigger: `${prefix}:trigger`,
    triggerFrom: "From {date}",
    triggerUntil: "Until {date}",
    triggerRange: "{from} → {to}",
    triggerSingleDay: "{date}",
    ariaLabel: `${prefix}:aria`,
    ariaDialog: `${prefix}:dialog`,
    heading: `${prefix}:heading`,
    subtitle: "subtitle",
    today: "Today",
    thisWeekend: "This weekend",
    next7days: "Next 7 days",
    next30days: "Next 30 days",
    apply: "Apply",
    cancel: "Cancel",
    clear: "Clear",
    preview: "{from} → {to} · {nights} nights",
    previewSameDay: "same day",
    previewOpenFrom: "Open-ended from {date}",
    previewEndBy: "Anything ending by {date}",
    previewPickRange: "Pick a single date or a range.",
    errInvalidRange: "From must be on or before To.",
    errOutOfBounds: "Pick dates between {min} and {max}.",
    prevMonth: "Previous month",
    nextMonth: "Next month",
  };
}

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (ns: string) => {
    const tables: Record<string, Record<string, string>> = {
      dateRange: tTable("home"),
      "exhibitions.visitDate": tTable("exhibitions"),
    };
    return (key: string, params?: Record<string, unknown>) => {
      let out = tables[ns]?.[key] ?? key;
      for (const [k, v] of Object.entries(params ?? {})) {
        out = out.replace(`{${k}}`, String(v));
      }
      return out;
    };
  },
}));

// Wednesday 2026-04-15 14:00 SGT — weekend preset resolves to Sat 18 / Sun 19.
const FAKE_NOW = new Date("2026-04-15T06:00:00Z");

beforeEach(() => {
  trackEventMock.mockClear();
});

/** `now` null: the real clock. */
function renderPicker(
  props: Partial<React.ComponentProps<typeof DateRangePicker>> = {},
  now: Date | null = FAKE_NOW,
) {
  const onChange = vi.fn();
  const picker = (
    <DateRangePicker
      value={{ from: null, to: null }}
      onChange={onChange}
      i18nNamespace="dateRange"
      analyticsPrefix="date_range"
      {...props}
    />
  );
  render(now ? <RenderClockOverride now={now}>{picker}</RenderClockOverride> : picker);
  return { onChange };
}

function openDialog() {
  fireEvent.click(screen.getByRole("button", { name: "home:aria" }));
  return screen.getByRole("dialog", { name: "home:dialog" });
}

describe("<DateRangePicker>", () => {
  it("renders the namespace-driven trigger and opens the dialog with analytics", () => {
    renderPicker();
    const trigger = screen.getByRole("button", { name: "home:aria" });
    expect(trigger).toHaveTextContent("home:trigger");

    openDialog();
    expect(trackEventMock).toHaveBeenCalledWith("date_range_open", {});
    expect(screen.getByRole("heading", { name: "home:heading" })).toBeInTheDocument();
  });

  it("manages dialog focus: aria-modal, trigger aria-haspopup, focus moves in and traps (FE-1)", async () => {
    renderPicker();
    const trigger = screen.getByRole("button", { name: "home:aria" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");

    const dialog = openDialog();
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("tabindex", "-1");

    // Focus is moved into the dialog on open (deferred one tick past the portal
    // mount) so the screen reader enters it and Tab is trapped there.
    await waitFor(() => {
      expect(dialog === document.activeElement || dialog.contains(document.activeElement)).toBe(
        true,
      );
    });

    // Tab from the last focusable wraps back inside (does not escape to the page).
    const focusables = dialog.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    focusables[focusables.length - 1].focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("preset (from the page's clock) → Apply commits the draft and fires prefixed analytics", () => {
    const { onChange } = renderPicker();
    const dialog = openDialog();

    fireEvent.click(screen.getByRole("button", { name: "This weekend" }));
    // Apply enabled once dirty + valid
    const apply = screen.getByRole("button", { name: "Apply" });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);

    // FAKE_NOW is Wed 2026-04-15 SGT → this weekend = Sat 18 / Sun 19
    expect(onChange).toHaveBeenCalledWith({ from: "2026-04-18", to: "2026-04-19" });
    expect(trackEventMock).toHaveBeenCalledWith("date_range_apply", {
      from: "2026-04-18",
      to: "2026-04-19",
      nights: 1,
      preset: "weekend",
    });
    expect(dialog).not.toBeInTheDocument();
  });

  it("Apply is disabled while the draft equals the committed value", () => {
    renderPicker({ value: parseRangeParams("2026-04-18", "2026-04-19") });
    openDialog();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("Cancel discards the draft without committing", () => {
    const { onChange } = renderPicker();
    openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onChange).not.toHaveBeenCalled();
    expect(trackEventMock).toHaveBeenCalledWith("date_range_cancel", {});
  });

  it("Clear immediately commits {null, null}", () => {
    const { onChange } = renderPicker({ value: parseRangeParams("2026-04-18", "2026-04-19") });
    openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(onChange).toHaveBeenCalledWith({ from: null, to: null });
    expect(trackEventMock).toHaveBeenCalledWith("date_range_clear", {});
  });

  it("shows the live count suffix on an active trigger (audit #121 pattern)", () => {
    renderPicker({ value: parseRangeParams("2026-04-18", "2026-04-19"), count: 42 });
    const trigger = screen.getByRole("button", { name: "home:aria" });
    expect(trigger).toHaveTextContent("42");
  });

  it("hides the count suffix when inactive", () => {
    renderPicker({ count: 42 });
    const trigger = screen.getByRole("button", { name: "home:aria" });
    expect(trigger).not.toHaveTextContent("42");
  });

  // Issue #45 redesign: the home trigger is a sibling of the date pills —
  // dashed "custom" pill when idle, the active-preset orange gradient when
  // a range is applied. The default "chip" skin (exhibitions) is unchanged.
  describe("triggerVariant", () => {
    it("pill variant renders a dashed custom pill when idle", () => {
      renderPicker({ triggerVariant: "pill" });
      const trigger = screen.getByRole("button", { name: "home:aria" });
      expect(trigger.className).toContain("border-dashed");
      expect(trigger.className).not.toContain("bg-gradient");
    });

    it("pill variant adopts the active-pill gradient when a range is applied", () => {
      renderPicker({
        triggerVariant: "pill",
        value: parseRangeParams("2026-04-18", "2026-04-19"),
      });
      const trigger = screen.getByRole("button", { name: "home:aria" });
      expect(trigger.className).toContain("bg-gradient");
      expect(trigger.className).not.toContain("border-dashed");
    });

    it("default chip variant keeps the exhibitions skin (no dash, no gradient)", () => {
      renderPicker();
      const trigger = screen.getByRole("button", { name: "home:aria" });
      expect(trigger.className).not.toContain("border-dashed");
      expect(trigger.className).not.toContain("bg-gradient");
    });
  });

  // The home pill row already IS the preset fast path — the popover drops
  // the duplicate shortcut chips there. Default (exhibitions) keeps them.
  describe("showPresets", () => {
    it("hides the quick-preset chips when showPresets is false", () => {
      renderPicker({ showPresets: false });
      openDialog();
      for (const name of ["Today", "This weekend", "Next 7 days", "Next 30 days"]) {
        expect(screen.queryByRole("button", { name })).toBeNull();
      }
      // The calendar remains the sole path.
      expect(screen.getByText("April 2026")).toBeInTheDocument();
    });

    it("keeps the presets by default", () => {
      renderPicker();
      openDialog();
      expect(screen.getByRole("button", { name: "This weekend" })).toBeInTheDocument();
    });
  });

  // Range-calendar selection (home UX): tap start, tap end — no separate
  // native date inputs. Day aria-labels are Intl full dates (en-SG).
  describe("range calendar", () => {
    const calendar = {
      disablePast: true,
      maxAheadDays: 30,
      showPresets: false,
    } as const;

    it("renders the current month grid instead of date inputs", () => {
      renderPicker(calendar);
      const dialog = openDialog();
      expect(screen.getByText("April 2026")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "15 April 2026" })).toBeInTheDocument();
      expect(dialog.querySelectorAll('input[type="date"]')).toHaveLength(0);
    });

    it("click-click selects a range and Apply commits it", () => {
      const { onChange } = renderPicker(calendar);
      openDialog();
      fireEvent.click(screen.getByRole("button", { name: "18 April 2026" }));
      fireEvent.click(screen.getByRole("button", { name: "19 April 2026" }));
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      expect(onChange).toHaveBeenCalledWith({ from: "2026-04-18", to: "2026-04-19" });
    });

    it("marks the selected endpoints with aria-pressed", () => {
      renderPicker(calendar);
      openDialog();
      fireEvent.click(screen.getByRole("button", { name: "18 April 2026" }));
      fireEvent.click(screen.getByRole("button", { name: "19 April 2026" }));
      expect(screen.getByRole("button", { name: "18 April 2026" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByRole("button", { name: "19 April 2026" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByRole("button", { name: "16 April 2026" })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    });

    it("first tap on a to-only draft fills `from` and keeps the committed `to` (review F13)", () => {
      // ?to= URLs are a supported state — a user opening a shared "until X"
      // link to add a start date must not silently lose the upper bound.
      const { onChange } = renderPicker({
        ...calendar,
        value: parseRangeParams(null, "2026-04-20"),
      });
      openDialog();
      fireEvent.click(screen.getByRole("button", { name: "17 April 2026" }));
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      expect(onChange).toHaveBeenCalledWith({ from: "2026-04-17", to: "2026-04-20" });
    });

    it("a tap past a to-only draft's upper bound restarts the range", () => {
      const { onChange } = renderPicker({
        ...calendar,
        value: parseRangeParams(null, "2026-04-20"),
      });
      openDialog();
      fireEvent.click(screen.getByRole("button", { name: "25 April 2026" }));
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      expect(onChange).toHaveBeenCalledWith({ from: "2026-04-25", to: null });
    });

    it("clicking an earlier day restarts the range", () => {
      const { onChange } = renderPicker(calendar);
      openDialog();
      fireEvent.click(screen.getByRole("button", { name: "20 April 2026" }));
      fireEvent.click(screen.getByRole("button", { name: "17 April 2026" }));
      // 17 < 20 → new start, end cleared → open-ended draft
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      expect(onChange).toHaveBeenCalledWith({ from: "2026-04-17", to: null });
    });

    it("clicking the same day twice makes a single-day range", () => {
      const { onChange } = renderPicker(calendar);
      openDialog();
      fireEvent.click(screen.getByRole("button", { name: "18 April 2026" }));
      fireEvent.click(screen.getByRole("button", { name: "18 April 2026" }));
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      expect(onChange).toHaveBeenCalledWith({ from: "2026-04-18", to: "2026-04-18" });
    });

    it("disables out-of-bounds days instead of erroring after the fact", () => {
      renderPicker(calendar);
      openDialog();
      // FAKE_NOW is Wed 2026-04-15 → window [2026-04-15, 2026-05-15]
      expect(screen.getByRole("button", { name: "14 April 2026" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "15 April 2026" })).toBeEnabled();
    });

    it("month nav clamps to the bounds window", () => {
      renderPicker(calendar);
      openDialog();
      // April is the min month → prev disabled
      expect(screen.getByRole("button", { name: "Previous month" })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Next month" }));
      expect(screen.getByText("May 2026")).toBeInTheDocument();
      // May holds the max (2026-05-15) → next disabled, 16 May disabled
      expect(screen.getByRole("button", { name: "Next month" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "16 May 2026" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "15 May 2026" })).toBeEnabled();
    });

    it("renders the calendar unconditionally — the legacy inputs mode is gone (review F10)", () => {
      renderPicker();
      const dialog = openDialog();
      expect(dialog.querySelectorAll('input[type="date"]')).toHaveLength(0);
      expect(screen.getByText("April 2026")).toBeInTheDocument();
    });

    // Review F10 — audit #131's keyboard fast-commit, re-created at dialog
    // level now that the calendar replaced the two native inputs (whose
    // per-input Enter handlers carried the original fix).
    describe("Enter fast-commit (#131)", () => {
      it("Enter applies a dirty, valid draft from anywhere in the dialog", () => {
        const { onChange } = renderPicker(calendar);
        openDialog();
        fireEvent.click(screen.getByRole("button", { name: "18 April 2026" }));
        fireEvent.click(screen.getByRole("button", { name: "19 April 2026" }));
        fireEvent.keyDown(screen.getByRole("button", { name: "19 April 2026" }), {
          key: "Enter",
        });
        expect(onChange).toHaveBeenCalledWith({ from: "2026-04-18", to: "2026-04-19" });
        expect(trackEventMock).toHaveBeenCalledWith(
          "date_range_apply",
          expect.objectContaining({ from: "2026-04-18", to: "2026-04-19" }),
        );
      });

      it("Enter with a pristine draft neither commits nor closes", () => {
        const { onChange } = renderPicker(calendar);
        const dialog = openDialog();
        fireEvent.keyDown(dialog, { key: "Enter" });
        expect(onChange).not.toHaveBeenCalled();
        expect(dialog).toBeInTheDocument();
      });

      it("Enter focused on a non-day button keeps native activation (no hijack)", () => {
        const { onChange } = renderPicker(calendar);
        openDialog();
        fireEvent.click(screen.getByRole("button", { name: "18 April 2026" }));
        fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "Enter" });
        expect(onChange).not.toHaveBeenCalled();
      });
    });

    it("re-derives the clock when the popover reopens across SGT midnight (review F11)", () => {
      // On the real clock — a tab left open past
      // midnight used to keep yesterday as the disablePast floor (yesterday
      // stayed pickable) because todayIso/presets froze at mount.
      vi.useFakeTimers();
      vi.setSystemTime(FAKE_NOW); // Wed 2026-04-15 SGT
      try {
        renderPicker(calendar, null);
        openDialog();
        expect(screen.getByRole("button", { name: "15 April 2026" })).toBeEnabled();
        fireEvent.keyDown(document, { key: "Escape" });

        vi.setSystemTime(new Date("2026-04-16T06:00:00Z")); // Thu — next SGT day
        openDialog();
        expect(screen.getByRole("button", { name: "15 April 2026" })).toBeDisabled();
        expect(screen.getByRole("button", { name: "16 April 2026" })).toBeEnabled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("clamps the desktop popover to the right viewport edge (review F7)", () => {
      // The home trigger sits at the END of a non-wrapping pill row; at
      // 640–930px viewports (still the isDesktop branch) a raw r.left pushed
      // the fixed-position dialog off-screen — no scrollbar reaches it.
      // JSDOM has no matchMedia — stub a desktop-reporting one.
      const origMatchMedia = window.matchMedia;
      const origInnerWidth = window.innerWidth;
      window.matchMedia = vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as typeof window.matchMedia;
      Object.defineProperty(window, "innerWidth", { value: 700, configurable: true });
      try {
        renderPicker(calendar);
        const trigger = screen.getByRole("button", { name: "home:aria" });
        trigger.getBoundingClientRect = () =>
          ({ left: 500, right: 620, bottom: 100, top: 70, width: 120, height: 30 }) as DOMRect;
        const dialog = openDialog();
        // 700 − 320 (dialog) − 8 (gutter) = 372 — not the raw 500.
        expect(dialog.style.left).toBe("372px");
        expect(dialog.style.top).toBe("108px");
      } finally {
        window.matchMedia = origMatchMedia;
        Object.defineProperty(window, "innerWidth", {
          value: origInnerWidth,
          configurable: true,
        });
      }
    });

    it("pins the month label, weekday row and day aria-labels to UTC in any browser timezone (review F2)", () => {
      // The calendar's day cells are UTC-midnight instants; formatting them
      // in the browser's local zone shifts everything one day west of SGT —
      // a June header over a July grid, Sun-first initials over the
      // Monday-start grid, and every aria-label announcing the previous day.
      const origTZ = process.env.TZ;
      process.env.TZ = "America/New_York";
      try {
        renderPicker(calendar);
        const dialog = openDialog();
        expect(screen.getByText("April 2026")).toBeInTheDocument();
        // Monday-start initials (en-SG narrow): M T W T F S S.
        expect(dialog.querySelector(".grid-cols-7")?.textContent).toBe("MTWTFSS");
        // 2026-04-18 is announced as the 18th, not NY's 17th.
        expect(screen.getByRole("button", { name: "18 April 2026" })).toBeInTheDocument();
      } finally {
        if (origTZ === undefined) delete process.env.TZ;
        else process.env.TZ = origTZ;
      }
    });

    it("a preset click jumps the calendar to the range's month", () => {
      // Thu 2026-04-30 SGT (month end) — "This weekend" resolves to
      // 2026-05-02/03, which lives in NEXT month. Without the jump the
      // selection would be applied invisibly off-screen.
      renderPicker({}, new Date("2026-04-30T06:00:00Z"));
      openDialog();
      expect(screen.getByText("April 2026")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "This weekend" }));
      expect(screen.getByText("May 2026")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "2 May 2026" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });
  });
});

// Issue #45 bounds — both surfaces clamp to [today, today+30d]; the props
// stay opt-in on the shared component (the bare default keeps the legacy
// −30d floor + open end, covered below).
describe("<DateRangePicker> bounded mode (disablePast + maxAheadDays)", () => {
  const bounded = { disablePast: true, maxAheadDays: 30 } as const;

  it("clamps the calendar to [today, today+30d]", () => {
    renderPicker(bounded);
    openDialog();
    // FAKE_NOW is Wed 2026-04-15 SGT → window is 2026-04-15 … 2026-05-15.
    expect(screen.getByRole("button", { name: "14 April 2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "15 April 2026" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByRole("button", { name: "15 May 2026" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "16 May 2026" })).toBeDisabled();
  });

  it("keeps the legacy 30-days-back floor and open forward end without the props", () => {
    renderPicker();
    openDialog();
    // Floor is today−30d = 2026-03-16: March is reachable and split there.
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.getByRole("button", { name: "16 March 2026" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "15 March 2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Previous month" })).toBeDisabled();
    // No forward cap → next-month nav never clamps.
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByRole("button", { name: "Next month" })).toBeEnabled();
  });

  it("surfaces the bounds error for an out-of-bounds committed value (stale URL)", () => {
    // The calendar can't PRODUCE an out-of-bounds draft (those days are
    // disabled), but URL params are not clamped — a stale shared link loads
    // and opening the picker must show the error with Apply disabled.
    renderPicker({ ...bounded, value: parseRangeParams("2026-04-10", "2026-04-16") });
    openDialog();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    expect(screen.getByText(/Pick dates between/)).toBeInTheDocument();
  });

  it("surfaces the bounds error for an end date beyond today+30d", () => {
    renderPicker({ ...bounded, value: parseRangeParams("2026-04-16", "2026-05-16") });
    openDialog();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    expect(screen.getByText(/Pick dates between/)).toBeInTheDocument();
  });

  it("the −30d floor now applies to committed values too — one bounds predicate (review F15)", () => {
    // Deliberate change: the draft validation used to skip the floor when
    // disablePast was off, silently accepting a stale URL value older than
    // any day the calendar can even display. Day cells and validation now
    // share one predicate, so such a value surfaces the bounds error.
    renderPicker({ value: parseRangeParams("2026-01-01", "2026-04-16") }); // floor: 2026-03-16
    openDialog();
    expect(screen.getByText(/Pick dates between/)).toBeInTheDocument();
  });

  it("keeps the Next 30 days preset applyable (boundary case)", () => {
    const { onChange } = renderPicker(bounded);
    openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Next 30 days" }));
    const apply = screen.getByRole("button", { name: "Apply" });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    expect(onChange).toHaveBeenCalledWith({ from: "2026-04-15", to: "2026-05-15" });
  });
});

describe("<VisitDatePicker> (exhibitions wrapper)", () => {
  it("keeps the exhibitions namespace and visit_date analytics prefix", () => {
    render(<VisitDatePicker value={{ from: null, to: null }} onChange={() => {}} />);
    const trigger = screen.getByRole("button", { name: "exhibitions:aria" });
    expect(trigger).toHaveTextContent("exhibitions:trigger");

    fireEvent.click(trigger);
    expect(trackEventMock).toHaveBeenCalledWith("visit_date_open", {});
    expect(screen.getByRole("dialog", { name: "exhibitions:dialog" })).toBeInTheDocument();
  });

  it("uses the range calendar with presets and the home bounds", () => {
    // Freeze the clock so the calendar month is deterministic (Wed 2026-04-15
    // SGT, same as FAKE_NOW).
    vi.useFakeTimers();
    vi.setSystemTime(FAKE_NOW);
    render(<VisitDatePicker value={{ from: null, to: null }} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "exhibitions:aria" }));
    const dialog = screen.getByRole("dialog", { name: "exhibitions:dialog" });

    // Calendar replaces the two native inputs (same UX as home)…
    expect(dialog.querySelectorAll('input[type="date"]')).toHaveLength(0);
    expect(screen.getByText("April 2026")).toBeInTheDocument();
    // …but the presets stay: they're this surface's only fast path.
    expect(screen.getByRole("button", { name: "This weekend" })).toBeInTheDocument();

    // Bounds now match the home picker ([today, today+30d]) — the legacy
    // −30d past floor is deliberately gone: past visit dates are disabled.
    expect(screen.getByRole("button", { name: "10 April 2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "14 April 2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "15 April 2026" })).toBeEnabled();
    // Current month is the min month → no navigating into the past.
    expect(screen.getByRole("button", { name: "Previous month" })).toBeDisabled();

    // A preset click reflects straight onto the calendar.
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByRole("button", { name: "15 April 2026" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    vi.useRealTimers();
  });

  it("caps the visit window at today+30d (Next 30 days stays applyable)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(FAKE_NOW);
    const onChange = vi.fn();
    render(<VisitDatePicker value={{ from: null, to: null }} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "exhibitions:aria" }));

    // Max is 2026-05-15 → May is the last reachable month; 16 May disabled.
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByRole("button", { name: "Next month" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "16 May 2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "15 May 2026" })).toBeEnabled();

    // The Next 30 days preset lands exactly on the cap and must still commit.
    fireEvent.click(screen.getByRole("button", { name: "Next 30 days" }));
    const apply = screen.getByRole("button", { name: "Apply" });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    expect(onChange).toHaveBeenCalledWith({ from: "2026-04-15", to: "2026-05-15" });
    vi.useRealTimers();
  });
});

// Review F1/F9 — the shared URL-param parser both surfaces (home,
// exhibitions) run before a raw ?from=/?to= can reach the picker or
// getEvents. Shape AND semantics are checked: "2026-13-01" passed the old
// shape-only regex and crashed the month-label Intl formatter on first
// render; "2026-7-5" (exhibitions passed params unvalidated) did the same.
describe("parseRangeParams", () => {
  it("accepts a valid pair", () => {
    expect(parseRangeParams("2026-04-18", "2026-04-19")).toEqual({
      from: "2026-04-18",
      to: "2026-04-19",
    });
  });

  it("nulls each malformed bound independently (shape)", () => {
    expect(parseRangeParams("18/04/2026", "2026-04-19")).toEqual({
      from: null,
      to: "2026-04-19",
    });
    expect(parseRangeParams("2026-7-5", null)).toEqual({ from: null, to: null });
  });

  it("rejects shape-valid but semantically-invalid days", () => {
    expect(parseRangeParams("2026-13-01", null)).toEqual({ from: null, to: null });
    expect(parseRangeParams(null, "2026-02-30")).toEqual({ from: null, to: null });
  });

  it("drops an inverted pair whole (from > to)", () => {
    expect(parseRangeParams("2026-07-20", "2026-07-10")).toEqual({ from: null, to: null });
  });

  it("keeps one-sided ranges", () => {
    expect(parseRangeParams("2026-04-18", null)).toEqual({ from: "2026-04-18", to: null });
    expect(parseRangeParams(null, "2026-04-19")).toEqual({ from: null, to: "2026-04-19" });
  });
});
