import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DateRangePicker } from "@/components/date-range-picker";
import { VisitDatePicker } from "@/app/[locale]/exhibitions/visit-date-picker";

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
    from: "From",
    to: "To",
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

function renderPicker(props: Partial<React.ComponentProps<typeof DateRangePicker>> = {}) {
  const onChange = vi.fn();
  render(
    <DateRangePicker
      value={{ from: null, to: null }}
      onChange={onChange}
      i18nNamespace="dateRange"
      analyticsPrefix="date_range"
      mockNow={FAKE_NOW}
      {...props}
    />,
  );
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

  it("preset (from mockNow) → Apply commits the draft and fires prefixed analytics", () => {
    const { onChange } = renderPicker();
    const dialog = openDialog();

    fireEvent.click(screen.getByRole("button", { name: "This weekend" }));
    // Apply enabled once dirty + valid
    const apply = screen.getByRole("button", { name: "Apply" });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);

    // mockNow is Wed 2026-04-15 SGT → this weekend = Sat 18 / Sun 19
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
    renderPicker({ value: { from: "2026-04-18", to: "2026-04-19" } });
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
    const { onChange } = renderPicker({ value: { from: "2026-04-18", to: "2026-04-19" } });
    openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(onChange).toHaveBeenCalledWith({ from: null, to: null });
    expect(trackEventMock).toHaveBeenCalledWith("date_range_clear", {});
  });

  it("shows the live count suffix on an active trigger (audit #121 pattern)", () => {
    renderPicker({ value: { from: "2026-04-18", to: "2026-04-19" }, count: 42 });
    const trigger = screen.getByRole("button", { name: "home:aria" });
    expect(trigger).toHaveTextContent("42");
  });

  it("hides the count suffix when inactive", () => {
    renderPicker({ count: 42 });
    const trigger = screen.getByRole("button", { name: "home:aria" });
    expect(trigger).not.toHaveTextContent("42");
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
});
