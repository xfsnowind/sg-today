import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { RuleResultPreview } from "@/app/admin/rule-result-preview";

// The preview evaluates extract_logic in-browser (Cloudflare Pages forbids
// new Function server-side). extract_logic ships in four shapes across prod;
// the preview must run all of them. These cases lock that in.

function renderPreview(props: {
  table?: "date_format_rules" | "price_patterns";
  regexPattern?: string;
  extractLogic: string;
  exampleInput: string | null;
}) {
  return render(
    <RuleResultPreview
      table={props.table ?? "date_format_rules"}
      regexPattern={props.regexPattern ?? ""}
      extractLogic={props.extractLogic}
      exampleInput={props.exampleInput}
    />,
  );
}

describe("<RuleResultPreview>", () => {
  it("renders nothing when there is no example_input", () => {
    const { container } = renderPreview({ extractLogic: "return null;", exampleInput: null });
    expect(container).toBeEmptyDOMElement();
  });

  it("evaluates a bare-body extract_logic", () => {
    renderPreview({
      extractLogic:
        "const m = text.match(/(\\d{4})-(\\d{2})-(\\d{2})/); return m ? { date: m[0], start: null, end: null, endDate: null } : null;",
      exampleInput: "2026-04-15",
    });
    expect(screen.getByText(/"date":"2026-04-15"/)).toBeInTheDocument();
  });

  it("evaluates a full anonymous function definition", () => {
    renderPreview({
      extractLogic:
        "function(text) { const m = text.match(/^(\\d{4}-\\d{2}-\\d{2})T(\\d{2}:\\d{2})/); if (!m) return null; return { date: m[1], start: m[2], end: null, endDate: null }; }",
      exampleInput: "2026-04-21T08:00:00+08:00",
    });
    expect(screen.getByText(/"date":"2026-04-21".*"start":"08:00"/)).toBeInTheDocument();
  });

  it("evaluates a named function definition", () => {
    renderPreview({
      extractLogic:
        "function parseDateTime(text) { const m = text.match(/^(\\d{4})-(\\d{2})-(\\d{2})\\s+(\\d{2}):(\\d{2})$/); if (!m) return null; return { date: `${m[1]}-${m[2]}-${m[3]}`, start: `${m[4]}:${m[5]}`, end: null, endDate: null }; }",
      exampleInput: "2026-04-21 08:00",
    });
    expect(screen.getByText(/"start":"08:00"/)).toBeInTheDocument();
  });

  it("evaluates an arrow function definition", () => {
    renderPreview({
      table: "price_patterns",
      extractLogic:
        "(text) => { const m = text.match(/\\$(\\d+)/); return m ? { min: +m[1], max: +m[1], currency: 'SGD' } : null; }",
      exampleInput: "Tickets from $40",
    });
    expect(screen.getByText(/"min":40/)).toBeInTheDocument();
  });

  it("reports a regex non-match so the rule clearly would not fire", () => {
    renderPreview({
      regexPattern: "WONTMATCH",
      extractLogic: "return { date: '2026-01-01', start: null, end: null, endDate: null };",
      exampleInput: "15 June 2026",
    });
    expect(screen.getByText(/does not match/i)).toBeInTheDocument();
  });

  it("surfaces a thrown error instead of crashing", () => {
    renderPreview({ extractLogic: "throw new Error('boom');", exampleInput: "anything" });
    expect(screen.getByText(/error:\s*boom/i)).toBeInTheDocument();
  });

  it("shows the real V8 parse error for an invalid (?i) inline-flag regex inside the logic", () => {
    // Several real rules use JS-incompatible `(?i)` — the preview should surface
    // the failure, not hide it, so a reviewer knows the rule is broken.
    renderPreview({
      extractLogic: "const re = new RegExp('(?i)foo'); return { date: '2026-01-01' };",
      exampleInput: "foo",
    });
    expect(screen.getByText(/error:/i)).toBeInTheDocument();
  });
});
