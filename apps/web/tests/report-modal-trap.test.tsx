import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { makeEvent } from "./helpers/event";

const trackEvent = vi.fn();
vi.mock("@sg-today/analytics", () => ({
  trackEvent: (name: string, params: Record<string, unknown>) => trackEvent(name, params),
}));
vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("en")));

import { ReportModal } from "@/components/report-modal";

const EVENT = makeEvent({
  id: "ev-1",
  title: "Jazz by the Bay",
  source: "esplanade",
  source_url: "https://www.esplanade.com/whats-on/jazz-by-the-bay",
  start_time: "2026-04-18T11:00:00Z",
  end_time: "2026-04-18T13:00:00Z",
});

function openModal() {
  render(<ReportModal event={EVENT} open onClose={() => {}} />);
}

/**
 * Press Tab, or Shift+Tab, where focus is. jsdom has no native Tab order, so
 * focus moves only when the dialog's trap moves it. Returns whether the trap
 * took the key (cancelled the browser's own move).
 */
function pressTab({ shift = false } = {}): boolean {
  const target = document.activeElement ?? document.body;
  return !fireEvent.keyDown(target, { key: "Tab", shiftKey: shift });
}

const panel = () => screen.getByRole("dialog", { name: "Report an issue" });
// The dialog's first and last tabbable controls: Close, and the textarea while
// no issue is picked (Send report is disabled until one is).
const first = () => screen.getByRole("button", { name: "Close" });
const textarea = () => screen.getByPlaceholderText("Correct info or extra details (optional)");

beforeEach(() => {
  trackEvent.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// M2 (round-3): the focus trap's forward-Tab branch only handled `active === last`.
// On open, focus sits on the panel itself (tabIndex -1), so the FIRST forward Tab
// escaped the dialog into the backdrop-covered page. A forward Tab from EITHER the
// last control OR the panel must go back to the first control.
describe("ReportModal focus trap (M2)", () => {
  it("forward Tab from the panel wraps to the first control (the round-3 bug)", () => {
    openModal();
    expect(document.activeElement).toBe(panel());

    expect(pressTab()).toBe(true);
    expect(document.activeElement).toBe(first());
  });

  it("forward Tab from the last control wraps to the first", () => {
    openModal();
    // With an issue picked, Send report is enabled and is the last control.
    fireEvent.click(screen.getByRole("button", { name: /Wrong date/ }));
    const send = screen.getByRole("button", { name: "Send report" });
    send.focus();

    expect(pressTab()).toBe(true);
    expect(document.activeElement).toBe(first());
  });

  it("shift+Tab from the first control wraps to the last", () => {
    openModal();
    first().focus();

    expect(pressTab({ shift: true })).toBe(true);
    expect(document.activeElement).toBe(textarea());
  });

  it("shift+Tab from the panel wraps to the last", () => {
    openModal();
    expect(document.activeElement).toBe(panel());

    expect(pressTab({ shift: true })).toBe(true);
    expect(document.activeElement).toBe(textarea());
  });

  it("leaves Tab to the browser on a mid-dialog control so native Tab order is preserved", () => {
    openModal();
    const chip = screen.getByRole("button", { name: /Wrong venue/ });
    chip.focus();

    expect(pressTab()).toBe(false);
    expect(pressTab({ shift: true })).toBe(false);
    expect(document.activeElement).toBe(chip);
  });

  it("pulls focus back to the near edge when it escaped the panel (M6 async re-render)", () => {
    // Focus dropped to <body>, as when the success view unmounted the focused
    // chip. Forward Tab → first, shift+Tab → last, so the next Tab re-enters the
    // dialog instead of leaving it.
    openModal();
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    expect(pressTab()).toBe(true);
    expect(document.activeElement).toBe(first());

    (document.activeElement as HTMLElement).blur();
    expect(pressTab({ shift: true })).toBe(true);
    expect(document.activeElement).toBe(textarea());
  });
});

describe("ReportModal Escape", () => {
  const closeEvents = () => trackEvent.mock.calls.filter(([name]) => name === "report_event_close");
  const reported = (submitted: boolean) => [
    "report_event_close",
    { event_title: "Jazz by the Bay", event_source: "esplanade", submitted },
  ];

  it("closes and reports a report that was not sent", () => {
    const onClose = vi.fn();
    render(<ReportModal event={EVENT} open onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /Wrong date/ }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(closeEvents()).toEqual([reported(false)]);
  });

  it("reports a sent one as submitted", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
    const onClose = vi.fn();
    render(<ReportModal event={EVENT} open onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /Wrong date/ }));
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    await screen.findByText("Thanks — we got it.");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(closeEvents()).toEqual([reported(true)]);
  });
});

describe("ReportModal submit", () => {
  it("posts the picked issues and details to /api/report-event and thanks the reader", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    openModal();

    fireEvent.click(screen.getByRole("button", { name: /Wrong date/ }));
    fireEvent.click(screen.getByRole("button", { name: /Already sold out/ }));
    fireEvent.change(textarea(), { target: { value: "  It moved to Sunday.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));

    expect(await screen.findByText("Thanks — we got it.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/report-event");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      event_id: "ev-1",
      event_title: "Jazz by the Bay",
      event_source: "esplanade",
      event_source_url: "https://www.esplanade.com/whats-on/jazz-by-the-bay",
      event_start_time: "2026-04-18T11:00:00Z",
      event_end_time: "2026-04-18T13:00:00Z",
      event_venue: null,
      issues: ["wrong_date", "sold_out"],
      details: "It moved to Sunday.",
    });
    expect(trackEvent).toHaveBeenCalledWith("report_event_submit", {
      event_title: "Jazz by the Bay",
      event_source: "esplanade",
      issue_types: "wrong_date,sold_out",
    });
  });
});
