import { afterEach, describe, it, expect } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { evaluate, RuleResultPreview } from "@/app/admin/rule-result-preview";

// The preview evaluates extract_logic in-browser (Cloudflare Pages forbids
// new Function server-side), in the Worker sandbox of lib/admin/rule-sandbox.ts, so
// a result arrives asynchronously. extract_logic ships in four shapes across
// prod; the preview must run all of them. These cases lock that in.
//
// M2 (round-4): execution is behind an explicit "Run preview" click now (no
// auto-run on render). renderPreview clicks it so the assertions still exercise
// the four extract_logic shapes.

function renderPreview(props: {
  table?: "date_format_rules" | "price_patterns";
  regexPattern?: string;
  extractLogic: string;
  exampleInput: string | null;
}) {
  const result = render(
    <RuleResultPreview
      table={props.table ?? "date_format_rules"}
      regexPattern={props.regexPattern ?? ""}
      extractLogic={props.extractLogic}
      exampleInput={props.exampleInput}
    />,
  );
  // Trigger the (now explicit) evaluation when the preview is enabled.
  const runButton = screen.queryByRole("button", { name: /run preview/i });
  if (runButton) fireEvent.click(runButton);
  return result;
}

describe("<RuleResultPreview>", () => {
  it("renders nothing when there is no example_input", () => {
    const { container } = renderPreview({ extractLogic: "return null;", exampleInput: null });
    expect(container).toBeEmptyDOMElement();
  });

  it("resets a shown result when the rule's inputs change in place (FE-3)", async () => {
    const { rerender } = render(
      <RuleResultPreview
        table="date_format_rules"
        regexPattern=""
        extractLogic="return { date: '2026-01-01' };"
        exampleInput="anything"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /run preview/i }));
    expect(await screen.findByText(/"date":"2026-01-01"/)).toBeInTheDocument();
    // Rule text updated in place → the stale result must clear back to the button.
    rerender(
      <RuleResultPreview
        table="date_format_rules"
        regexPattern=""
        extractLogic="return { date: '2099-12-31' };"
        exampleInput="anything"
      />,
    );
    expect(screen.queryByText(/"date":"2026-01-01"/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /run preview/i })).toBeInTheDocument();
  });

  it("drops a result that arrives after the rule's inputs changed (FE-3)", async () => {
    const preview = (extractLogic: string) => (
      <RuleResultPreview
        table="date_format_rules"
        regexPattern=""
        extractLogic={extractLogic}
        exampleInput="anything"
      />
    );
    const { rerender } = render(preview("return { date: '2026-01-01' };"));
    fireEvent.click(screen.getByRole("button", { name: /run preview/i }));
    // Edited while the sandbox is still running the old body.
    rerender(preview("return { date: '2099-12-31' };"));
    // The jsdom Worker stand-in answers on the next timer ticks.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.queryByText(/"date":"2026-01-01"/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /run preview/i })).toBeInTheDocument();
  });

  describe("clicked as soon as it is on screen", () => {
    const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let root: Root | undefined;
    afterEach(() => {
      root?.unmount();
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
      document.body.replaceChildren();
    });

    it("shows the result", async () => {
      // Without `act`, which would run every effect before the click.
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
      const container = document.body.appendChild(document.createElement("div"));
      new MutationObserver((_, observer) => {
        observer.disconnect();
        container.querySelector("button")!.click();
      }).observe(container, { childList: true, subtree: true });
      root = createRoot(container);
      root.render(
        <RuleResultPreview
          table="date_format_rules"
          regexPattern=""
          extractLogic="return { date: '2026-01-01' };"
          exampleInput="anything"
        />,
      );
      await expect.poll(() => container.textContent).toContain('{"date":"2026-01-01"}');
    });
  });

  it("does NOT auto-execute on render — waits for an explicit click (M2)", async () => {
    // Render without the auto-click helper: the untrusted body must not run just
    // because an admin opened the page. A "Run preview" affordance is shown and
    // no Result is present until it is clicked.
    render(
      <RuleResultPreview
        table="date_format_rules"
        regexPattern=""
        extractLogic="return { date: '2026-01-01' };"
        exampleInput="anything"
      />,
    );
    expect(screen.getByRole("button", { name: /run preview/i })).toBeInTheDocument();
    expect(screen.queryByText(/"date":"2026-01-01"/)).not.toBeInTheDocument();
    // After the click the result appears.
    fireEvent.click(screen.getByRole("button", { name: /run preview/i }));
    expect(await screen.findByText(/"date":"2026-01-01"/)).toBeInTheDocument();
  });

  it("evaluates a bare-body extract_logic", async () => {
    renderPreview({
      extractLogic:
        "const m = text.match(/(\\d{4})-(\\d{2})-(\\d{2})/); return m ? { date: m[0], start: null, end: null, endDate: null } : null;",
      exampleInput: "2026-04-15",
    });
    expect(await screen.findByText(/"date":"2026-04-15"/)).toBeInTheDocument();
  });

  it("evaluates a full anonymous function definition", async () => {
    renderPreview({
      extractLogic:
        "function(text) { const m = text.match(/^(\\d{4}-\\d{2}-\\d{2})T(\\d{2}:\\d{2})/); if (!m) return null; return { date: m[1], start: m[2], end: null, endDate: null }; }",
      exampleInput: "2026-04-21T08:00:00+08:00",
    });
    expect(await screen.findByText(/"date":"2026-04-21".*"start":"08:00"/)).toBeInTheDocument();
  });

  it("evaluates a named function definition", async () => {
    renderPreview({
      extractLogic:
        "function parseDateTime(text) { const m = text.match(/^(\\d{4})-(\\d{2})-(\\d{2})\\s+(\\d{2}):(\\d{2})$/); if (!m) return null; return { date: `${m[1]}-${m[2]}-${m[3]}`, start: `${m[4]}:${m[5]}`, end: null, endDate: null }; }",
      exampleInput: "2026-04-21 08:00",
    });
    expect(await screen.findByText(/"start":"08:00"/)).toBeInTheDocument();
  });

  it("evaluates an arrow function definition", async () => {
    renderPreview({
      table: "price_patterns",
      extractLogic:
        "(text) => { const m = text.match(/\\$(\\d+)/); return m ? { min: +m[1], max: +m[1], currency: 'SGD' } : null; }",
      exampleInput: "Tickets from $40",
    });
    expect(await screen.findByText(/"min":40/)).toBeInTheDocument();
  });

  it("reports a regex non-match so the rule clearly would not fire", async () => {
    renderPreview({
      regexPattern: "WONTMATCH",
      extractLogic: "return { date: '2026-01-01', start: null, end: null, endDate: null };",
      exampleInput: "15 June 2026",
    });
    expect(await screen.findByText(/does not match/i)).toBeInTheDocument();
  });

  it("surfaces a thrown error instead of crashing", async () => {
    renderPreview({ extractLogic: "throw new Error('boom');", exampleInput: "anything" });
    expect(await screen.findByText(/error:\s*boom/i)).toBeInTheDocument();
  });

  it("shows the real V8 parse error for an invalid (?i) inline-flag regex inside the logic", async () => {
    // Several real rules use JS-incompatible `(?i)` — the preview should surface
    // the failure, not hide it, so a reviewer knows the rule is broken.
    renderPreview({
      extractLogic: "const re = new RegExp('(?i)foo'); return { date: '2026-01-01' };",
      exampleInput: "foo",
    });
    expect(await screen.findByText(/error:/i)).toBeInTheDocument();
  });
});

// L1 (round-3): the admin preview compiled `new RegExp(regexPattern).test()`
// WITHOUT the shared isRegexPatternSafe gate — the only execute-side path that
// skipped it. Combined with the H2 ReDoS family, a crafted pattern could hang
// the admin browser tab. evaluate() must refuse an unsafe pattern up front.
describe("rule-result-preview evaluate() — L1 regex gate", () => {
  it("refuses an unsafe (ReDoS) regex_pattern instead of compiling and running it", async () => {
    const r = await evaluate("(a{1,})+$", "return { start: '00:00' };", "aaaaaaaa!");
    expect(r.kind).toBe("error");
    expect(r.kind === "error" && r.message).toMatch(/unsafe regex/i);
  });

  it("still evaluates a safe regex + safe body normally", async () => {
    const r = await evaluate("\\d{2}:\\d{2}", "return { start: '10:30' };", "meet at 10:30");
    expect(r).toEqual({ kind: "result", value: { start: "10:30" } });
  });

  it("reports nomatch when a safe regex does not match the example", async () => {
    const r = await evaluate("\\d{2}:\\d{2}", "return { start: '10:30' };", "no time here");
    expect(r.kind).toBe("nomatch");
  });
});
