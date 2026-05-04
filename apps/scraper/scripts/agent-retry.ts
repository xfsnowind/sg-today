/**
 * Retry agent — Phase 4 of /sg-today-event-audit.
 *
 * Reads tmp/audit-retry-candidates.json and tmp/audit-merged.json, then for
 * each candidate runs source-specific retry logic and writes
 * tmp/audit-result-retry.json (consumed by merge-retry.ts).
 *
 * Output format (per merge-retry.ts):
 *   { agent_id, completed_at, total_attempted, results: [
 *       { event_id, retry_outcome: { datetime_issue?, occurrence_issue?, price_issue? },
 *         actual_start?, actual_end?, actual_occurrences?,
 *         actual_price_min?, actual_price_max?, actual_is_free?,
 *         notes? }
 *   ] }
 *
 * Run with: pnpm tsx --env-file=../../.env.audit scripts/agent-retry.ts
 */

import { readFileSync, writeFileSync } from "node:fs";
import { PATHS } from "./audit-paths.js";
import { extractTicketBlock, parseTicketPrice } from "../src/lib/handlers/natgallery-ticket.js";
import { extractGbtbPrice } from "../src/lib/handlers/gbtb-price.js";
import { extractMandaiPrice } from "../src/lib/handlers/mandai-price.js";
import { SGTODAY_UA } from "../src/lib/fetch.js";

// ---------- types ----------

interface RetryCandidate {
  event_id: string;
  title: string;
  source: string;
  source_url: string | null;
  datetime_issue?: string;
  occurrence_issue?: string;
  price_issue?: string;
  retry_reasons: string[];
}

interface MergedRow {
  event_id: string;
  title: string;
  source: string;
  source_url: string | null;
  stored_start: string | null;
  stored_end: string | null;
  is_recurring: boolean;
  stored_occurrences: OccurrenceRow[];
  stored_price_min: number | null;
  stored_price_max: number | null;
  stored_currency: string | null;
  stored_is_free: boolean;
  datetime_issue: string;
  occurrence_issue: string;
  price_issue: string;
  datetime_detail?: string | null;
  price_detail?: string | null;
  occurrence_detail?: string | null;
}

interface OccurrenceRow {
  date: string;
  start_time: string | null;
  end_time: string | null;
}

interface RetryOutcome {
  datetime_issue?: string;
  occurrence_issue?: string;
  price_issue?: string;
}

interface RetryResult {
  event_id: string;
  retry_outcome: RetryOutcome;
  actual_start?: string | null;
  actual_end?: string | null;
  actual_occurrences?: OccurrenceRow[];
  actual_price_min?: number | null;
  actual_price_max?: number | null;
  actual_is_free?: boolean | null;
  notes?: string;
}

// ---------- constants ----------

const FETCH_TIMEOUT_DEFAULT_MS = 10_000;
const FETCH_TIMEOUT_LONG_MS = 30_000;
const PRICE_TOLERANCE = 1;
const TIME_TOLERANCE_MIN = 30;
const DATE_TOLERANCE_DAYS = 1;
const PER_HOST_BATCH_SIZE = 10;
const PER_HOST_BATCH_PAUSE_MS = 2_000;
const PER_REQUEST_PAUSE_MS = 1_000;

const PERMANENT_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "twitter.com",
  "x.com",
  "t.me",
  "tiktok.com",
];

const CLOUDFLARE_BLOCKED_DOMAINS = ["meetup.com"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- fetch helpers ----------

interface FetchResult {
  ok: boolean;
  status: number;
  body: string | null;
  reason?: string;
  permanent?: boolean;
  cloudflareBlocked?: boolean;
}

async function fetchOnce(
  url: string,
  opts: { timeoutMs?: number; accept?: string } = {},
): Promise<FetchResult> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? FETCH_TIMEOUT_DEFAULT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": SGTODAY_UA,
        Accept:
          opts.accept ??
          "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.5",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: ac.signal,
    });
    if (res.status === 403 || res.status === 503) {
      const cfHeader = res.headers.get("cf-mitigated") || res.headers.get("server");
      const text = await res.text().catch(() => "");
      const cfBody = /cloudflare|cf-ray|attention required|just a moment/i.test(text);
      const cloudflareBlocked = !!(cfHeader && /cloudflare/i.test(cfHeader)) || cfBody;
      return {
        ok: false,
        status: res.status,
        body: null,
        reason: `HTTP ${res.status}${cloudflareBlocked ? " (Cloudflare)" : ""}`,
        cloudflareBlocked,
      };
    }
    if (!res.ok) {
      return { ok: false, status: res.status, body: null, reason: `HTTP ${res.status}` };
    }
    const body = await res.text();
    if (!body || body.trim().length === 0) {
      return { ok: false, status: res.status, body: null, reason: "empty body" };
    }
    return { ok: true, status: res.status, body };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 0, body: null, reason };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithRetry(
  url: string,
  opts: { timeoutMs?: number; accept?: string; maxAttempts?: number } = {},
): Promise<FetchResult> {
  const maxAttempts = opts.maxAttempts ?? 2;
  let last: FetchResult | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const r = await fetchOnce(url, opts);
    if (r.ok) return r;
    last = r;
    // Cloudflare-blocked → no further attempts (same IP fails identically).
    if (r.cloudflareBlocked) {
      return { ...r, permanent: true };
    }
    if (attempt < maxAttempts) {
      await sleep(5_000);
    }
  }
  return last ?? { ok: false, status: 0, body: null, reason: "fetch failed" };
}

function permanentForUrl(url: string | null): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    return PERMANENT_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

function looksCloudflareBlocked(url: string | null): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    return CLOUDFLARE_BLOCKED_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

// ---------- SGT helpers ----------

function toSGTDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function toSGTHHMM(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Singapore",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

// ---------- HTML utilities ----------

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

interface JsonLdEvent {
  startDate?: string;
  endDate?: string;
  subEvents?: Array<{ startDate?: string; endDate?: string }>;
  offers?: Array<{
    price?: number | string;
    lowPrice?: number | string;
    highPrice?: number | string;
    priceCurrency?: string;
  }>;
}

function findJsonLdEvents(html: string): JsonLdEvent[] {
  const out: JsonLdEvent[] = [];
  const blocks = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi),
  );
  for (const [, raw] of blocks) {
    try {
      const json = JSON.parse(raw.trim());
      const list = Array.isArray(json) ? json : [json];
      for (const node of list) scanForEvents(node, out);
    } catch {
      // ignore
    }
  }
  return out;
}

function scanForEvents(node: unknown, out: JsonLdEvent[]): void {
  if (!node || typeof node !== "object") return;
  const obj = node as Record<string, unknown>;
  const type = obj["@type"];
  const types = Array.isArray(type) ? type : [type];
  if (
    types.some(
      (t) =>
        typeof t === "string" &&
        /Event|EventReservation|TheaterEvent|MusicEvent|SportsEvent|FestivalEvent|ExhibitionEvent/i.test(
          t,
        ),
    )
  ) {
    const startDate = typeof obj.startDate === "string" ? obj.startDate : undefined;
    const endDate = typeof obj.endDate === "string" ? obj.endDate : undefined;
    let subEvents: Array<{ startDate?: string; endDate?: string }> | undefined;
    const subRaw = obj.subEvent;
    if (Array.isArray(subRaw)) {
      subEvents = subRaw
        .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
        .map((s) => ({
          startDate: typeof s.startDate === "string" ? s.startDate : undefined,
          endDate: typeof s.endDate === "string" ? s.endDate : undefined,
        }))
        .filter((s) => !!s.startDate);
    }
    const offersRaw = obj.offers;
    let offers: JsonLdEvent["offers"];
    if (offersRaw) {
      const list = Array.isArray(offersRaw) ? offersRaw : [offersRaw];
      offers = list
        .filter((o): o is Record<string, unknown> => !!o && typeof o === "object")
        .map((o) => ({
          price: o.price as number | string | undefined,
          lowPrice: o.lowPrice as number | string | undefined,
          highPrice: o.highPrice as number | string | undefined,
          priceCurrency: typeof o.priceCurrency === "string" ? o.priceCurrency : undefined,
        }));
    }
    if (
      startDate ||
      endDate ||
      (subEvents && subEvents.length > 0) ||
      (offers && offers.length > 0)
    ) {
      out.push({ startDate, endDate, subEvents, offers });
    }
  }
  for (const key of ["@graph", "mainEntity", "subEvent", "itemListElement"]) {
    const child = obj[key];
    if (Array.isArray(child)) for (const c of child) scanForEvents(c, out);
    else if (child) scanForEvents(child, out);
  }
}

function isPlaceholderRange(start: string | undefined, end: string | undefined | null): boolean {
  if (!start || !end) return false;
  const s = new Date(start).getTime();
  const e = new Date(end).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e)) return false;
  const days = (e - s) / 86_400_000;
  if (days >= 365) return true;
  const yr = new Date(end).getUTCFullYear();
  if (yr >= 2099) return true;
  return false;
}

function offersToPrice(events: JsonLdEvent[]): {
  min: number;
  max: number;
  currency: string | null;
} | null {
  for (const ev of events) {
    if (!ev.offers || ev.offers.length === 0) continue;
    const nums: number[] = [];
    let cur: string | null = null;
    for (const o of ev.offers) {
      if (o.priceCurrency) cur = o.priceCurrency;
      for (const v of [o.price, o.lowPrice, o.highPrice]) {
        if (v == null) continue;
        const n = typeof v === "number" ? v : Number.parseFloat(String(v));
        if (Number.isFinite(n)) nums.push(n);
      }
    }
    if (nums.length > 0) {
      return { min: Math.min(...nums), max: Math.max(...nums), currency: cur ?? "SGD" };
    }
  }
  return null;
}

// ---------- price classifiers ----------

function classifyPriceObserved(
  row: MergedRow,
  observed: { min: number | null; max: number | null; isFree: boolean | null } | null,
  notes: string,
): RetryResult {
  const out: RetryResult = { event_id: row.event_id, retry_outcome: {}, notes };
  if (!observed) {
    out.retry_outcome.price_issue = "permanently_unverifiable";
    return out;
  }
  out.actual_price_min = observed.min;
  out.actual_price_max = observed.max;
  out.actual_is_free = observed.isFree;

  const dbHasPrice = row.stored_price_min != null || row.stored_price_max != null;
  const obsHasPrice = observed.min != null || observed.max != null;

  // Both agree free / no fee
  if (
    (observed.isFree === true || (observed.min === 0 && observed.max === 0)) &&
    row.stored_is_free === true &&
    !dbHasPrice
  ) {
    out.retry_outcome.price_issue = "price_correct";
    return out;
  }
  if (
    observed.isFree === true &&
    row.stored_is_free === false &&
    dbHasPrice &&
    (row.stored_price_min ?? 0) > 0
  ) {
    out.retry_outcome.price_issue = "is_free_mismatch";
    return out;
  }
  if (observed.isFree === false && row.stored_is_free === true) {
    out.retry_outcome.price_issue = "is_free_mismatch";
    return out;
  }

  if (!dbHasPrice && obsHasPrice && !(observed.min === 0 && observed.max === 0)) {
    out.retry_outcome.price_issue = "price_missing";
    return out;
  }

  if (dbHasPrice && obsHasPrice) {
    const dbMin = row.stored_price_min ?? row.stored_price_max ?? 0;
    const dbMax = row.stored_price_max ?? row.stored_price_min ?? 0;
    const oMin = observed.min ?? observed.max ?? 0;
    const oMax = observed.max ?? observed.min ?? 0;
    if (Math.abs(dbMin - oMin) <= PRICE_TOLERANCE && Math.abs(dbMax - oMax) <= PRICE_TOLERANCE) {
      out.retry_outcome.price_issue = "price_correct";
    } else {
      out.retry_outcome.price_issue = "price_wrong";
    }
    return out;
  }

  // Both null on numeric / no signal — keep unverifiable
  out.retry_outcome.price_issue = "permanently_unverifiable";
  return out;
}

function classifyDateTimeObserved(
  row: MergedRow,
  observed: { start: string | null; end: string | null; dateOnly?: boolean } | null,
  notes: string,
): RetryResult {
  const out: RetryResult = { event_id: row.event_id, retry_outcome: {}, notes };
  if (!observed || !observed.start) {
    out.retry_outcome.datetime_issue = "permanently_unverifiable";
    return out;
  }
  out.actual_start = observed.start;
  out.actual_end = observed.end;
  if (!row.stored_start) {
    out.retry_outcome.datetime_issue = "permanently_unverifiable";
    return out;
  }
  const dbDate = toSGTDate(row.stored_start);
  const obsDate = toSGTDate(observed.start);
  if (!dbDate || !obsDate) {
    out.retry_outcome.datetime_issue = "permanently_unverifiable";
    return out;
  }
  const dDiff = Math.abs(
    (Date.parse(`${dbDate}T00:00:00Z`) - Date.parse(`${obsDate}T00:00:00Z`)) / 86_400_000,
  );
  if (dDiff > DATE_TOLERANCE_DAYS) {
    out.retry_outcome.datetime_issue = "wrong_date";
    return out;
  }
  if (observed.dateOnly) {
    out.retry_outcome.datetime_issue = "correct";
    return out;
  }
  const diffMin = Math.abs(Date.parse(row.stored_start) - Date.parse(observed.start)) / 60_000;
  if (diffMin > TIME_TOLERANCE_MIN) {
    out.retry_outcome.datetime_issue = "wrong_time";
    return out;
  }
  out.retry_outcome.datetime_issue = "correct";
  return out;
}

// ---------- SISTIC retry (date + price + occurrence) ----------

interface SisticDetail {
  event_date?: string | null;
  event_date_notes?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  min_price?: string | number | null;
  max_price?: string | number | null;
  price?: string | null;
  ticket_pricing?: string | null;
}

function aliasFromUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean);
    return parts[parts.length - 1] ?? null;
  } catch {
    return null;
  }
}

async function retrySistic(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  const notes: string[] = ["sistic detail-api"];
  const alias = aliasFromUrl(row.source_url);
  if (!alias) {
    return makePermanent(row, cand, "no alias derivable from source_url");
  }
  const apiUrl = `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code=${encodeURIComponent(
    alias,
  )}`;
  const r = await fetchWithRetry(apiUrl, {
    timeoutMs: FETCH_TIMEOUT_LONG_MS,
    accept: "application/json, */*",
  });
  if (!r.ok || !r.body) {
    return makePermanent(row, cand, `sistic api ${r.reason ?? "fetch failed"}`);
  }
  let detail: SisticDetail;
  try {
    detail = JSON.parse(r.body) as SisticDetail;
  } catch {
    return makePermanent(row, cand, "sistic api returned non-JSON");
  }

  const out: RetryResult = { event_id: row.event_id, retry_outcome: {}, notes: notes.join("; ") };
  const reasons = new Set(cand.retry_reasons);

  // ---- Price verdict ----
  if (reasons.has("px:price_unverifiable")) {
    let minSrc: number | null = null;
    let maxSrc: number | null = null;
    if (detail.min_price != null && detail.min_price !== "") {
      const n =
        typeof detail.min_price === "number"
          ? detail.min_price
          : parseFloat(String(detail.min_price));
      if (!Number.isNaN(n)) minSrc = n;
    }
    if (detail.max_price != null && detail.max_price !== "") {
      const n =
        typeof detail.max_price === "number"
          ? detail.max_price
          : parseFloat(String(detail.max_price));
      if (!Number.isNaN(n)) maxSrc = n;
    }
    if (minSrc == null && maxSrc == null) {
      const txt = `${detail.price ?? ""} ${detail.ticket_pricing ?? ""}`;
      if (/free/i.test(txt)) {
        minSrc = 0;
        maxSrc = 0;
      } else {
        const matches = txt.match(/(\d+(?:\.\d+)?)/g);
        if (matches && matches.length > 0) {
          const nums = matches.map((s) => parseFloat(s)).filter((n) => Number.isFinite(n));
          if (nums.length > 0) {
            minSrc = Math.min(...nums);
            maxSrc = Math.max(...nums);
          }
        }
      }
    }
    if (minSrc != null && maxSrc == null) maxSrc = minSrc;
    if (maxSrc != null && minSrc == null) minSrc = maxSrc;

    if (minSrc != null || maxSrc != null) {
      const isFree = minSrc === 0 && maxSrc === 0;
      const verdict = classifyPriceObserved(
        row,
        { min: minSrc, max: maxSrc, isFree },
        `sistic api min=${minSrc} max=${maxSrc}`,
      );
      out.retry_outcome.price_issue = verdict.retry_outcome.price_issue;
      out.actual_price_min = verdict.actual_price_min;
      out.actual_price_max = verdict.actual_price_max;
      out.actual_is_free = verdict.actual_is_free;
    } else {
      out.retry_outcome.price_issue = "permanently_unverifiable";
    }
  }

  // ---- Date verdict ----
  if (reasons.has("dt:unverifiable") || reasons.has("dt:fetch_failed")) {
    const ed = (detail.event_date ?? "").toString();
    const isDaily = /\b(daily|ongoing|all\s*year)\b/i.test(ed);
    const parsed = parseSisticStartFromNotes(detail);
    if (parsed) {
      const verdict = classifyDateTimeObserved(
        row,
        { start: parsed, end: null },
        `sistic api event_date_notes parsed`,
      );
      out.retry_outcome.datetime_issue = verdict.retry_outcome.datetime_issue;
      out.actual_start = verdict.actual_start ?? parsed;
      out.actual_end = verdict.actual_end ?? null;
    } else if (isDaily) {
      // Long-running attractions — the source genuinely doesn't commit to a
      // single moment. Accept the stored date as long as it's within the
      // start_date / end_date window.
      const stored = toSGTDate(row.stored_start);
      const sd = detail.start_date ? parseSisticDay(detail.start_date) : null;
      const ned = detail.end_date ? parseSisticDay(detail.end_date) : null;
      if (stored && sd && ned && stored >= sd && stored <= ned) {
        out.retry_outcome.datetime_issue = "correct";
        out.actual_start = `${stored}T00:00:00+08:00`;
        out.notes = (out.notes ?? "") + `; daily/ongoing within ${sd}..${ned}`;
      } else {
        out.retry_outcome.datetime_issue = "permanently_unverifiable";
        out.notes =
          (out.notes ?? "") +
          `; event_date="${ed}" (daily/ongoing, stored ${stored} outside ${sd}..${ned})`;
      }
    } else {
      // No parseable single date+time AND not daily/ongoing — we can't
      // recover a wrong_time verdict from start_date midnight. Surface as
      // permanently_unverifiable rather than fabricating a time mismatch.
      out.retry_outcome.datetime_issue = "permanently_unverifiable";
      out.notes = (out.notes ?? "") + `; event_date="${ed}" (no parseable time)`;
    }
  }

  // ---- Occurrence verdict ----
  if (reasons.has("occ:occurrence_unverifiable") || reasons.has("occ:occurrence_empty")) {
    // Recurring sistic events whose detail API doesn't enumerate per-session
    // dates (LKC museum-style daily attractions). Keep unverifiable.
    out.retry_outcome.occurrence_issue = "permanently_unverifiable";
  }

  return out;
}

function parseSisticStartFromNotes(detail: SisticDetail): string | null {
  // ONLY return when event_date_notes has an explicit "DD Mon YYYY ... TIME"
  // pattern. We deliberately do NOT fall back to start_date at midnight —
  // doing so would mask a wrong_time verdict for long-running attractions
  // whose event_date is "Daily/Ongoing" (no per-session time on the source).
  const notes = (detail.event_date_notes ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!notes) return null;
  const m = notes.match(
    /(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{4})[,\s]+(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)?/i,
  );
  if (!m) return null;
  const day = parseInt(m[1], 10);
  const monIdx = monthIndex(m[2]);
  const year = parseInt(m[3], 10);
  let hour = parseInt(m[4], 10);
  const min = m[5] ? parseInt(m[5], 10) : 0;
  const ampm = m[6]?.toLowerCase();
  if (ampm === "pm" && hour < 12) hour += 12;
  if (ampm === "am" && hour === 12) hour = 0;
  if (monIdx == null) return null;
  const iso = `${year}-${pad(monIdx + 1)}-${pad(day)}T${pad(hour)}:${pad(min)}:00+08:00`;
  return Number.isNaN(new Date(iso).getTime()) ? null : iso;
}

function parseSisticDay(raw: string): string | null {
  const stripped = raw.replace(/^[A-Za-z]+,\s*/, "").trim();
  const m = stripped.match(
    /^(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{4})$/i,
  );
  if (!m) return null;
  const monIdx = monthIndex(m[2]);
  if (monIdx == null) return null;
  return `${m[3]}-${pad(monIdx + 1)}-${pad(parseInt(m[1], 10))}`;
}

function monthIndex(name: string): number | null {
  const map: Record<string, number> = {
    jan: 0,
    feb: 1,
    mar: 2,
    apr: 3,
    may: 4,
    jun: 5,
    jul: 6,
    aug: 7,
    sep: 8,
    oct: 9,
    nov: 10,
    dec: 11,
  };
  const k = name.slice(0, 3).toLowerCase();
  return k in map ? map[k] : null;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

// ---------- NatGallery retry (date + price) ----------

async function retryNatGallery(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  const reasons = new Set(cand.retry_reasons);
  if (!row.source_url) return makePermanent(row, cand, "no source_url");
  const r = await fetchWithRetry(row.source_url, { timeoutMs: FETCH_TIMEOUT_LONG_MS });
  if (!r.ok || !r.body) {
    return makePermanent(row, cand, `natgallery fetch ${r.reason ?? "failed"}`);
  }
  const html = r.body;

  const out: RetryResult = { event_id: row.event_id, retry_outcome: {}, notes: "natgallery retry" };

  // Date verdict — re-parse JSON-LD Event with subEvent[] focus.
  if (reasons.has("dt:unverifiable") || reasons.has("dt:fetch_failed")) {
    const events = findJsonLdEvents(html);
    const ev = events.find((e) => e.startDate) ?? events[0];
    if (ev?.startDate) {
      const placeholder = isPlaceholderRange(ev.startDate, ev.endDate ?? null);
      if (placeholder) {
        // Try subEvent[] sessions
        const subs = (ev.subEvents ?? []).filter((s) => !!s.startDate);
        if (subs.length > 0) {
          // Match stored against any subEvent
          const storedSGT = toSGTDate(row.stored_start);
          const match = subs.find((s) => toSGTDate(s.startDate) === storedSGT);
          if (match?.startDate) {
            out.retry_outcome.datetime_issue = "correct";
            out.actual_start = match.startDate;
            out.actual_end = match.endDate ?? null;
            out.notes = `natgallery placeholder + subEvent match`;
          } else {
            out.retry_outcome.datetime_issue = "wrong_date";
            out.actual_start = subs[0].startDate ?? null;
            out.actual_end = subs[0].endDate ?? null;
            out.notes = `natgallery placeholder, stored ${storedSGT} not in subEvents`;
          }
        } else {
          // Source is a placeholder range with no subEvent[] — genuinely
          // doesn't commit. Mark permanently_unverifiable per SKILL guidance.
          out.retry_outcome.datetime_issue = "permanently_unverifiable";
          out.notes = `natgallery placeholder ${ev.startDate}–${ev.endDate ?? "?"}, no subEvent[]`;
        }
      } else {
        // Concrete date — compare
        const verdict = classifyDateTimeObserved(
          row,
          { start: ev.startDate, end: ev.endDate ?? null },
          "natgallery JSON-LD concrete",
        );
        out.retry_outcome.datetime_issue = verdict.retry_outcome.datetime_issue;
        out.actual_start = verdict.actual_start ?? ev.startDate;
        out.actual_end = verdict.actual_end ?? ev.endDate ?? null;
      }
    } else {
      out.retry_outcome.datetime_issue = "permanently_unverifiable";
      out.notes = "natgallery: no Event JSON-LD";
    }
  }

  // Price — re-parse Ticket Information block (free vs numeric).
  if (reasons.has("px:price_unverifiable")) {
    const block = extractTicketBlock(html);
    let observed: { min: number | null; max: number | null; isFree: boolean | null } | null = null;
    let priceNotes = "natgallery: no ticket block";
    if (block) {
      const lower = block.toLowerCase();
      const blockHasFree =
        /\bfree\b|complimentary|no\s+charge|no\s+admission/.test(lower) && !/\$/.test(block);
      const parsed = parseTicketPrice(block);
      if (parsed) {
        observed = { min: parsed.min, max: parsed.max, isFree: parsed.min === 0 };
        priceNotes = `natgallery ticket block: ${block.slice(0, 90)}`;
      } else if (blockHasFree) {
        observed = { min: 0, max: 0, isFree: true };
        priceNotes = `natgallery ticket block (free): ${block.slice(0, 90)}`;
      } else {
        priceNotes = `natgallery ticket block (no price): ${block.slice(0, 90)}`;
      }
    } else {
      const text = stripHtml(html);
      if (/admission\s+is\s+free|free\s+admission|free\s+entry/i.test(text)) {
        observed = { min: 0, max: 0, isFree: true };
        priceNotes = "natgallery body free admission";
      }
    }
    const v = classifyPriceObserved(row, observed, priceNotes);
    out.retry_outcome.price_issue = v.retry_outcome.price_issue;
    out.actual_price_min = v.actual_price_min;
    out.actual_price_max = v.actual_price_max;
    out.actual_is_free = v.actual_is_free;
    out.notes = (out.notes ?? "") + "; " + priceNotes;
  }

  return out;
}

// ---------- NParks retry (price only) ----------

async function retryNparks(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  const reasons = new Set(cand.retry_reasons);
  if (!reasons.has("px:price_unverifiable")) {
    return { event_id: row.event_id, retry_outcome: {}, notes: "nparks: no retry reason matched" };
  }
  if (!row.source_url) return makePermanent(row, cand, "no source_url");

  const r = await fetchWithRetry(row.source_url, { timeoutMs: FETCH_TIMEOUT_LONG_MS });
  if (!r.ok || !r.body) {
    return makePermanent(row, cand, `nparks fetch ${r.reason ?? "failed"}`);
  }
  const html = r.body;

  // event-card-type-cost pill
  const pillMatch = /<div[^>]*event-card-type-cost[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  let observed: { min: number | null; max: number | null; isFree: boolean | null } | null = null;
  let priceNotes = "nparks: no cost pill";
  if (pillMatch) {
    const text = pillMatch[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (/\bfree\b/i.test(text) && !/\$/.test(text)) {
      observed = { min: 0, max: 0, isFree: true };
      priceNotes = `nparks pill (free): ${text.slice(0, 80)}`;
    } else {
      const dollars = Array.from(text.matchAll(/\$\s*(\d+(?:\.\d+)?)/g)).map((m) =>
        parseFloat(m[1]),
      );
      if (dollars.length > 0) {
        observed = {
          min: Math.min(...dollars),
          max: Math.max(...dollars),
          isFree: false,
        };
        priceNotes = `nparks pill: ${text.slice(0, 80)}`;
      } else {
        priceNotes = `nparks pill (no price): ${text.slice(0, 80)}`;
      }
    }
  } else {
    // body-text fallback
    const text = stripHtml(html);
    if (/free\s+admission|admission\s+is\s+free|free\s+entry/i.test(text)) {
      observed = { min: 0, max: 0, isFree: true };
      priceNotes = "nparks body: free admission";
    }
  }
  return classifyPriceObserved(row, observed, priceNotes);
}

// ---------- GBTB retry (date + price) ----------

async function retryGbtb(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  const reasons = new Set(cand.retry_reasons);
  if (!row.source_url) return makePermanent(row, cand, "no source_url");
  const r = await fetchWithRetry(row.source_url, { timeoutMs: FETCH_TIMEOUT_LONG_MS });
  if (!r.ok || !r.body) {
    return makePermanent(row, cand, `gbtb fetch ${r.reason ?? "failed"}`);
  }
  const html = r.body;
  const out: RetryResult = { event_id: row.event_id, retry_outcome: {}, notes: "gbtb retry" };

  // Date — JSON-LD Event
  if (reasons.has("dt:unverifiable") || reasons.has("dt:fetch_failed")) {
    const events = findJsonLdEvents(html);
    const ev = events.find((e) => e.startDate) ?? events[0];
    if (ev?.startDate) {
      const placeholder = isPlaceholderRange(ev.startDate, ev.endDate ?? null);
      if (placeholder) {
        const subs = (ev.subEvents ?? []).filter((s) => !!s.startDate);
        if (subs.length > 0) {
          const storedSGT = toSGTDate(row.stored_start);
          const match = subs.find((s) => toSGTDate(s.startDate) === storedSGT);
          if (match) {
            out.retry_outcome.datetime_issue = "correct";
            out.actual_start = match.startDate ?? null;
            out.actual_end = match.endDate ?? null;
          } else {
            out.retry_outcome.datetime_issue = "permanently_unverifiable";
          }
        } else {
          out.retry_outcome.datetime_issue = "permanently_unverifiable";
        }
      } else {
        const v = classifyDateTimeObserved(
          row,
          {
            start: ev.startDate,
            end: ev.endDate ?? null,
            dateOnly: /^\d{4}-\d{2}-\d{2}$/.test(ev.startDate),
          },
          "gbtb JSON-LD",
        );
        out.retry_outcome.datetime_issue = v.retry_outcome.datetime_issue;
        out.actual_start = v.actual_start ?? ev.startDate;
        out.actual_end = v.actual_end ?? ev.endDate ?? null;
      }
    } else {
      // No JSON-LD Event on the page. GBTB body text mixes publish dates and
      // promo copy (e.g. "Read more about Tulipmania 2026 (5 May edition)") so
      // body-text date guessing is unreliable here. Surface as permanent.
      out.retry_outcome.datetime_issue = "permanently_unverifiable";
      out.notes = (out.notes ?? "") + "; gbtb: no JSON-LD Event";
    }
  }

  // Price — extractGbtbPrice
  if (reasons.has("px:price_unverifiable")) {
    const g = extractGbtbPrice(html);
    let observed: { min: number | null; max: number | null; isFree: boolean | null } | null = null;
    let notes = "gbtb: no fee labels";
    if (g) {
      observed = { min: g.min, max: g.max, isFree: g.min === 0 && g.max === 0 };
      notes = `gbtb fee: min=${g.min} max=${g.max}`;
    } else {
      const text = stripHtml(html);
      if (/free\s+admission|admission\s+is\s+free|complimentary|no\s+charge/i.test(text)) {
        observed = { min: 0, max: 0, isFree: true };
        notes = "gbtb body: free admission";
      }
    }
    const v = classifyPriceObserved(row, observed, notes);
    out.retry_outcome.price_issue = v.retry_outcome.price_issue;
    out.actual_price_min = v.actual_price_min;
    out.actual_price_max = v.actual_price_max;
    out.actual_is_free = v.actual_is_free;
  }

  return out;
}

// ---------- Mandai retry (date only via body text) ----------

async function retryMandai(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  const reasons = new Set(cand.retry_reasons);
  if (!reasons.has("dt:unverifiable") && !reasons.has("dt:fetch_failed")) {
    return { event_id: row.event_id, retry_outcome: {}, notes: "mandai: no retry reason matched" };
  }
  if (!row.source_url) return makePermanent(row, cand, "no source_url");
  const r = await fetchWithRetry(row.source_url, { timeoutMs: FETCH_TIMEOUT_LONG_MS });
  if (!r.ok || !r.body) {
    return makePermanent(row, cand, `mandai fetch ${r.reason ?? "failed"}`);
  }
  const html = r.body;
  const events = findJsonLdEvents(html);
  const ev = events.find((e) => e.startDate) ?? events[0];
  if (ev?.startDate) {
    const placeholder = isPlaceholderRange(ev.startDate, ev.endDate ?? null);
    if (placeholder) {
      // Long-running attractions on Mandai are often genuine ranges — accept
      // stored date when within range.
      const dbSGT = toSGTDate(row.stored_start);
      const startSGT = toSGTDate(ev.startDate);
      const endSGT = toSGTDate(ev.endDate ?? null);
      if (dbSGT && startSGT && endSGT && dbSGT >= startSGT && dbSGT <= endSGT) {
        return {
          event_id: row.event_id,
          retry_outcome: { datetime_issue: "correct" },
          actual_start: ev.startDate,
          actual_end: ev.endDate ?? null,
          notes: `mandai placeholder, stored ${dbSGT} within [${startSGT}..${endSGT}]`,
        };
      }
      return {
        event_id: row.event_id,
        retry_outcome: { datetime_issue: "permanently_unverifiable" },
        notes: `mandai placeholder ${ev.startDate}–${ev.endDate ?? "?"}, stored ${dbSGT} outside range`,
      };
    }
    const v = classifyDateTimeObserved(
      row,
      {
        start: ev.startDate,
        end: ev.endDate ?? null,
        dateOnly: /^\d{4}-\d{2}-\d{2}$/.test(ev.startDate),
      },
      "mandai JSON-LD",
    );
    return v;
  }
  return makePermanent(row, cand, "mandai: no JSON-LD Event");
}

// ---------- VisitSG retry (date + price) ----------

async function retryVisitSg(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  const reasons = new Set(cand.retry_reasons);
  if (!row.source_url) return makePermanent(row, cand, "no source_url");

  const r = await fetchWithRetry(row.source_url, { timeoutMs: FETCH_TIMEOUT_LONG_MS });
  if (!r.ok || !r.body) {
    return makePermanent(row, cand, `visitsg fetch ${r.reason ?? "failed"}`);
  }
  const html = r.body;
  const out: RetryResult = { event_id: row.event_id, retry_outcome: {}, notes: "visitsg retry" };

  // Date — JSON-LD with placeholder + subEvent fallback
  if (reasons.has("dt:unverifiable") || reasons.has("dt:fetch_failed")) {
    const events = findJsonLdEvents(html);
    const ev = events.find((e) => e.startDate) ?? events[0];
    if (ev?.startDate) {
      const placeholder = isPlaceholderRange(ev.startDate, ev.endDate ?? null);
      const subs = (ev.subEvents ?? []).filter((s) => !!s.startDate);
      if (placeholder && subs.length > 0) {
        const storedSGT = toSGTDate(row.stored_start);
        const match = subs.find((s) => toSGTDate(s.startDate) === storedSGT);
        if (match) {
          out.retry_outcome.datetime_issue = "correct";
          out.actual_start = match.startDate ?? null;
          out.actual_end = match.endDate ?? null;
        } else {
          out.retry_outcome.datetime_issue = "permanently_unverifiable";
        }
      } else if (placeholder) {
        // visitsg date-only: accept stored within range
        const dbSGT = toSGTDate(row.stored_start);
        const startSGT = toSGTDate(ev.startDate);
        const endSGT = toSGTDate(ev.endDate ?? null);
        if (dbSGT && startSGT && endSGT && dbSGT >= startSGT && dbSGT <= endSGT) {
          out.retry_outcome.datetime_issue = "correct";
          out.actual_start = ev.startDate;
          out.actual_end = ev.endDate ?? null;
          out.notes = `visitsg placeholder, stored ${dbSGT} within range`;
        } else {
          out.retry_outcome.datetime_issue = "permanently_unverifiable";
        }
      } else {
        // visitsg date-only — accept time mismatch
        const v = classifyDateTimeObserved(
          row,
          { start: ev.startDate, end: ev.endDate ?? null, dateOnly: true },
          "visitsg JSON-LD",
        );
        out.retry_outcome.datetime_issue = v.retry_outcome.datetime_issue;
        out.actual_start = v.actual_start ?? ev.startDate;
        out.actual_end = v.actual_end ?? ev.endDate ?? null;
      }
    } else {
      // SKILL guardrail #3: don't trust body-text dates on STB / venue article
      // pages — they often quote announcement / publish dates.
      out.retry_outcome.datetime_issue = "permanently_unverifiable";
      out.notes = `visitsg: no Event JSON-LD on venue page (body-text dates not trusted)`;
    }
  }

  // Price — JSON-LD offers, NatGallery ticket block (when ctaUrl points at natgallery), or generic
  if (reasons.has("px:price_unverifiable")) {
    const events = findJsonLdEvents(html);
    const offers = offersToPrice(events);
    let observed: { min: number | null; max: number | null; isFree: boolean | null } | null = null;
    let notes = "";
    if (offers) {
      observed = {
        min: offers.min,
        max: offers.max,
        isFree: offers.min === 0 && offers.max === 0,
      };
      notes = `visitsg JSON-LD offers ${offers.min}-${offers.max}`;
    } else {
      const block = extractTicketBlock(html);
      if (block) {
        const parsed = parseTicketPrice(block);
        if (parsed) {
          observed = { min: parsed.min, max: parsed.max, isFree: parsed.min === 0 };
          notes = `visitsg ticket block: ${block.slice(0, 90)}`;
        } else if (/\bfree\b/i.test(block.toLowerCase()) && !/\$/.test(block)) {
          observed = { min: 0, max: 0, isFree: true };
          notes = `visitsg ticket block (free)`;
        }
      }
      if (!observed) {
        const text = stripHtml(html);
        if (/free\s+admission|admission\s+is\s+free|free\s+entry/i.test(text)) {
          observed = { min: 0, max: 0, isFree: true };
          notes = "visitsg body: free admission";
        }
      }
    }
    const v = classifyPriceObserved(row, observed, notes || "visitsg: no price signal");
    out.retry_outcome.price_issue = v.retry_outcome.price_issue;
    out.actual_price_min = v.actual_price_min;
    out.actual_price_max = v.actual_price_max;
    out.actual_is_free = v.actual_is_free;
  }

  return out;
}

// ---------- Eventbrite retry (price + occurrences) ----------

async function retryEventbrite(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  const reasons = new Set(cand.retry_reasons);
  const out: RetryResult = { event_id: row.event_id, retry_outcome: {}, notes: "eventbrite retry" };

  // Pull source_id from URL (https://www.eventbrite.sg/e/<id>?…) or fall back to numeric tail.
  const eventId = eventbriteSourceId(row.source_url);

  // Price retry — per-event API
  if (reasons.has("px:price_unverifiable") && eventId) {
    const apiKey = process.env.EVENTBRITE_API_KEY;
    if (apiKey) {
      const apiUrl = `https://www.eventbriteapi.com/v3/events/${encodeURIComponent(
        eventId,
      )}/?expand=ticket_availability`;
      const r = await fetchOnce(apiUrl, {
        timeoutMs: FETCH_TIMEOUT_LONG_MS,
        accept: "application/json",
      });
      if (r.ok && r.body) {
        try {
          const data = JSON.parse(r.body) as {
            is_free?: boolean;
            ticket_availability?: {
              minimum_ticket_price?: { major_value?: string; currency?: string };
              maximum_ticket_price?: { major_value?: string; currency?: string };
              is_free?: boolean;
            };
          };
          const ta = data.ticket_availability ?? {};
          const minS = ta.minimum_ticket_price?.major_value;
          const maxS = ta.maximum_ticket_price?.major_value;
          const cur =
            ta.minimum_ticket_price?.currency ?? ta.maximum_ticket_price?.currency ?? "SGD";
          const isFree = data.is_free ?? ta.is_free ?? null;
          const minN = minS != null ? parseFloat(minS) : null;
          const maxN = maxS != null ? parseFloat(maxS) : null;
          if (minN != null || maxN != null || isFree != null) {
            // USD / non-SGD events: surface as price_wrong, not correct (DB stores SGD).
            if (cur && cur !== "SGD") {
              out.retry_outcome.price_issue = "permanently_unverifiable";
              out.notes = `eventbrite api currency=${cur} min=${minN} max=${maxN} (DB stores SGD)`;
              return out;
            }
            const observed = {
              min: minN,
              max: maxN,
              isFree:
                isFree === true || (minN === 0 && maxN === 0)
                  ? true
                  : isFree === false
                    ? false
                    : null,
            };
            const v = classifyPriceObserved(
              row,
              observed,
              `eventbrite api min=${minN ?? "-"} max=${maxN ?? "-"} cur=${cur} free=${isFree ?? "?"}`,
            );
            out.retry_outcome.price_issue = v.retry_outcome.price_issue;
            out.actual_price_min = v.actual_price_min;
            out.actual_price_max = v.actual_price_max;
            out.actual_is_free = v.actual_is_free;
          } else {
            out.retry_outcome.price_issue = "permanently_unverifiable";
            out.notes = "eventbrite api returned no price fields";
          }
        } catch {
          out.retry_outcome.price_issue = "permanently_unverifiable";
          out.notes = "eventbrite api non-JSON";
        }
      } else if (r.cloudflareBlocked) {
        out.retry_outcome.price_issue = "permanently_unverifiable";
        out.notes = "eventbrite api Cloudflare-blocked";
      } else {
        out.retry_outcome.price_issue = "permanently_unverifiable";
        out.notes = `eventbrite api ${r.reason ?? "failed"}`;
      }
    } else {
      out.retry_outcome.price_issue = "permanently_unverifiable";
      out.notes = "EVENTBRITE_API_KEY not set";
    }
  } else if (reasons.has("px:price_unverifiable")) {
    out.retry_outcome.price_issue = "permanently_unverifiable";
    out.notes = "no eventbrite event id";
  }

  // Date fetch_failed retry
  if (reasons.has("dt:fetch_failed") && row.source_url) {
    const r = await fetchWithRetry(row.source_url, { timeoutMs: FETCH_TIMEOUT_LONG_MS });
    if (r.ok && r.body) {
      const events = findJsonLdEvents(r.body);
      const ev = events.find((e) => e.startDate) ?? events[0];
      if (ev?.startDate) {
        const v = classifyDateTimeObserved(
          row,
          { start: ev.startDate, end: ev.endDate ?? null },
          "eventbrite html refetch JSON-LD",
        );
        out.retry_outcome.datetime_issue = v.retry_outcome.datetime_issue;
        out.actual_start = v.actual_start ?? ev.startDate;
        out.actual_end = v.actual_end ?? ev.endDate ?? null;
      } else {
        out.retry_outcome.datetime_issue = "permanently_unverifiable";
      }
    } else {
      out.retry_outcome.datetime_issue = "permanently_unverifiable";
    }
  }

  // Occurrences — destination API for series events
  if (reasons.has("occ:occurrence_unverifiable") && eventId) {
    const seriesUrl = `https://www.eventbrite.sg/api/v3/destination/events/?event_ids=${encodeURIComponent(
      eventId,
    )}&expand=event_series`;
    const r = await fetchOnce(seriesUrl, {
      timeoutMs: FETCH_TIMEOUT_LONG_MS,
      accept: "application/json",
    });
    if (r.ok && r.body) {
      try {
        const data = JSON.parse(r.body) as {
          events?: Array<{ start?: { utc?: string }; end?: { utc?: string } }>;
        };
        const sessions = (data.events ?? [])
          .map((e) => ({ start: e.start?.utc, end: e.end?.utc }))
          .filter((s) => !!s.start);
        if (sessions.length > 1) {
          const occs: OccurrenceRow[] = sessions
            .map((s) => {
              const date = toSGTDate(s.start ?? null);
              const start_time = toSGTHHMM(s.start ?? null);
              const end_time = toSGTHHMM(s.end ?? null);
              if (!date) return null;
              return {
                date,
                start_time: start_time ? `${start_time}:00` : null,
                end_time: end_time ? `${end_time}:00` : null,
              };
            })
            .filter((s): s is OccurrenceRow => !!s);
          out.actual_occurrences = occs;
          // Compare to stored
          const storedDates = new Set(row.stored_occurrences.map((o) => o.date));
          const actualDates = new Set(occs.map((o) => o.date));
          if (
            storedDates.size === actualDates.size &&
            [...actualDates].every((d) => storedDates.has(d))
          ) {
            out.retry_outcome.occurrence_issue = "occurrence_correct";
          } else if (storedDates.size < actualDates.size) {
            out.retry_outcome.occurrence_issue = "occurrence_missing";
          } else {
            out.retry_outcome.occurrence_issue = "occurrence_extra";
          }
        } else {
          out.retry_outcome.occurrence_issue = "permanently_unverifiable";
        }
      } catch {
        out.retry_outcome.occurrence_issue = "permanently_unverifiable";
      }
    } else {
      out.retry_outcome.occurrence_issue = "permanently_unverifiable";
    }
  }

  return out;
}

function eventbriteSourceId(url: string | null): string | null {
  if (!url) return null;
  const m =
    url.match(/eventbrite\.[a-z.]+\/e\/[^/?]*-(\d+)\b/i) ??
    url.match(/eventbrite\.[a-z.]+\/e\/(\d+)\b/i);
  return m?.[1] ?? null;
}

// ---------- Meetup retry (price only — typically Cloudflare-blocked) ----------

async function retryMeetup(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  // SKILL guidance: meetup.com is Cloudflare-blocked from the audit machine,
  // and the scraper uses GraphQL (different code path). Mark price as
  // permanently_unverifiable. Do NOT spend retries on the same URL.
  void cand;
  return {
    event_id: row.event_id,
    retry_outcome: { price_issue: "permanently_unverifiable" },
    notes: "meetup: Cloudflare-blocked (scraper uses GraphQL, not HTML)",
  };
}

// ---------- SportsHub (Kallang) retry — price only ----------

async function retrySportsHub(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  const reasons = new Set(cand.retry_reasons);
  if (!reasons.has("px:price_unverifiable")) {
    return {
      event_id: row.event_id,
      retry_outcome: {},
      notes: "sportshub: no retry reason matched",
    };
  }
  if (!row.source_url) return makePermanent(row, cand, "no source_url");
  const r = await fetchWithRetry(row.source_url, { timeoutMs: FETCH_TIMEOUT_LONG_MS });
  if (!r.ok || !r.body) {
    return makePermanent(row, cand, `sportshub fetch ${r.reason ?? "failed"}`);
  }
  const html = r.body;
  // Try JSON-LD offers first
  const events = findJsonLdEvents(html);
  const offers = offersToPrice(events);
  let observed: { min: number | null; max: number | null; isFree: boolean | null } | null = null;
  let notes = "";
  if (offers) {
    observed = {
      min: offers.min,
      max: offers.max,
      isFree: offers.min === 0 && offers.max === 0,
    };
    notes = `sportshub JSON-LD offers ${offers.min}-${offers.max}`;
  } else {
    // Look for "Price S$NN - S$MM" / "priced from $X to $Y" anchored on Price
    const text = stripHtml(html);
    const labelMatch = text.match(
      /\bPrice\s*[:\-]?\s*(?:S\$|SGD\s*\$?|\$)\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:[-–—]\s*(?:S\$|SGD\s*\$?|\$)?\s*(\d+(?:,\d{3})*(?:\.\d+)?))?/i,
    );
    if (labelMatch) {
      const min = parseFloat(labelMatch[1].replace(/,/g, ""));
      const max = labelMatch[2] ? parseFloat(labelMatch[2].replace(/,/g, "")) : min;
      observed = { min, max, isFree: min === 0 && max === 0 };
      notes = `sportshub Price label: ${min}-${max}`;
    } else {
      const fromMatch = text.match(
        /\bpriced\s+from\s+(?:S\$|\$)\s*(\d+(?:\.\d+)?)\s*(?:to\s+(?:S\$|\$)?\s*(\d+(?:\.\d+)?))?/i,
      );
      if (fromMatch) {
        const min = parseFloat(fromMatch[1]);
        const max = fromMatch[2] ? parseFloat(fromMatch[2]) : min;
        observed = { min, max, isFree: false };
        notes = `sportshub priced-from: ${min}-${max}`;
      }
    }
  }
  return classifyPriceObserved(row, observed, notes || "sportshub: no price signal");
}

// ---------- NLB retry (date + price; usually fetch_failed once) ----------

async function retryNlb(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  const reasons = new Set(cand.retry_reasons);
  if (!row.source_url) return makePermanent(row, cand, "no source_url");
  const r = await fetchWithRetry(row.source_url, { timeoutMs: FETCH_TIMEOUT_LONG_MS });
  if (!r.ok || !r.body) {
    return makePermanent(row, cand, `nlb fetch ${r.reason ?? "failed"}`);
  }
  const html = r.body;
  const out: RetryResult = { event_id: row.event_id, retry_outcome: {}, notes: "nlb retry" };

  if (reasons.has("dt:fetch_failed") || reasons.has("dt:unverifiable")) {
    const events = findJsonLdEvents(html);
    const ev = events.find((e) => e.startDate) ?? events[0];
    if (ev?.startDate) {
      const v = classifyDateTimeObserved(
        row,
        { start: ev.startDate, end: ev.endDate ?? null },
        "nlb JSON-LD",
      );
      out.retry_outcome.datetime_issue = v.retry_outcome.datetime_issue;
      out.actual_start = v.actual_start ?? ev.startDate;
      out.actual_end = v.actual_end ?? ev.endDate ?? null;
    } else {
      out.retry_outcome.datetime_issue = "permanently_unverifiable";
    }
  }

  if (reasons.has("px:price_unverifiable")) {
    // NLB events are normally free; check page text
    const text = stripHtml(html);
    let observed: { min: number | null; max: number | null; isFree: boolean | null } | null = null;
    let notes = "";
    if (/free\s+admission|admission\s+is\s+free|free\s+event|complimentary/i.test(text)) {
      observed = { min: 0, max: 0, isFree: true };
      notes = "nlb body: free";
    } else {
      const offers = offersToPrice(findJsonLdEvents(html));
      if (offers) {
        observed = {
          min: offers.min,
          max: offers.max,
          isFree: offers.min === 0 && offers.max === 0,
        };
        notes = `nlb offers ${offers.min}-${offers.max}`;
      }
    }
    const v = classifyPriceObserved(row, observed, notes || "nlb: no price signal");
    out.retry_outcome.price_issue = v.retry_outcome.price_issue;
    out.actual_price_min = v.actual_price_min;
    out.actual_price_max = v.actual_price_max;
    out.actual_is_free = v.actual_is_free;
  }

  return out;
}

// ---------- OnePA retry (occurrences only — keep occurrence_empty as critical) ----------

async function retryOnePa(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  const reasons = new Set(cand.retry_reasons);
  const out: RetryResult = { event_id: row.event_id, retry_outcome: {}, notes: "onepa retry" };

  // Strategy 6: for is_recurring=true + occurrence_empty, the parent flag is
  // correct (the source is genuinely a recurring program) but no per-session
  // dates were extracted. Don't upgrade to permanently_unverifiable — keep
  // occurrence_empty so it remains visible as a critical pipeline gap.
  if (reasons.has("occ:occurrence_empty")) {
    if (row.is_recurring) {
      // Leave occurrence_issue unchanged (still occurrence_empty after merge).
      out.notes = "onepa: occurrence_empty kept — is_recurring=true (parser gap)";
      return out;
    }
    // Not actually recurring — leave occurrence_empty (out of scope per skill).
    out.notes = "onepa: occurrence_empty (parent not recurring, out of scope)";
    return out;
  }

  if (reasons.has("occ:occurrence_unverifiable")) {
    // Can't enumerate sessions from OnePA detail page reliably — surface as
    // permanent. Don't fabricate actual_occurrences.
    out.retry_outcome.occurrence_issue = "permanently_unverifiable";
    out.notes = "onepa: occurrence sessions not enumerable from detail page";
    return out;
  }

  return out;
}

// ---------- helpers ----------

function makePermanent(row: MergedRow, cand: RetryCandidate, note: string): RetryResult {
  const out: RetryResult = { event_id: row.event_id, retry_outcome: {}, notes: note };
  for (const reason of cand.retry_reasons) {
    if (reason.startsWith("dt:")) out.retry_outcome.datetime_issue = "permanently_unverifiable";
    if (reason.startsWith("occ:")) {
      // occ:occurrence_empty + is_recurring=true must stay visible as a
      // critical pipeline gap — never silently upgrade to permanent.
      if (reason === "occ:occurrence_empty" && row.is_recurring) {
        // leave occurrence_issue unchanged
        continue;
      }
      out.retry_outcome.occurrence_issue = "permanently_unverifiable";
    }
    if (reason.startsWith("px:")) out.retry_outcome.price_issue = "permanently_unverifiable";
  }
  return out;
}

// ---------- per-source dispatcher ----------

async function processCandidate(row: MergedRow, cand: RetryCandidate): Promise<RetryResult> {
  // Universal short-circuits first
  if (permanentForUrl(row.source_url)) {
    return makePermanent(row, cand, "social/instagram url — no retry");
  }
  if (looksCloudflareBlocked(row.source_url)) {
    // meetup is special — use the meetup retry which marks permanently_unverifiable
    if (cand.source === "meetup") return retryMeetup(row, cand);
    return makePermanent(row, cand, "Cloudflare-blocked domain");
  }

  switch (cand.source) {
    case "sistic":
      return retrySistic(row, cand);
    case "natgallery":
      return retryNatGallery(row, cand);
    case "nparks":
      return retryNparks(row, cand);
    case "gbtb":
      return retryGbtb(row, cand);
    case "mandai":
      return retryMandai(row, cand);
    case "visitsg":
      return retryVisitSg(row, cand);
    case "eventbrite":
      return retryEventbrite(row, cand);
    case "meetup":
      return retryMeetup(row, cand);
    case "sportshub":
      return retrySportsHub(row, cand);
    case "nlb":
      return retryNlb(row, cand);
    case "onepa":
      return retryOnePa(row, cand);
    default:
      return makePermanent(row, cand, `no retry strategy for source=${cand.source}`);
  }
}

// ---------- main ----------

function hostOf(url: string | null): string {
  if (!url) return "_no_url_";
  try {
    return new URL(url).hostname;
  } catch {
    return "_invalid_";
  }
}

async function main(): Promise<void> {
  const candidates = JSON.parse(readFileSync(PATHS.retryCandidates, "utf8")) as RetryCandidate[];
  const merged = JSON.parse(readFileSync(PATHS.merged, "utf8")) as { results: MergedRow[] };
  const byId = new Map<string, MergedRow>();
  for (const row of merged.results) byId.set(row.event_id, row);

  console.log(
    `[retry] loaded ${candidates.length} candidates, ${merged.results.length} merged rows`,
  );

  // Group by source — for SISTIC use the cms.sistic.com.sg API host, others use
  // the source_url host. Process per host with batch + per-request pacing.
  const byHost = new Map<string, RetryCandidate[]>();
  for (const c of candidates) {
    let host: string;
    if (c.source === "sistic") {
      host = "cms.sistic.com.sg";
    } else if (c.source === "eventbrite") {
      host = "www.eventbriteapi.com";
    } else {
      host = hostOf(c.source_url);
    }
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host)!.push(c);
  }

  console.log("[retry] hosts:");
  for (const [h, list] of byHost) console.log(`  ${h}: ${list.length}`);

  const results: RetryResult[] = [];

  // Process each host serially per-batch, but hosts in parallel.
  await Promise.all(
    Array.from(byHost.entries()).map(async ([host, list]) => {
      console.log(`[retry] starting host ${host} (${list.length})`);
      for (let i = 0; i < list.length; i += PER_HOST_BATCH_SIZE) {
        const batch = list.slice(i, i + PER_HOST_BATCH_SIZE);
        for (const cand of batch) {
          const row = byId.get(cand.event_id);
          if (!row) {
            results.push(
              makePermanent({ event_id: cand.event_id } as MergedRow, cand, "missing in merged"),
            );
            continue;
          }
          try {
            const r = await processCandidate(row, cand);
            results.push(r);
          } catch (err) {
            const reason = err instanceof Error ? err.message : String(err);
            results.push(makePermanent(row, cand, `retry threw: ${reason}`));
          }
          await sleep(PER_REQUEST_PAUSE_MS);
        }
        if (i + PER_HOST_BATCH_SIZE < list.length) {
          console.log(`[retry] ${host} ${i + batch.length}/${list.length}, pausing`);
          await sleep(PER_HOST_BATCH_PAUSE_MS);
        }
      }
      console.log(`[retry] finished host ${host}`);
    }),
  );

  // Tallies
  let resolved = 0;
  let permanent = 0;
  for (const r of results) {
    const out = r.retry_outcome;
    const wasResolvedDt = out.datetime_issue === "correct";
    const wasResolvedOcc =
      out.occurrence_issue &&
      out.occurrence_issue.startsWith("occurrence_") &&
      out.occurrence_issue !== "permanently_unverifiable";
    const wasResolvedPx = out.price_issue === "price_correct";
    if (wasResolvedDt || wasResolvedOcc || wasResolvedPx) resolved++;
    if (
      out.datetime_issue === "permanently_unverifiable" ||
      out.occurrence_issue === "permanently_unverifiable" ||
      out.price_issue === "permanently_unverifiable"
    ) {
      permanent++;
    }
  }

  const output = {
    agent_id: "retry",
    completed_at: new Date().toISOString(),
    total_attempted: candidates.length,
    results,
  };
  writeFileSync(PATHS.retryResult, JSON.stringify(output, null, 2));
  console.log(
    `✓ wrote ${PATHS.retryResult} (${candidates.length} attempted, ${resolved} resolved, ${permanent} permanently_unverifiable)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
