/**
 * Recorded-page tests: a source runs against the responses its site gave on
 * one day, and the test pins what it handed to `upsertEvents`.
 *
 * A recording is `tests/fixtures/recorded/<source>/manifest.json` plus one body
 * file per response. `tests/recorder/` makes them: it runs the source through
 * `ALL_SOURCES` with the live site behind `fetch`, trims each listing to a
 * handful of events before the source sees it, and saves every request and
 * response. A replay therefore asks for exactly what the recorded run asked for,
 * and anything new shows up in `unrecorded`.
 *
 * The replay pins the clock to the recording's time, answers each request from
 * the recording, and returns the run as a value whose key order and row order
 * do not depend on how the source builds it: rows are sorted by `source_id`,
 * requests and failure lines are sorted, and `stableJson` sorts object keys. So
 * the pinned output changes when what the source produces changes, and not when
 * its internals are reordered.
 *
 * The test file mocks two modules, as `vi.mock` must be hoisted:
 *
 *   const db = await vi.hoisted(async () => {
 *     vi.stubEnv("DEEPSEEK_API_KEY", "");
 *     const { fakeSupabase } = await import("../helpers/supabase-fake.js");
 *     return fakeSupabase();
 *   });
 *   vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
 *   vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";
import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { takeUpserted } from "./upsert-capture.js";

export const RECORDINGS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "fixtures",
  "recorded",
);

/** One request the recorded run made and the response it got. */
export interface RecordedExchange {
  method: string;
  /** As requested, with secret query parameters removed (`stripSecrets`). */
  url: string;
  /** The request body, JSON in canonical form (`canonicalBody`). */
  body?: string;
  status: number;
  contentType?: string;
  /** `Response.url` after redirects, when it differs from `url`. */
  finalUrl?: string;
  /** The response body, relative to the manifest. */
  file: string;
}

export interface Recording {
  source: string;
  /** When it was recorded: the replay's clock. */
  recordedAt: string;
  /** How the responses were trimmed and redacted. */
  note: string;
  exchanges: RecordedExchange[];
}

/** Query parameters that carry a credential. Eventbrite sends its key as `?token=`. */
const SECRET_PARAMS = ["token"];

export function stripSecrets(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  for (const p of SECRET_PARAMS) parsed.searchParams.delete(p);
  return parsed.toString();
}

/** A request body as recorded: JSON re-serialised with sorted keys, anything else as sent. */
export function canonicalBody(body: unknown): string | undefined {
  if (body == null) return undefined;
  const text = typeof body === "string" ? body : String(body);
  try {
    return stableJson(JSON.parse(text), 0);
  } catch {
    return text;
  }
}

export function requestKey(method: string, url: string, body?: string): string {
  return [method.toUpperCase(), stripSecrets(url), body].filter(Boolean).join(" ");
}

/** JSON with every object's keys sorted, so key order is not part of the value. */
export function stableJson(value: unknown, indent = 2): string {
  return JSON.stringify(value, (_key, v: unknown) => sortKeys(v), indent);
}

function sortKeys(v: unknown): unknown {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return v;
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

function loadRecording(source: string): Recording {
  return JSON.parse(readFileSync(join(RECORDINGS_DIR, source, "manifest.json"), "utf-8"));
}

function readRecordedBody(source: string, exchange: RecordedExchange): string {
  return readFileSync(join(RECORDINGS_DIR, source, exchange.file), "utf-8");
}

/** Statuses a `Response` must have no body for, not even an empty one. */
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

/** A `Response` for a recorded exchange, `url` included (esplanade and natgallery read it). */
export function recordedResponse(exchange: RecordedExchange, body: string): Response {
  const res = new Response(NULL_BODY_STATUSES.has(exchange.status) ? null : body, {
    status: exchange.status,
    headers: exchange.contentType ? { "content-type": exchange.contentType } : {},
  });
  Object.defineProperty(res, "url", { value: exchange.finalUrl ?? exchange.url });
  return res;
}

function fetchArgs(input: unknown, init?: RequestInit): { method: string; url: string } {
  if (input instanceof Request) return { method: input.method, url: input.url };
  return { method: init?.method ?? "GET", url: String(input) };
}

interface ReplayedRun<T> {
  /** What the scrape function returned. */
  result: T;
  /** Every row handed to `upsertEvents`, sorted by `source_id` (stable). */
  events: ScraperEvent[];
  /** Every request made, as `requestKey`, sorted. Repeats stay. */
  requests: string[];
  /** Requests the recording has no response for; each was answered 404. */
  unrecorded: string[];
  /** What the digest would list for this run. */
  fetchFailures: unknown[];
  structureWarnings: unknown[];
}

/**
 * Run `scrape` against `source`'s recording with the clock at the recording's
 * time. A request the recording lacks answers 404 and is listed in
 * `unrecorded`; a test should expect that list to be empty. `change` edits each
 * body first, for a site that no longer answers as it did.
 */
export async function replayRecording<T>(
  source: string,
  scrape: () => Promise<T>,
  change: (body: string) => string = (body) => body,
): Promise<ReplayedRun<T>> {
  const recording = loadRecording(source);
  const byKey = new Map(
    recording.exchanges.map((e) => [requestKey(e.method, e.url, e.body), e] as const),
  );
  const requests: string[] = [];
  const unrecorded: string[] = [];

  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(recording.recordedAt));
  vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
    const { method, url } = fetchArgs(input, init);
    const key = requestKey(method, url, canonicalBody(init?.body));
    requests.push(key);
    const exchange = byKey.get(key);
    if (!exchange) {
      unrecorded.push(key);
      return new Response("not in the recording", { status: 404 });
    }
    return recordedResponse(exchange, change(readRecordedBody(source, exchange)));
  });
  resetFetchFailures();
  resetStructureWarnings();
  takeUpserted();

  try {
    const result = await scrape();
    const events = takeUpserted().sort((a, b) =>
      a.source_id < b.source_id ? -1 : a.source_id > b.source_id ? 1 : 0,
    );
    return {
      result,
      events,
      requests: requests.sort(),
      unrecorded: unrecorded.sort(),
      fetchFailures: sortedByJson(drainFetchFailures()),
      structureWarnings: sortedByJson(drainStructureWarnings()),
    };
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
}

function sortedByJson<T>(items: T[]): T[] {
  return items
    .map((item) => [stableJson(item, 0), item] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, item]) => item);
}
