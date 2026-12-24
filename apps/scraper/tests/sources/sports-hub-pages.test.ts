/**
 * What a run of the sportshub source makes of every page recorded from thekallang.com.sg:
 * the log, what the digest gets and the whole row. `__golden__/sportshub-pages.txt` has a
 * part per file of `tests/fixtures/kallang/` and `tests/fixtures/sportshub/`, so a new
 * recording is in it by itself. The date pipeline, the price, the sessions, the split and
 * the ticket release are the real modules.
 *
 * Each page has a run of its own: pages of one run are read five at a time, and the order
 * of their log lines is no part of what the source promises.
 *
 * Pages that a test writes to make one point are in `sports-hub.test.ts`.
 */
import { afterAll, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: { deepseek_onsale_cache: { unique: [["source", "raw_text_hash"]] } },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { readdirSync } from "node:fs";
import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import { EVENTS_URL, scrapeSportsHub } from "../../src/sources/sports-hub.js";
import { loadFixture } from "../fixtures/_helpers/load.js";
import { stableJson } from "../helpers/recorded-pages.js";
import { kallangOthers } from "../helpers/source-pages.js";
import { BAD_ANSWERS, page, visit } from "../helpers/stub-site.js";

/** Before every show of the recorded pages, so that each can still get its ticket release. */
const NOW = new Date("2026-06-01T03:00:00+08:00");

/** The card of every event page: a concert, on a day that is not the one of the page. */
const card = {
  title: "The Show",
  description: "Live in concert",
  displayDate: "1 Jul 2026",
  dates: ["2026-07-01"],
  venue: "National Stadium",
  priceType: "Payable",
  tag: { name: "Entertainment" },
  webDetailPath: "/en/things-to-do/events/the-show.html",
};
const listing = `<div data-cmp-is="cardListing" data-component="cardListing" data-props="${JSON.stringify(
  { cardList: [card] },
).replaceAll('"', "&quot;")}"></div>`;

const recorded = ["kallang", "sportshub"].flatMap((source) =>
  readdirSync(new URL(`../fixtures/${source}`, import.meta.url))
    .sort()
    .map((file) => ({ source, file })),
);

/**
 * A run that finds this recording: a listing without its event pages, or the page of `card`.
 * Some of the recordings are a part of a page, without the cards of other events that end it.
 */
function scrape(source: string, file: string) {
  const html = loadFixture(source, file);
  const whole = html.includes("cardcarousel") ? html : html + kallangOthers;
  const [list, event] = file.startsWith("listing-") ? [html, null] : [listing, whole];
  return visit(
    scrapeSportsHub,
    (url, limit) => {
      if (url === EVENTS_URL) return page(list, url);
      return event === null ? BAD_ANSWERS["HTTP 404"](url, limit) : page(event, url);
    },
    NOW,
  );
}

afterAll(() => vi.unstubAllEnvs());

it("reads every recorded page as it did", async () => {
  const parts: string[] = [];
  for (const { source, file } of recorded) {
    db.reset();
    clearRuleCache();
    clearScrapeSessionDedup();
    const run = await scrape(source, file);
    parts.push(
      [
        `=== ${source}/${file}`,
        ...run.log,
        ...run.failures.map((failure) => `digest, fetch failure: ${stableJson(failure, 0)}`),
        ...run.warnings.map((warning) => `digest, structure warning: ${stableJson(warning, 0)}`),
        ...run.rows.flatMap((row) => [
          "row:",
          ...Object.entries(row)
            .map(([field, value]) => `  ${field}: ${stableJson(value, 0)}`)
            .sort(),
        ]),
        `returns: ${stableJson(run.outcome, 0)}`,
      ].join("\n"),
    );
  }
  await expect(`${parts.join("\n\n")}\n`).toMatchFileSnapshot("./__golden__/sportshub-pages.txt");
});
