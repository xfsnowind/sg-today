/**
 * `extractOnSale` honours `SKIP_DEEPSEEK` (#76).
 *
 * `audit-local.sh` freezes DeepSeek with `SKIP_DEEPSEEK=1` while a key can
 * still be in the env, so the skip must win over the key: no request, no
 * counted call, and no cache row, because nothing was learned.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args) },
}));

import { extractOnSale } from "../../src/lib/onsale/onsale-extract.js";
import { deepseekLedger, type DeepSeekLedger } from "../helpers/deepseek-ledger.js";

// Label-free prose: the regex reads nothing, so this is the shape that would
// reach the model.
const PROSE_SIG =
  "In August of 2024, Mars also opened Los Angeles' brand-new arena, Intuit Dome. | " +
  "The artist presale and Live Nation presale for Singapore will start on Friday, " +
  "September 11 from 12pm to 11.59pm, while general onsale happens on Monday, " +
  "September 14 at 10am.";

function mockCacheMiss() {
  const upsert = vi.fn().mockResolvedValue({ error: null });
  mockFrom.mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      }),
    }),
    upsert,
  });
  return upsert;
}

let deepseek: DeepSeekLedger;

beforeEach(async () => {
  mockFrom.mockReset();
  deepseek = await deepseekLedger();
  process.env.DEEPSEEK_API_KEY = "test-key";
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.SKIP_DEEPSEEK;
});

describe("extractOnSale under SKIP_DEEPSEEK", () => {
  it.each(["1", "true"])(
    "sends no request, counts no call and caches nothing when SKIP_DEEPSEEK=%s",
    async (value) => {
      process.env.SKIP_DEEPSEEK = value;
      const upsert = mockCacheMiss();
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '{"tiers":[]}' }, finish_reason: "stop" }],
          usage: { prompt_tokens: 300, completion_tokens: 40, total_tokens: 340 },
        }),
      });
      vi.stubGlobal("fetch", fetchMock);

      const r = await extractOnSale("sportshub", PROSE_SIG, { title: "Bruno Mars Live" });

      expect(r).toEqual({ onSaleAt: null, tiers: [], cached: false });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(deepseek.stats().total_api_calls).toBe(0);
      expect(upsert).not.toHaveBeenCalled();
    },
  );
});
