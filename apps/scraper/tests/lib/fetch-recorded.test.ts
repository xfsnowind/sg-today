import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchJsonRecorded,
  fetchRecorded,
  fetchTextRecorded,
} from "../../src/lib/fetch/fetch-recorded.js";
import {
  drainFetchFailures,
  resetFetchFailures,
  type FetchFailure,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";

// What each source does with these is pinned in `tests/sources/source-requests.test.ts`.

const URL_ = "https://example.com/events";
const answering = (body: string, status = 200) => vi.fn(async () => new Response(body, { status }));

beforeEach(() => {
  resetFetchFailures();
  resetStructureWarnings();
});

describe("fetchTextRecorded", () => {
  it("gives the text and the address it came from", async () => {
    const redirected = async () =>
      Object.defineProperty(new Response("<html>"), "url", { value: "https://example.com/new" });

    expect(await fetchTextRecorded("nlb", URL_, {}, redirected)).toEqual({
      ok: true,
      body: "<html>",
      finalUrl: "https://example.com/new",
    });
    expect(drainFetchFailures()).toEqual([]);
  });

  it("records a refusal and says what the site answered", async () => {
    expect(await fetchTextRecorded("nlb", URL_, {}, answering("", 403))).toEqual({
      ok: false,
      status: 403,
    });
    expect(drainFetchFailures()).toMatchObject([{ source: "nlb", url: URL_, status: 403 }]);
  });

  it("records a body that breaks off, and keeps what was thrown", async () => {
    const cause = new DOMException("The operation was aborted due to timeout", "TimeoutError");
    const breaking = async () =>
      new Response(new ReadableStream({ pull: (body) => body.error(cause) }));

    expect(await fetchTextRecorded("nlb", URL_, {}, breaking)).toEqual({
      ok: false,
      error: cause.message,
      cause,
    });
    expect(drainFetchFailures()).toMatchObject([
      { source: "nlb", url: URL_, error: cause.message },
    ]);
  });

  it("gives `record` the failure instead, and passes on only what fetch knows", async () => {
    const failed: Array<Omit<FetchFailure, "count">> = [];
    const refusing = answering("", 500);

    await fetchTextRecorded(
      "nlb",
      URL_,
      { headers: { Accept: "text/html" }, record: (f) => failed.push(f) },
      refusing,
    );

    expect(failed).toEqual([{ source: "nlb", url: URL_, status: 500 }]);
    expect(drainFetchFailures()).toEqual([]);
    expect(refusing).toHaveBeenCalledWith(URL_, { headers: { Accept: "text/html" } });
  });
});

describe("fetchJsonRecorded", () => {
  const notJson = {
    selector: "events API JSON",
    detail: "answered 200 with a body that is not JSON",
  };

  it("gives the parsed body", async () => {
    const page = await fetchJsonRecorded("nlb", URL_, { notJson }, answering(`{"total":1}`));

    expect(page).toMatchObject({ ok: true, body: { total: 1 } });
  });

  it("records a body that is not JSON as a structure warning, not as a fetch failure", async () => {
    const page = await fetchJsonRecorded("nlb", URL_, { notJson }, answering("<html>"));

    expect(page).toMatchObject({ ok: false, notJson: true });
    expect(drainStructureWarnings()).toMatchObject([{ source: "nlb", url: URL_, ...notJson }]);
    expect(drainFetchFailures()).toEqual([]);
  });

  it("records a refusal as a fetch failure", async () => {
    await fetchJsonRecorded("nlb", URL_, { notJson }, answering("<html>", 429));

    expect(drainFetchFailures()).toMatchObject([{ source: "nlb", status: 429 }]);
    expect(drainStructureWarnings()).toEqual([]);
  });
});

describe("fetchRecorded", () => {
  it("records what `read` throws", async () => {
    const page = await fetchRecorded(
      "sportshub",
      URL_,
      {},
      () => Promise.reject(new Error("no date on the page")),
      answering("<html>"),
    );

    expect(page).toMatchObject({ ok: false, error: "no date on the page" });
    expect(drainFetchFailures()).toMatchObject([
      { source: "sportshub", url: URL_, error: "no date on the page" },
    ]);
  });
});

/**
 * A source that records by hand is one that can forget to: four of them sat dry for
 * 39 to 60 days (CLAUDE.md, "Scraper failures must never be silent"). Ask with
 * `fetchTextRecorded`, `fetchJsonRecorded` or `fetchRecorded` instead.
 */
it("no source records a fetch failure by hand", () => {
  const sources = new URL("../../src/sources/", import.meta.url);
  const byHand = readdirSync(sources).filter((file) =>
    /\brecordFetchFailure\b/.test(readFileSync(new URL(file, sources), "utf-8")),
  );

  expect(byHand).toEqual([]);
});
