/**
 * #74: the review page's "Test Rule" button runs the rule's extract function,
 * pre-filled from `deepseek_response.rule.extract_function`, so DeepSeek wrote
 * it. It runs through `runRuleInSandbox`: `isRuleBodySafe` first, then a
 * Worker that cannot reach the admin session (jsdom gets an in-process
 * stand-in, so isolation itself is covered by e2e/test15). Supabase is mocked,
 * so no request leaves the process.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { isRuleBodySafe } from "@sg-today/rule-safety";
import AdminReviewPage from "@/app/admin/review/page";
import EventReviewDetail from "@/app/admin/review/[id]/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: "e1" }),
}));

// Reaches a host global, which the gate rejects. Running it sets the flag.
const UNSAFE_BODY = "globalThis.__t74_ran = true; return { date: '2026-01-03', start: '20:00' };";
const SAFE_BODY = "return { year: text.match(/\\d{4}/)[0] };";

let extractFunction = UNSAFE_BODY;

function row() {
  return {
    id: "e1",
    title: "Rule test event",
    source: "sistic",
    source_url: null,
    raw_date_text: "Sat 3 Jan 2026, 8pm",
    start_time: "2026-01-03T00:00:00+08:00",
    end_time: null,
    review_status: "needs_review",
    is_recurring: false,
    deepseek_response: {
      extracted: { start_date: "2026-01-03", start_time: "20:00", end_date: null, end_time: null },
      is_reusable: true,
      confidence: 90,
      rule: { pattern_name: "x", regex_pattern: "\\d{4}", extract_function: extractFunction },
    },
  };
}

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) },
    from: () => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "not", "order", "eq", "in"]) b[m] = () => b;
      b.range = () => Promise.resolve({ data: [row()], count: 1, error: null });
      b.single = () => Promise.resolve({ data: row() });
      return b;
    },
  }),
}));

const pages = [
  {
    name: "/admin/review (inline editor)",
    open: async () => {
      render(<AdminReviewPage />);
      fireEvent.click(await screen.findByText("Rule test event"));
    },
  },
  {
    name: "/admin/review/[id]",
    open: async () => {
      render(<EventReviewDetail />);
    },
  },
];

async function clickTestRule(open: () => Promise<void>): Promise<string> {
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Test Rule" }));
  await waitFor(() => expect(document.querySelector("pre")).not.toBeNull());
  return document.querySelector("pre")!.textContent ?? "";
}

beforeEach(() => {
  delete (globalThis as Record<string, unknown>).__t74_ran;
});

describe.each(pages)("$name Test Rule", ({ open }) => {
  it("refuses to run an extract function that isRuleBodySafe rejects", async () => {
    expect(isRuleBodySafe(UNSAFE_BODY)).toBe(false);
    extractFunction = UNSAFE_BODY;

    const output = await clickTestRule(open);

    expect((globalThis as Record<string, unknown>).__t74_ran).toBeUndefined();
    expect(JSON.parse(output)).toEqual({
      success: false,
      error: "unsafe rule body — not executed",
    });
  });

  it("still runs a safe extract function against the raw date text", async () => {
    expect(isRuleBodySafe(SAFE_BODY)).toBe(true);
    extractFunction = SAFE_BODY;

    const output = await clickTestRule(open);

    expect(JSON.parse(output)).toEqual({ success: true, result: { year: "2026" } });
  });
});
