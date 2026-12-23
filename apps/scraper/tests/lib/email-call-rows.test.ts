/**
 * The DeepSeek rows of the digest (#596): each count appears once in each part
 * of the email, and the HTML table marks a call the way the text log does.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getStats,
  recordCallDetail,
  recordCategoryCall,
  recordDateCall,
  recordPriceCall,
  resetStats,
  type DeepSeekCallRecord,
} from "../../src/lib/deepseek/deepseek-stats.js";
import { renderDigest, type SentDigest } from "./render-digest.js";

async function digestOf(record: () => void): Promise<SentDigest> {
  vi.spyOn(console, "log").mockImplementation(() => {});
  resetStats();
  record();
  return (await renderDigest({ digest: { deepseek: getStats() } }))!;
}

afterEach(() => {
  resetStats();
  vi.restoreAllMocks();
});

const occurrences = (part: string, wanted: string) => part.split(wanted).length - 1;

/** The visible words of the "calls by event" row that names `title`. */
function htmlRow(html: string, title: string): string {
  const start = html.indexOf("DeepSeek — calls by event");
  const table = html.slice(start, html.indexOf("</table>", start));
  const row = table.split("<tr").find((r) => r.includes(title));
  if (!row) throw new Error(`no row for ${title}`);
  return row
    .replace(/^[^>]*>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

describe("calls by source", () => {
  const everyKind = () => {
    recordDateCall("gbtb");
    recordDateCall("gbtb", "occurrence");
    recordDateCall("sistic", "learn");
    recordPriceCall("nparks");
  };

  it("the text part prints each kind once", async () => {
    const { text } = await digestOf(everyKind);
    for (const label of ["Date", "Occurrence", "Rule learning", "Price"]) {
      expect(occurrences(text, `${label} (1 calls) by source:`), label).toBe(1);
    }
  });

  it("the HTML part has them in its table only", async () => {
    const { html } = await digestOf(everyKind);
    expect(html).toContain("DeepSeek — calls by source");
    for (const label of ["Date", "Occurrence", "Rule learning", "Price"]) {
      expect(html, label).not.toContain(`${label} (1 calls) by source:`);
    }
  });
});

describe("the marks of a call in the HTML table", () => {
  const rowOf = async (call: Partial<DeepSeekCallRecord>) => {
    const { html } = await digestOf(() => {
      recordCategoryCall(3);
      recordCallDetail({
        source: "category-batch",
        kind: "category",
        title: "3 events",
        outcome: "resolved",
        attempts: 1,
        ...call,
      });
    });
    return htmlRow(html, "3 events");
  };

  it("says that a call timed out, and after how many requests", async () => {
    const row = await rowOf({ outcome: "failed", attempts: 3, timed_out: true });
    expect(row).toContain("(timeout, no response)");
    expect(row).toContain("×3");
  });

  it("says that a category batch asked for anchors", async () => {
    expect(await rowOf({ anchor_lane: true })).toContain("[anchor]");
  });

  it("says that a category batch gave its anchors up", async () => {
    const row = await rowOf({ anchor_lane: true, retried_without_anchor: true, attempts: 2 });
    expect(row).toContain("(re-asked without anchors)");
  });

  it("leaves a plain call unmarked", async () => {
    const row = await rowOf({ usage: { prompt: 10, completion: 5, total: 15 } });
    expect(row).toBe("category-batch 3 events category resolved 15");
  });
});
