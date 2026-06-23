import { describe, it, expect } from "vitest";
import { POST } from "@/app/admin/api/rule-evaluate/route";

function makeRequest(body: unknown): Request {
  return new Request("https://sgtoday.sg/admin/api/rule-evaluate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /admin/api/rule-evaluate", () => {
  it("rejects an unknown table", async () => {
    const res = await POST(
      makeRequest({ table: "events", extract_logic: "return null;", example_input: "x" }),
    );
    expect(res.status).toBe(400);
  });

  it("returns null result when example_input is empty", async () => {
    const res = await POST(
      makeRequest({ table: "date_format_rules", extract_logic: "return null;", example_input: "" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: null });
  });

  it("evaluates a date_format_rules extract_logic against the example", async () => {
    const res = await POST(
      makeRequest({
        table: "date_format_rules",
        regex_pattern: "\\d{1,2} \\w+ \\d{4}",
        extract_logic:
          "const m = text.match(/(\\d{1,2}) (\\w+) (\\d{4})/); return m ? { date: '2026-06-15', start: '19:00', end: null } : null;",
        example_input: "15 June 2026, 7pm",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result).toMatchObject({ date: "2026-06-15", start: "19:00" });
  });

  it("evaluates a price_patterns extract_logic against the example", async () => {
    const res = await POST(
      makeRequest({
        table: "price_patterns",
        regex_pattern: "\\$\\d+",
        extract_logic:
          "const m = text.match(/\\$(\\d+)/); return m ? { min: +m[1], max: +m[1], currency: 'SGD' } : null;",
        example_input: "Tickets from $25",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result).toMatchObject({ min: 25, max: 25, currency: "SGD" });
  });

  it("returns an error string (not a 500) when extract_logic throws", async () => {
    const res = await POST(
      makeRequest({
        table: "price_patterns",
        extract_logic: "throw new Error('boom');",
        example_input: "anything",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result).toBeNull();
    expect(typeof body.error).toBe("string");
  });

  it("reports a regex non-match so the admin sees the rule would not fire", async () => {
    const res = await POST(
      makeRequest({
        table: "date_format_rules",
        regex_pattern: "WONTMATCH",
        extract_logic: "return { date: '2026-01-01', start: null, end: null };",
        example_input: "15 June 2026",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result).toBeNull();
    expect(body.matched).toBe(false);
  });
});
