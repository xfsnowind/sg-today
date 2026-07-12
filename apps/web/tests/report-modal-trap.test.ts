import { describe, it, expect } from "vitest";
import { computeTrapTarget } from "@/components/report-modal";

// M2 (round-3): the focus trap's forward-Tab branch only handled `active === last`.
// On open, focus sits on the panel itself (tabIndex -1), so the FIRST forward Tab
// escaped the dialog into the backdrop-covered page. The decision must send a
// forward Tab from EITHER the last control OR the panel back to the first control.
describe("computeTrapTarget (ReportModal focus trap, M2)", () => {
  const first = "first" as unknown as HTMLElement;
  const last = "last" as unknown as HTMLElement;
  const panel = "panel" as unknown as HTMLElement;

  it("forward Tab from the panel wraps to the first control (the round-3 bug)", () => {
    expect(computeTrapTarget({ active: panel, first, last, panel, shiftKey: false })).toBe(first);
  });

  it("forward Tab from the last control wraps to the first", () => {
    expect(computeTrapTarget({ active: last, first, last, panel, shiftKey: false })).toBe(first);
  });

  it("shift+Tab from the first control wraps to the last", () => {
    expect(computeTrapTarget({ active: first, first, last, panel, shiftKey: true })).toBe(last);
  });

  it("shift+Tab from the panel wraps to the last", () => {
    expect(computeTrapTarget({ active: panel, first, last, panel, shiftKey: true })).toBe(last);
  });

  it("returns null for a mid-dialog control so native Tab order is preserved", () => {
    const mid = "mid" as unknown as HTMLElement;
    expect(computeTrapTarget({ active: mid, first, last, panel, shiftKey: false })).toBeNull();
    expect(computeTrapTarget({ active: mid, first, last, panel, shiftKey: true })).toBeNull();
  });

  it("pulls focus back to the near edge when it escaped the panel (M6 async re-render)", () => {
    // insidePanel:false models focus dropped to <body> after the success view
    // unmounted the focused chip. Forward Tab → first, shift+Tab → last, so the
    // next Tab re-enters the dialog instead of leaving it.
    const escaped = "body" as unknown as Element;
    expect(
      computeTrapTarget({
        active: escaped,
        first,
        last,
        panel,
        shiftKey: false,
        insidePanel: false,
      }),
    ).toBe(first);
    expect(
      computeTrapTarget({
        active: escaped,
        first,
        last,
        panel,
        shiftKey: true,
        insidePanel: false,
      }),
    ).toBe(last);
  });
});
