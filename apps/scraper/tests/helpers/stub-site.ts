/**
 * A site behind `fetch`, for a test of what a source asks for and what it does
 * with the answer. The source runs with its real modules. Only `fetch`, the
 * clock and `AbortSignal.timeout` are stubs, so a timeout can be made to pass.
 *
 *   const run = await visit(scrapeNLB, (url) => page("..."));
 *
 * `run` holds the requests as sent, the rows the source handed over, what the
 * digest gets, the log, and what the source returned or threw. The test file
 * mocks the database client and `upsert.js`, as `recorded-pages.ts` describes.
 */
import { vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";
import { SGTODAY_UA } from "../../src/lib/fetch/fetch.js";
import {
  drainFetchFailures,
  resetFetchFailures,
  type FetchFailure,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
  type StructureWarning,
} from "../../src/lib/health/structure-warnings.js";
import { takeUpserted } from "./upsert-capture.js";

/** The time of a run that names none: the daily one of 24 December 2026. */
const NOW = new Date("2026-12-24T03:00:00+08:00");

/** The clock of one request: `passes()` lets its time limit pass. */
export interface Limit {
  passes: () => Promise<never>;
}

/** How a site answers one request, sent with `body`. It may also throw, as a dead network does. */
export type Answer = (url: string, limit: Limit, body?: string) => Response | Promise<Response>;

export interface Visit {
  /** One text per request, in the order they were made: the address, every header, the options, the body. */
  requests: string[];
  /** `METHOD url` per request, in the same order. */
  asked: string[];
  /** The most requests that were open at the same time. */
  atOnce: number;
  rows: ScraperEvent[];
  failures: FetchFailure[];
  warnings: StructureWarning[];
  log: string[];
  /** What the source returned, or `{ throws }`. */
  outcome: unknown;
}

/** A 200 with this body. An object is sent as JSON. */
export function page(body: string | object, url = ""): Response {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return at(new Response(text, { status: 200 }), url);
}

/** The response as `fetch` gives it: with the address it came from. */
function at(res: Response, url: string): Response {
  Object.defineProperty(res, "url", { value: url });
  return res;
}

const timedOut = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");

const refused =
  (status: number): Answer =>
  (url) =>
    at(new Response("<html>refused</html>", { status }), url);

/** Every answer that is not the page: what each source must say something about. */
export const BAD_ANSWERS: Record<string, Answer> = {
  "HTTP 403": refused(403),
  "HTTP 404": refused(404),
  "HTTP 429": refused(429),
  "HTTP 500": refused(500),
  "no connection": () => {
    throw new TypeError("fetch failed");
  },
  "no answer in time": (_url, limit) => limit.passes(),
  "a body that stops halfway": (url) =>
    at(new Response(new ReadableStream({ pull: (body) => body.error(timedOut()) })), url),
};

interface Timer {
  ms: number;
  abort: AbortController;
}

/** Let the timers of a request run out, the shortest first, until one ends the request. */
function firstToEnd(signal: AbortSignal | null | undefined, timers: Timer[]): number | null {
  for (const { ms, abort } of [...timers].sort((a, b) => a.ms - b.ms)) {
    abort.abort(timedOut());
    if (signal?.aborted) return ms;
  }
  return null;
}

/** Run `source` with `answer` as the whole internet. */
export async function visit(
  source: () => Promise<unknown>,
  answer: Answer,
  now = NOW,
): Promise<Visit> {
  const requests: Array<{ url: string; init: RequestInit; timers: Timer[] }> = [];
  const log: string[] = [];
  let timers: Timer[] = [];
  let open = 0;
  let atOnce = 0;

  vi.useFakeTimers({ toFake: ["Date"], now });
  const spies = [
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const abort = new AbortController();
      timers.push({ ms, abort });
      return abort.signal;
    }),
    ...(["log", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args) => {
        log.push(`${level}: ${args.map(String).join(" ")}`);
      }),
    ),
  ];
  vi.stubGlobal("fetch", async (input: unknown, init: RequestInit = {}) => {
    const request = { url: String(input), init, timers };
    // A timer is made in the call that uses it, so these are all of this request.
    timers = [];
    requests.push(request);
    atOnce = Math.max(atOnce, ++open);
    try {
      const limit: Limit = {
        passes: () =>
          new Promise((_, reject) => {
            init.signal?.addEventListener("abort", () => reject(init.signal!.reason));
            if (firstToEnd(init.signal, request.timers) === null) {
              reject(new Error("the request has no time limit, so it would hang"));
            }
          }),
      };
      return await answer(request.url, limit, init.body == null ? undefined : String(init.body));
    } finally {
      open--;
    }
  });
  resetFetchFailures();
  resetStructureWarnings();
  takeUpserted();

  try {
    const outcome = await source().catch((err: unknown) => ({ throws: String(err) }));
    return {
      requests: requests.map(({ url, init, timers: own }) =>
        [
          `${init.method ?? "GET"} ${url}`,
          ...headersOf(init),
          ...optionsOf(init),
          `time limit: ${firstToEnd(init.signal, own) ?? "no"} ms`,
          ...(init.body == null ? [] : [`body: ${String(init.body)}`]),
        ].join("\n  "),
      ),
      asked: requests.map(({ url, init }) => `${init.method ?? "GET"} ${url}`),
      atOnce,
      rows: takeUpserted(),
      failures: drainFetchFailures(),
      warnings: drainStructureWarnings(),
      log,
      outcome,
    };
  } finally {
    for (const spy of spies) spy.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
}

/** Every header as sent. A key is shown by its length, and our User-Agent by its name. */
function headersOf(init: RequestInit): string[] {
  return [...new Headers(init.headers)].map(([name, value]) => {
    if (name === "user-agent" && value === SGTODAY_UA) return "user-agent: SGTODAY_UA";
    if (/key|authorization/.test(name)) return `${name}: ${value.length} characters`;
    return `${name}: ${value}`;
  });
}

/** Whatever else reaches `fetch`, so an option meant for a helper does not leak into it. */
function optionsOf(init: RequestInit): string[] {
  const { method: _m, headers: _h, body: _b, signal: _s, ...rest } = init;
  return Object.entries(rest).map(([name, value]) => `${name}: ${String(value)}`);
}
