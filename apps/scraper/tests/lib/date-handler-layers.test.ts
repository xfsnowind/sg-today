import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DateFormatRule } from "@sg-today/types";

/**
 * Which layer of `extractDateTime` wins when two of them can parse the same
 * text, and that every key of its source-handler table loads a handler. These
 * record today's order, so SEXT-06 in #69 (the chain as an array of layers)
 * must keep every case green.
 *
 * The chain, in order: ISO (layer 0), the source's learned rules (1), the
 * shared parser on text with no calendar date (2), the source handler (3), the
 * shared parser on text with a calendar date (3.5). Layers 0 and 3.5 never
 * both parse one text (the shared parser reads no ISO string), nor do 2 and
 * 3.5 (the calendar-date test sends a text to exactly one of them).
 *
 * The rules are real: `date_format_rules` rows in the PostgREST fake, run by
 * the real rule engine. A probe handler and a probe rule answer dates no text
 * here names, so the result shows which layer answered.
 */

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

/**
 * Each handler module behind the table, wrapped: the real module loads, and
 * its `handle` answers `DISPATCH_PROBE` with the module's own name and runs the
 * real `handle` for any other text. A key whose loader fails, or whose module
 * has no `handle`, falls through to null.
 */
const wrap = vi.hoisted(
  () => async (name: string, importOriginal: () => Promise<{ handle?: unknown }>) => {
    const real = await importOriginal();
    if (typeof real.handle !== "function") throw new Error(`${name} has no handle()`);
    const realHandle = real.handle as (text: string, ctx?: unknown) => unknown;
    return {
      ...real,
      handle: (text: string, ctx?: unknown) =>
        text === "probe text for handler dispatch"
          ? { date: "2030-01-01", start: null, end: null, endDate: null, module: name }
          : realHandle(text, ctx),
    };
  },
);
vi.mock("../../src/lib/handlers/sistic.js", (orig) => wrap("sistic", orig));
vi.mock("../../src/lib/handlers/sportshub.js", (orig) => wrap("sportshub", orig));
vi.mock("../../src/lib/handlers/gbtb.js", (orig) => wrap("gbtb", orig));
vi.mock("../../src/lib/handlers/nparks.js", (orig) => wrap("nparks", orig));
vi.mock("../../src/lib/handlers/onepa.js", (orig) => wrap("onepa", orig));
vi.mock("../../src/lib/handlers/mandai.js", (orig) => wrap("mandai", orig));
vi.mock("../../src/lib/handlers/sentosa.js", (orig) => wrap("sentosa", orig));
vi.mock("../../src/lib/handlers/esplanade.js", (orig) => wrap("esplanade", orig));
vi.mock("../../src/lib/handlers/natgallery.js", (orig) => wrap("natgallery", orig));
vi.mock("../../src/lib/handlers/stb.js", (orig) => wrap("stb", orig));

const { extractDateTime, registerHandler } = await import("../../src/lib/dates/date-handler.js");
const { clearRuleCache } = await import("../../src/lib/rules/rule-engine.js");

const SOURCE = "layer-probe";

/** No calendar date: the shared parser reads it as the next Thursday. */
const UNDATED = "Every Thursdays : 8PM to 10.30PM";
/** A calendar date: the shared parser reads it after the handler. */
const DATED = "Fri, 16 May 2026 2PM - 4PM";
const ISO = "2026-06-15T14:30";
/** Read by nothing but the probes. */
const OPAQUE = "some unparseable text here";

const ISO_RESULT = { date: "2026-06-15", start: "14:30", endDate: null, end: null };
const SHARED_UNDATED_RESULT = { start: "20:00", end: "22:30", date: "2026-06-04", endDate: null };
const SHARED_DATED_RESULT = {
  start: "14:00",
  end: "16:00",
  date: "2026-05-16",
  endDate: "2026-05-16",
};
const RULE_RESULT = { date: "2031-03-03", start: "21:21", end: null, endDate: null };
const HANDLER_RESULT = { date: "2032-04-04", start: "12:12", end: null, endDate: null };

function probeRule(): DateFormatRule {
  return {
    id: "rule-1",
    source: SOURCE,
    pattern_name: "probe",
    regex_pattern: ".",
    extract_logic: `return ${JSON.stringify(RULE_RESULT)};`,
    example_input: null,
    example_output: null,
    priority: 5,
    is_active: true,
    auto_generated: true,
    created_at: "2026-05-01T00:00:00Z",
  };
}

/** What the source's layers hold for the next call: a rule, a handler, both or neither. */
function layers({ rule = false, handler }: { rule?: boolean; handler?: () => unknown }) {
  db.reset({ date_format_rules: rule ? [probeRule()] : [] });
  clearRuleCache();
  registerHandler(SOURCE, async () => ({
    handle: (handler ?? (() => null)) as never,
  }));
}

beforeAll(() => {
  // The shared parser dates a weekday by the clock: pin it to Monday 1 June 2026.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-01T10:00:00+08:00"));
});
afterAll(() => {
  vi.useRealTimers();
});
beforeEach(() => {
  layers({});
});

describe("extractDateTime layer precedence", () => {
  it("each probe text reaches the layer it is meant for", async () => {
    expect(await extractDateTime(ISO, SOURCE)).toEqual(ISO_RESULT);
    expect(await extractDateTime(UNDATED, SOURCE)).toEqual(SHARED_UNDATED_RESULT);
    expect(await extractDateTime(DATED, SOURCE)).toEqual(SHARED_DATED_RESULT);
    expect(await extractDateTime(OPAQUE, SOURCE)).toBeNull();
  });

  it("ISO beats a learned rule", async () => {
    layers({ rule: true });
    expect(await extractDateTime(ISO, SOURCE)).toEqual(ISO_RESULT);
  });

  it("ISO beats the source handler", async () => {
    layers({ handler: () => HANDLER_RESULT });
    expect(await extractDateTime(ISO, SOURCE)).toEqual(ISO_RESULT);
  });

  it("a learned rule beats the shared parser on undated text", async () => {
    layers({ rule: true });
    expect(await extractDateTime(UNDATED, SOURCE)).toEqual(RULE_RESULT);
  });

  it("a learned rule beats the source handler", async () => {
    layers({ rule: true, handler: () => HANDLER_RESULT });
    expect(await extractDateTime(OPAQUE, SOURCE)).toEqual(RULE_RESULT);
  });

  it("a learned rule beats the shared parser on dated text", async () => {
    layers({ rule: true });
    expect(await extractDateTime(DATED, SOURCE)).toEqual(RULE_RESULT);
  });

  it("the shared parser beats the source handler on undated text", async () => {
    layers({ handler: () => HANDLER_RESULT });
    expect(await extractDateTime(UNDATED, SOURCE)).toEqual(SHARED_UNDATED_RESULT);
  });

  it("the source handler beats the shared parser on dated text", async () => {
    layers({ handler: () => HANDLER_RESULT });
    expect(await extractDateTime(DATED, SOURCE)).toEqual(HANDLER_RESULT);
  });

  it("the source handler's result wins even when it has no date", async () => {
    const timeOnly = { date: null, start: "09:00", end: null, endDate: null };
    layers({ handler: () => timeOnly });
    expect(await extractDateTime(DATED, SOURCE)).toEqual(timeOnly);
  });

  it("a handler that declines dated text leaves it to the shared parser", async () => {
    layers({ handler: () => null });
    expect(await extractDateTime(DATED, SOURCE)).toEqual(SHARED_DATED_RESULT);
  });

  it("a handler that throws on dated text leaves it to the shared parser", async () => {
    layers({
      handler: () => {
        throw new Error("handler broke");
      },
    });
    expect(await extractDateTime(DATED, SOURCE)).toEqual(SHARED_DATED_RESULT);
  });
});

describe("the source-handler table", () => {
  // Key -> the handler module it loads. Six of these (onepa to stb) have no
  // caller today and are frozen until P8 (DATE-01), so they stay listed.
  const TABLE: Array<[string, string]> = [
    ["sistic", "sistic"],
    ["sportshub", "sportshub"],
    ["gbtb", "gbtb"],
    ["nparks", "nparks"],
    ["onepa", "onepa"],
    ["mandai", "mandai"],
    ["sentosa", "sentosa"],
    ["esplanade", "esplanade"],
    ["national-gallery", "natgallery"],
    ["stb", "stb"],
  ];

  it.each(TABLE)("%s loads the %s handler", async (key, module) => {
    expect(await extractDateTime("probe text for handler dispatch", key)).toEqual({
      date: "2030-01-01",
      start: null,
      end: null,
      endDate: null,
      module,
    });
  });

  it("a source with no key gets no handler", async () => {
    expect(await extractDateTime("probe text for handler dispatch", "eventbrite")).toBeNull();
  });
});
