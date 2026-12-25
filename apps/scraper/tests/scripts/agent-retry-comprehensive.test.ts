/**
 * Phase 4 of the event audit, `agent-retry-comprehensive.ts`, from the
 * candidate list to the overrides that merge-retry folds in. The browser proxy
 * and both ticket APIs are stubs, and the pauses between requests are counted
 * instead of waited for.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "audit-retry-"));
const MERGED = join(dir, "merged.json");
const CANDIDATES = join(dir, "candidates.json");
const RESULT = join(dir, "result.json");
vi.mock("../../scripts/audit-paths.js", () => ({
  PATHS: { merged: MERGED, retryCandidates: CANDIDATES, retryResult: RESULT },
}));

/** What the page showed: the fields that differ from an empty page. */
type Page = Record<string, unknown>;
interface Case {
  id: string;
  source?: string;
  page?: Page;
  /** The page's text, read by the script that runs in the page. */
  text?: string;
  /** What SISTIC's event-detail API says of it, where that is not `ANSWER`. */
  sistic?: Record<string, unknown>;
  reasons?: string[];
  row?: Record<string, unknown>;
  outcome: Record<string, string>;
  notes: string;
}

/** SISTIC's answers as the scraper recorded them. */
const RECORDED = join(import.meta.dirname, "../fixtures/recorded/sistic");
const ANSWERS: Record<string, unknown>[] = readdirSync(RECORDED)
  .filter((file) => file.endsWith("event-detail.json"))
  .map((file) => JSON.parse(readFileSync(join(RECORDED, file), "utf8")));
/** One of them, without its price: the fields a case does not name keep their real shape. */
const ANSWER = {
  ...ANSWERS.find((a) => a.alias === "lite_heritageinacup2025"),
  min_price: null,
  max_price: null,
  price: null,
  ticket_pricing: null,
};

const DATE = ["dt:unverifiable"];
const PRICE = ["px:price_unverifiable"];
const confirmed = { datetime_issue: "correct" };
const unknown = { datetime_issue: "permanently_unverifiable" };

// Every row starts on 30 May 2027, 7pm in Singapore. The run is on 1 May.
const CASES: Case[] = [
  {
    id: "jsonld-start",
    page: { jsonldEvents: [{ startDate: "2027-05-30T19:00:00+08:00" }] },
    outcome: confirmed,
    notes: "JSON-LD Event.startDate matches DB SGT",
  },
  {
    id: "jsonld-range",
    page: { jsonldEvents: [{ startDate: "2027-04-01", endDate: "2027-06-30" }] },
    outcome: confirmed,
    notes: "JSON-LD range 2027-04-01..2027-06-30 covers DB and today",
  },
  {
    id: "jsonld-range-not-open-yet",
    page: { jsonldEvents: [{ startDate: "2027-05-10", endDate: "2027-06-30" }] },
    outcome: unknown,
    notes: "cdp probed",
  },
  {
    id: "jsonld-session",
    page: {
      jsonldEvents: [
        { startDate: "2027-05-10", subEvent: [{ startDate: "2027-05-30T19:00:00+08:00" }] },
      ],
    },
    outcome: confirmed,
    notes: "JSON-LD subEvent[] session matches DB",
  },
  {
    id: "jsonld-start-is-no-date",
    page: { jsonldEvents: [{ startDate: "soon" }] },
    outcome: unknown,
    notes: "cdp probed",
  },
  {
    id: "stored-start-is-no-date",
    page: { bodyText: "Doors open May 30, 2027" },
    row: { stored_start: "soon" },
    outcome: unknown,
    notes: "cdp probed",
  },
  {
    id: "festival-range",
    page: { dateRanges: ["28 May - 2 Jun 2027"] },
    outcome: confirmed,
    notes: `festival range "28 May - 2 Jun 2027" covers DB`,
  },
  {
    id: "daily",
    page: { dailyMarkers: true },
    outcome: confirmed,
    notes: "Daily/Ongoing marker + DB within ±90d of today",
  },
  {
    id: "daily-but-months-away",
    page: { dailyMarkers: true },
    row: { stored_start: "2027-08-30T11:00:00Z" },
    outcome: unknown,
    notes: "cdp probed",
  },
  {
    id: "inline-day-month",
    page: { inlineDates: ["12 Persons", "30 May"] },
    outcome: confirmed,
    notes: `body inline date "30 May" matches DB SGT`,
  },
  {
    id: "inline-other-year",
    page: { inlineDates: ["30 May 2026"] },
    outcome: unknown,
    notes: "cdp probed",
  },
  {
    id: "text-day-first",
    text: "Sat 29 May 2027 and Sun 30 May 2027",
    outcome: confirmed,
    notes: `body inline date "30 May 2027" matches DB SGT`,
  },
  {
    id: "text-end-of-a-longer-number",
    text: "Season 2030 May edition, 2030 May - 2 Jun 2027",
    outcome: unknown,
    notes: "cdp probed",
  },
  {
    id: "month-day",
    page: { bodyText: "Doors open May 30, 2027 at 7pm" },
    outcome: confirmed,
    notes: `body text contains "May 30, 2027" matching DB SGT`,
  },
  {
    id: "iso",
    page: { bodyText: "start=2027-05-30" },
    outcome: confirmed,
    notes: "DB SGT date 2027-05-30 appears verbatim in body text",
  },
  {
    id: "day-first-numbers",
    page: { bodyText: "Date 30/5/2027" },
    outcome: confirmed,
    notes: "DB SGT date appears as numeric DD/MM/YYYY in body",
  },
  {
    id: "no-date",
    page: { bodyText: "Come and join us" },
    outcome: unknown,
    notes: "cdp probed",
  },
  {
    id: "price-within-a-dollar",
    reasons: PRICE,
    page: { bodyText: "x", jsonldOffers: [{ price: "20.50" }, { price: 41 }] },
    row: { stored_price_min: 20, stored_price_max: 40 },
    outcome: { price_issue: "price_correct" },
    notes: "cdp probed",
  },
  {
    id: "price-differs",
    reasons: PRICE,
    page: { bodyText: "x", bodyPrices: [20, 60] },
    row: { stored_price_min: 20, stored_price_max: 40 },
    outcome: { price_issue: "permanently_unverifiable" },
    notes: "cdp probed",
  },
  {
    id: "free-page-paid-row",
    reasons: PRICE,
    page: { bodyText: "x", freeAdmissionMarker: true, bodyPrices: [20] },
    row: { stored_price_min: 20, stored_price_max: 20 },
    outcome: { price_issue: "is_free_mismatch" },
    notes: "cdp probed",
  },
  {
    id: "sistic-api",
    source: "sistic",
    sistic: {
      event_date: "Sun, 30 May 2027",
      start_date: "Sun, 30 May 2027",
      end_date: "Sun, 30 May 2027",
      min_price: "38",
      max_price: "88",
    },
    reasons: [...DATE, ...PRICE],
    row: { stored_price_min: 38, stored_price_max: 88 },
    outcome: { datetime_issue: "correct", price_issue: "price_correct" },
    notes: "sistic API probed",
  },
  {
    id: "sistic-daily",
    source: "sistic",
    sistic: {
      event_date: "Daily",
      start_date: "Sun, 30 May 2027",
      end_date: "Wed, 30 Jun 2027",
    },
    outcome: confirmed,
    notes: "sistic event_date='Daily/Ongoing'",
  },
  {
    id: "sistic-run",
    source: "sistic",
    sistic: {
      event_date: "Sun, 30 May - Sat, 05 Jun 2027",
      start_date: "Sun, 30 May 2027",
      end_date: "Sat, 05 Jun 2027",
    },
    outcome: confirmed,
    notes: "sistic API probed",
  },
  {
    id: "sistic-wheelchair-tier",
    source: "sistic",
    sistic: {
      min_price: "38",
      max_price: "88",
      ticket_pricing: "<p>Standard: S$88, S$52<br />Wheelchair : S$38</p>",
    },
    reasons: PRICE,
    row: { stored_price_min: 52, stored_price_max: 88 },
    outcome: { price_issue: "price_correct" },
    notes: "sistic API probed",
  },
  {
    id: "sistic-lowest-price-only",
    source: "sistic",
    sistic: { min_price: "30", max_price: null },
    reasons: PRICE,
    row: { stored_price_min: 30, stored_price_max: null },
    outcome: { price_issue: "price_correct" },
    notes: "sistic API probed",
  },
  {
    id: "sistic-free",
    source: "sistic",
    sistic: { min_price: "0", max_price: "0" },
    reasons: PRICE,
    row: { stored_price_min: 20, stored_price_max: 20 },
    outcome: { price_issue: "is_free_mismatch" },
    notes: "sistic API probed",
  },
  {
    id: "eventbrite-api",
    source: "eventbrite",
    reasons: [...DATE, ...PRICE],
    row: { source_url: "https://www.eventbrite.sg/e/show-tickets-42", stored_is_free: true },
    outcome: { datetime_issue: "correct", price_issue: "price_correct" },
    notes: "eventbrite API probed",
  },
  {
    id: "meetup-never-probed",
    source: "meetup",
    reasons: [...DATE, ...PRICE],
    row: { stored_is_free: true },
    outcome: { datetime_issue: "permanently_unverifiable", price_issue: "price_correct" },
    notes: "meetup Cloudflare-blocked → permanently_unverifiable",
  },
  {
    id: "skipped-host",
    reasons: [...DATE, ...PRICE],
    row: { source_url: "https://www.instagram.com/p/1/" },
    outcome: {
      datetime_issue: "permanently_unverifiable",
      price_issue: "permanently_unverifiable",
    },
    notes: "skipped: social URL — no event metadata",
  },
];

/** The rows that the scraper made of those answers, as `sources/sistic.ts` stores them. */
const STORED: {
  source_id: string;
  start_time: string;
  price_min: number | null;
  price_max: number | null;
}[] = JSON.parse(
  readFileSync(join(import.meta.dirname, "../sources/__golden__/sistic.json"), "utf8"),
).events;

for (const answer of ANSWERS) {
  const stored = STORED.find((e) => e.source_id === answer.alias);
  if (!stored) continue;
  // The start of a weekly show is its next show, and the answer has only the run.
  const daily = answer.event_date === "Daily";
  CASES.push({
    id: stored.source_id,
    source: "sistic",
    sistic: answer,
    reasons: daily ? [...DATE, ...PRICE] : PRICE,
    row: {
      stored_start: stored.start_time,
      stored_price_min: stored.price_min,
      stored_price_max: stored.price_max,
    },
    outcome: { ...(daily && confirmed), price_issue: "price_correct" },
    notes: daily ? "sistic event_date='Daily/Ongoing'" : "sistic API probed",
  });
}

const rows = CASES.map((c) => ({
  event_id: c.id,
  title: c.id,
  source: c.source ?? "gbtb",
  source_url: `https://site.test/events/${c.id}`,
  stored_start: "2027-05-30T11:00:00Z",
  stored_end: null,
  is_recurring: false,
  stored_price_min: null,
  stored_price_max: null,
  stored_currency: "SGD",
  stored_is_free: false,
  ...c.row,
}));

const EMPTY_PAGE = {
  jsonldEvents: [],
  jsonldOffers: [],
  inlineDates: [],
  labelMatches: [],
  dateRanges: [],
  dailyMarkers: false,
  freeAdmissionMarker: false,
  bodyPrices: [],
  bodyText: "",
};

const pauses: number[] = [];
const opened: string[] = [];
const closed: string[] = [];

/** What the script sent to the browser returns on a page of this text. */
function runInPage(script: string, innerText: string): string {
  return new Function("document", `return (${script});`)({
    querySelectorAll: () => [],
    body: { innerText },
  });
}

async function answer(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input);
  if (url.host === "localhost:3456") {
    const target = url.searchParams.get("target")!;
    if (url.pathname === "/new") {
      // Since web-access 2.5.3: POST, with the address as the body.
      if (init?.method !== "POST")
        return Response.json({ error: "POST the URL in the body" }, { status: 400 });
      opened.push(String(init.body));
      return Response.json({ targetId: String(init.body) });
    }
    if (url.pathname === "/close") {
      closed.push(target);
      return Response.json({});
    }
    const { page, text } = CASES.find((c) => target.endsWith(`/${c.id}`))!;
    if (text !== undefined) return Response.json({ value: runInPage(String(init!.body), text) });
    return Response.json({ value: JSON.stringify({ ...EMPTY_PAGE, ...page }) });
  }
  if (url.host === "cms.sistic.com.sg")
    return Response.json({
      ...ANSWER,
      ...CASES.find((c) => c.id === url.searchParams.get("code"))!.sistic,
    });
  if (url.host === "www.eventbriteapi.com")
    return Response.json({
      start: { utc: "2027-05-30T11:00:00Z" },
      ticket_availability: { is_free: true },
    });
  throw new Error(`unexpected request: ${input}`);
}

let output: {
  total_attempted: number;
  counts: Record<string, number>;
  verdict_counts: Record<string, number>;
  results: Array<{ event_id: string; retry_outcome: Record<string, string>; notes: string }>;
};

beforeAll(async () => {
  writeFileSync(MERGED, JSON.stringify({ results: rows }));
  writeFileSync(
    CANDIDATES,
    JSON.stringify([
      ...CASES.map((c, i) => ({ ...rows[i], retry_reasons: c.reasons ?? DATE })),
      { event_id: "not-merged", title: "x", source: "gbtb", source_url: null, retry_reasons: DATE },
    ]),
  );
  vi.stubEnv("AUDIT_TODAY", "2027-05-01");
  vi.stubEnv("EVENTBRITE_API_KEY", "test-key");
  for (const name of [
    "RETRY_SOURCE_FILTER",
    "RETRY_SLICE_INDEX",
    "RETRY_SLICE_TOTAL",
    "RETRY_OUTPUT_PATH",
  ])
    vi.stubEnv(name, undefined);
  vi.stubGlobal("fetch", answer);
  vi.stubGlobal("setTimeout", (fn: () => void, ms: number) => {
    pauses.push(ms);
    queueMicrotask(fn);
  });
  vi.spyOn(console, "log").mockImplementation(() => {});
  await import("../../scripts/agent-retry-comprehensive.js");
  output = await vi.waitFor(() => JSON.parse(readFileSync(RESULT, "utf8")));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const result = (id: string) => output.results.find((r) => r.event_id === id)!;

describe("agent-retry-comprehensive", () => {
  it.each(CASES)("$id", ({ id, outcome, notes }) => {
    expect(result(id).retry_outcome).toEqual(outcome);
    expect(result(id).notes).toBe(notes);
  });

  it("reads every SISTIC answer on record", () => {
    expect(CASES.filter((c) => STORED.some((e) => e.source_id === c.id))).toHaveLength(7);
  });

  it("gives up on a candidate the merged file does not hold", () => {
    expect(result("not-merged")).toEqual({
      event_id: "not-merged",
      retry_outcome: { datetime_issue: "permanently_unverifiable" },
      notes: "candidate not in audit-merged.json",
    });
  });

  it("counts what it tried and what came of it", () => {
    expect(output.total_attempted).toBe(37);
    expect(output.counts).toEqual({ skipped: 1, sistic: 13, eventbrite: 1, meetup: 1, cdp: 20 });
    expect(output.verdict_counts).toEqual({
      dt_correct: 16,
      dt_perm: 10,
      px_correct: 13,
      px_is_free_mismatch: 2,
      px_perm: 2,
      occ_empty: 0,
      occ_perm: 0,
    });
  });

  it("opens and closes one tab per browser candidate and pauses after each, not after an API call", () => {
    expect(opened).toHaveLength(20);
    expect(closed).toEqual(opened);
    expect(pauses.filter((ms) => ms === 2500)).toHaveLength(20);
  });
});
