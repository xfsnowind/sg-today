/**
 * The price call must carry an output ceiling, like every other DeepSeek call
 * (issue #72).
 *
 * `callDeepSeekPrice` sent `{model, messages, temperature, response_format}`
 * and nothing else, so `deepseek-flash` ran with thinking on and no cap. The
 * date, learn, category and on-sale bodies all carry one, and CLAUDE.md makes
 * it a hard rule: an uncapped gbtb date call once generated 10,750 tokens for
 * nothing.
 *
 * The only recorded price spend is one visitsg card (Affordable Art Fair,
 * confidence 90, a valid reusable rule in the answer): 2,903 and 2,851 tokens
 * on two runs, 2,293 on two more (scraper-workflow.md §2.4, commits 001a234b
 * and ea9b7327). Those are TOTALS, prompt included, so each bounds that
 * answer's completion whatever the prompt cost. The price path has no re-ask
 * on truncation, so a ceiling that binds on a real answer loses it.
 *
 * And a ceiling turns spend into a missing answer, so a cut-off must read
 * `truncated` in the digest, not `failed` (the word for a 403 or a timeout).
 *
 * Offline by construction: `fetch` is stubbed and the key is a fake value that
 * only the stub ever sees.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";
import { deepseekLedger } from "../helpers/deepseek-ledger.js";
import { makeScraperEvent } from "../helpers/event.js";

// `applyPriceAutoFix` reaches modules that build a client at import time. The
// truncated path never queries it.
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));

/** Largest recorded price-call spend, prompt + completion (2026-08-11). */
const RECORDED_PRICE_TOTAL_MAX = 2_903;

/** gbtb's uncapped "Various Timings" date generation (2026-09-04). */
const UNCAPPED_RUNAWAY = 10_750;

const PRICE_ANSWER = {
  extracted: { min: 20, max: 50, currency: "SGD", isFree: false },
  is_reusable: false,
  confidence: 90,
  rule: null,
};

function stubFetch(choice: { content: string; finish_reason: string }) {
  const fetchMock = vi.fn(
    async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: choice.content }, finish_reason: choice.finish_reason }],
          usage: { prompt_tokens: 560, completion_tokens: 2_340, total_tokens: 2_900 },
        }),
      }) as unknown as Response,
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("callDeepSeekPrice output ceiling", () => {
  beforeEach(async () => {
    vi.resetModules();
    delete process.env.SKIP_DEEPSEEK;
    process.env.DEEPSEEK_API_KEY = "test-key";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.DEEPSEEK_API_KEY;
  });

  it("sends a max_tokens that fits the recorded price answer and still bounds a runaway", async () => {
    const fetchMock = stubFetch({ content: JSON.stringify(PRICE_ANSWER), finish_reason: "stop" });
    const { callDeepSeekPrice } = await import("../../src/lib/deepseek/deepseek.js");

    await callDeepSeekPrice("visitsg", "Tickets from $20 to $50", { title: "Night Safari" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { max_tokens?: unknown };
    expect(body.max_tokens).toEqual(expect.any(Number));
    expect(body.max_tokens as number).toBeGreaterThan(RECORDED_PRICE_TOTAL_MAX);
    expect(body.max_tokens as number).toBeLessThan(UNCAPPED_RUNAWAY);
  });

  it("reports an answer cut off at the ceiling as truncated, not failed", async () => {
    stubFetch({ content: '{"extracted": {"min": 20, "max"', finish_reason: "length" });
    const { callDeepSeekPrice } = await import("../../src/lib/deepseek/deepseek.js");
    const deepseek = await deepseekLedger();

    const result = await callDeepSeekPrice("visitsg", "Tickets from $20 to $50", {
      title: "Night Safari",
    });

    expect(result).toEqual({ response: null, failure: "truncated" });
    expect(deepseek.calls()).toEqual([
      expect.objectContaining({ kind: "price", title: "Night Safari", outcome: "truncated" }),
    ]);
  });
});

/**
 * A truncation is deterministic: the same snippet overruns the same ceiling on
 * every run. Unless the event is stamped as asked, each daily scrape pays for it
 * again, and so does `runPriceFix`, which selects on the same stamp.
 */
describe("a truncated price answer is not bought again on the next run", () => {
  const SNIPPET = "Tickets from $20 to $50, concessions apply";

  beforeEach(() => {
    vi.resetModules();
    delete process.env.SKIP_DEEPSEEK;
    delete process.env.PRICE_ASKED_COLUMN;
    process.env.DEEPSEEK_API_KEY = "test-key";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.DEEPSEEK_API_KEY;
  });

  /** One scrape process: fresh modules, so nothing is memoized across runs. */
  async function scrapeRun(event: ScraperEvent): Promise<void> {
    vi.resetModules();
    const { applyPriceAutoFix } = await import("../../src/lib/autofix/inline-autofix.js");
    await applyPriceAutoFix(event, "visitsg", SNIPPET);
  }

  it("stamps the event as asked, so the next run makes no call", async () => {
    const fetchMock = stubFetch({
      content: '{"extracted": {"min": 20, "max"',
      finish_reason: "length",
    });
    const event = makeScraperEvent({
      title: "Night Safari",
      start_time: "2026-12-21T12:00:00Z",
      is_free: false,
      source: "visitsg",
      source_id: "night-safari",
    });

    await scrapeRun(event);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(event.raw_price_text).toBe(SNIPPET);
    expect(event.price_asked_at).toEqual(expect.any(String));
    expect(event.price_min).toBeUndefined();

    // The next day's scrape reads the row back with the stamp the upsert wrote.
    await scrapeRun({ ...event });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not stamp a transport failure, which a later run may get past", async () => {
    const fetchMock = vi.fn(
      async () =>
        ({ ok: false, status: 403, text: async () => "forbidden" }) as unknown as Response,
    );
    vi.stubGlobal("fetch", fetchMock);
    const event = makeScraperEvent({
      title: "Night Safari",
      start_time: "2026-12-21T12:00:00Z",
      is_free: false,
      source: "visitsg",
      source_id: "night-safari",
    });

    await scrapeRun(event);
    expect(event.price_asked_at).toBeUndefined();

    await scrapeRun({ ...event });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
