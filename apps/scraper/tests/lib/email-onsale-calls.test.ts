/**
 * On-sale calls in the digest (#569). They were in "Total API calls" and in no
 * "by source" row, and every successful one was reported as a paid call with no
 * outcome: the ladder it reads has no list of its own in the email.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getStats,
  recordCallDetail,
  recordDateCacheHit,
  recordDateCall,
  recordOnSaleCacheHit,
  recordOnSaleCall,
  resetStats,
} from "../../src/lib/deepseek/deepseek-stats.js";
import { renderDigest, type SentDigest } from "./render-digest.js";

async function digestOf(record: () => void): Promise<SentDigest> {
  vi.spyOn(console, "log").mockImplementation(() => {});
  resetStats();
  record();
  return (await renderDigest({ digest: { deepseek: getStats() } }))!;
}

const onSaleCall = () => {
  recordOnSaleCall("sportshub");
  recordCallDetail({
    source: "sportshub",
    kind: "onsale",
    title: "Mars Live",
    outcome: "resolved",
    attempts: 1,
  });
};
const unreportedDateCall = () => {
  recordDateCall("gbtb");
  recordCallDetail({
    source: "gbtb",
    kind: "date",
    title: "Flower Walk",
    outcome: "resolved",
    attempts: 1,
  });
};

afterEach(() => {
  resetStats();
  vi.restoreAllMocks();
});

describe("on-sale calls in the digest", () => {
  it("a successful one is not reported as a call without an outcome", async () => {
    const { text, html } = await digestOf(onSaleCall);
    for (const part of [text, html]) {
      expect(part).toContain("Mars Live");
      expect(part).not.toContain("no reported outcome");
    }
  });

  it("the check says that it leaves them out", async () => {
    const { text } = await digestOf(() => {
      onSaleCall();
      unreportedDateCall();
    });
    expect(text).toContain("Paid calls with no reported outcome: 1\n");
    expect(text).toContain("(excludes category + occurrence + onsale calls");
  });

  it("the calls by source add up to the total", async () => {
    const { text, html } = await digestOf(() => {
      onSaleCall();
      onSaleCall();
      unreportedDateCall();
    });
    expect(text).toContain("Total API calls: 3");
    expect(text).toContain("On-sale (2 calls) by source:\n- sportshub: 2");
    const table = html.slice(html.indexOf("DeepSeek — calls by source"));
    const counts = [...table.slice(0, table.indexOf("</table>")).matchAll(/<b [^>]*>(\d+)<\/b>/g)];
    expect(counts.map((m) => Number(m[1])).reduce((a, b) => a + b, 0)).toBe(3);
  });
});

describe("on-sale answers served from the cache (#596)", () => {
  it("are listed by source and counted among the calls avoided", async () => {
    const { text, html } = await digestOf(() => {
      onSaleCall();
      recordDateCacheHit("gbtb");
      recordOnSaleCacheHit("sportshub");
      recordOnSaleCacheHit("sportshub");
    });
    expect(text).toContain("On-sale cache hits (saved): 2 — sportshub: 2");
    expect(text).toContain("3 cache hits saved");
    const start = html.indexOf("DeepSeek — cache hits (calls avoided)");
    const table = html.slice(start, html.indexOf("</table>", start));
    expect(table).toMatch(/>onsale<\/td>.*?>sportshub<.*?>2<\/b>/s);
  });

  it("show the DeepSeek section in a run that paid for no call", async () => {
    const { text } = await digestOf(() => recordOnSaleCacheHit("sportshub"));
    expect(text).toContain("Total API calls: 0");
    expect(text).toContain("On-sale cache hits (saved): 1 — sportshub: 1");
  });
});
