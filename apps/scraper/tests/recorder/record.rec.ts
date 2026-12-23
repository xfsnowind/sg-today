/**
 * Records one source's live pages for its recorded-page test
 * (`tests/helpers/recorded-pages.ts`). Never part of `pnpm test`: the default
 * vitest config does not match `*.rec.ts`.
 *
 *   cd apps/scraper
 *   RECORD_SOURCE=nlb RECORD_CACHE=/some/scratch/dir \
 *     pnpm exec vitest run --config vitest.record.config.ts
 *
 * The source runs as the daily run calls it (its `ALL_SOURCES` entry) and makes
 * the requests it always makes, with three things swapped out:
 *   - the database is the in-memory fake, so nothing is read from or written to
 *     Supabase;
 *   - DeepSeek is off: no key, `SKIP_DEEPSEEK=1`, and its host is refused;
 *   - `upsertEvents` keeps the rows instead of writing them.
 *
 * Every response passes through the source's recipe (`recipes.ts`) before the
 * source reads it. The recipe cuts each listing to a few events, so the source
 * then asks for only those events' detail pages, and the recorder redacts email
 * addresses, Singapore phone numbers, Google API keys and an API's account id
 * (`redact` in recipes.ts) and turns CRLF into LF (git would on commit). What is saved is the trimmed response, so the replay sees exactly
 * what this run saw.
 *
 * `RECORD_CACHE` keeps every raw response by request, and a later run reads
 * from it before going to the network: changing a recipe and recording again
 * asks the site only for pages it has not answered yet. The cache also keeps
 * the first run's clock, and every run of the source uses it (the replay does
 * too), so recording again from the cache gives the same recording.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  RECORDINGS_DIR,
  canonicalBody,
  recordedResponse,
  requestKey,
  stableJson,
  stripSecrets,
  type RecordedExchange,
  type Recording,
} from "../helpers/recorded-pages.js";
import { takeUpserted } from "../helpers/upsert-capture.js";
import { RECIPES, redact } from "./recipes.js";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  vi.stubEnv("SKIP_DEEPSEEK", "1");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

const SOURCE = process.env.RECORD_SOURCE ?? "";
const CACHE = process.env.RECORD_CACHE ?? "";
const MAX_REQUESTS = Number(process.env.RECORD_MAX_REQUESTS ?? 60);

interface Raw {
  status: number;
  contentType?: string;
  finalUrl: string;
  text: string;
}

async function fetchRaw(input: unknown, init: RequestInit | undefined, key: string): Promise<Raw> {
  const file = join(CACHE, SOURCE, `${createHash("sha256").update(key).digest("hex")}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf-8"));
  const res = await globalThis.__recorderRealFetch(input as RequestInfo, init);
  const raw: Raw = {
    status: res.status,
    contentType: res.headers.get("content-type") ?? undefined,
    // Never keep a credential, even in the scratch cache.
    finalUrl: stripSecrets(res.url),
    text: await res.text(),
  };
  mkdirSync(join(CACHE, SOURCE), { recursive: true });
  writeFileSync(file, JSON.stringify(raw));
  return raw;
}

function extension(contentType: string | undefined, text: string): string {
  try {
    JSON.parse(text);
    return "json";
  } catch {
    // not JSON, whatever the header says
  }
  if (!contentType) return "txt";
  if (contentType.includes("html")) return "html";
  if (contentType.includes("xml")) return "xml";
  return "txt";
}

function slug(url: string): string {
  const u = new URL(url);
  return `${u.hostname}${u.pathname}`
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

declare global {
  var __recorderRealFetch: typeof fetch;
}

it(`records ${SOURCE || "(set RECORD_SOURCE)"}`, async () => {
  const recipe = RECIPES[SOURCE];
  expect(recipe, `no recipe for "${SOURCE}" in recipes.ts`).toBeDefined();
  expect(CACHE, "set RECORD_CACHE to a scratch directory").not.toBe("");

  const { ALL_SOURCES } = await import("../../src/lib/run/orchestrator.js");
  const entry = ALL_SOURCES.find((s) => s.source === SOURCE);
  expect(entry, `"${SOURCE}" is not in ALL_SOURCES`).toBeDefined();

  // The clock of the first recording of this source, kept with the cache, so
  // recording again from the cache runs the source on the same day.
  const atFile = join(CACHE, SOURCE, "recorded-at.txt");
  if (!existsSync(atFile)) {
    mkdirSync(join(CACHE, SOURCE), { recursive: true });
    writeFileSync(atFile, new Date().toISOString());
  }
  const recordedAt = readFileSync(atFile, "utf-8").trim();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(recordedAt));
  const exchanges: RecordedExchange[] = [];
  /** What is saved, by file. */
  const bodies = new Map<string, string>();
  /** What the source read, by file (differs from `bodies` only under `saveAs`). */
  const served = new Map<string, string>();
  const refused: string[] = [];
  let requests = 0;

  globalThis.__recorderRealFetch ??= globalThis.fetch;
  vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
    const method = input instanceof Request ? input.method : (init?.method ?? "GET");
    const url = input instanceof Request ? input.url : String(input);
    const body = canonicalBody(init?.body);
    const key = requestKey(method, url, body);
    if (!recipe.hosts.includes(new URL(url).hostname) || ++requests > MAX_REQUESTS) {
      refused.push(key);
      throw new Error(`recorder refused ${key}`);
    }
    const known = exchanges.find((e) => requestKey(e.method, e.url, e.body) === key);
    if (known) return recordedResponse(known, served.get(known.file)!);

    const raw = await fetchRaw(input, init, key);
    // Line endings as git checks them out (LF), so the replay in CI reads the
    // bytes this run read.
    const trimmed = redact(recipe.trim({ method, url, body }, raw.text, raw.contentType)).replace(
      /\r\n?/g,
      "\n",
    );
    const exchange: RecordedExchange = {
      method: method.toUpperCase(),
      url: stripSecrets(url),
      ...(body !== undefined ? { body } : {}),
      status: raw.status,
      ...(raw.contentType ? { contentType: raw.contentType } : {}),
      ...(raw.finalUrl && raw.finalUrl !== stripSecrets(url) ? { finalUrl: raw.finalUrl } : {}),
      file: `${String(exchanges.length + 1).padStart(3, "0")}-${slug(url)}.${extension(raw.contentType, trimmed)}`,
    };
    exchanges.push(exchange);
    served.set(exchange.file, trimmed);
    bodies.set(exchange.file, recipe.saveAs?.({ method, url, body }, trimmed) ?? trimmed);
    return recordedResponse(exchange, trimmed);
  });

  const result = await entry!.fn();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  const rows = takeUpserted();

  expect(refused, "requests outside the recipe's hosts or past RECORD_MAX_REQUESTS").toEqual([]);

  // Every file is checked for a credential before any is written: the
  // directory is tracked, so a file left behind by a failed check would reach
  // the next `git add`.
  const recording: Recording = { source: SOURCE, recordedAt, note: recipe.note, exchanges };
  const files = new Map([...bodies, ["manifest.json", `${stableJson(recording)}\n`]]);
  const secrets = [process.env.EVENTBRITE_API_KEY].filter((s): s is string => !!s && s.length > 8);
  for (const [file, text] of files) {
    for (const s of secrets) expect(text.includes(s), `a credential in ${file}`).toBe(false);
  }

  const dir = join(RECORDINGS_DIR, SOURCE);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [file, text] of files) writeFileSync(join(dir, file), text);

  // The rows this run produced, to compare two trims of the same responses.
  writeFileSync(join(CACHE, `${SOURCE}.rows.json`), `${stableJson(rows)}\n`);
  console.log(
    `[recorder] ${SOURCE}: ${exchanges.length} responses, ${rows.length} rows, result ${JSON.stringify(result)}`,
  );
});
