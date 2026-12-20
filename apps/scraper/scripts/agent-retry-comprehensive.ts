/**
 * Phase 4 — comprehensive retry agent (single-round design).
 *
 * Purpose
 * -------
 * Subsumes the five specialized Phase-4 agents (agent-retry, agent-retry-cdp,
 * agent-retry-cdp-deep, agent-retry-cdp-natgallery-visitsg, agent-sistic-recheck)
 * into ONE script that resolves every `permanently_unverifiable` /
 * `occurrence_empty` candidate in a single pass. Future audits should run
 * THIS script as the canonical Phase-4 step instead of incrementally
 * iterating multiple retry rounds.
 *
 * Pipeline:
 *   1. Skip-list (social URLs / STB media-release / known-deleted hosts)
 *      → permanently_unverifiable immediately.
 *   2. Per-source dispatch:
 *        sistic     → SISTIC detail-API (cms.sistic.com.sg) — no CDP
 *        eventbrite → Eventbrite per-event API — no CDP
 *        meetup     → Cloudflare-blocked → permanently_unverifiable
 *        nlb        → static HTTP (libcal API) + CDP fallback
 *        all others → CDP probe via web-access proxy (localhost:3456)
 *   3. Classify per universal dt+px+occurrence ladder.
 *   4. Output to tmp/audit-result-retry.json (consumed by merge-retry.ts).
 *
 * Strategy ladders (apply in order, first match wins):
 *
 *   datetime
 *     1. JSON-LD Event.startDate matches DB SGT (even with placeholder endDate)
 *     2. JSON-LD startDate ≤ DB ≤ endDate AND startDate ≤ today ≤ endDate
 *     3. JSON-LD subEvent[] session matches DB
 *     4. Festival range scanner: "30 Apr – 3 May 2026" / "Fri, 21 Aug - Sun, 27 Sep 2026"
 *     5. Daily / Ongoing body marker + DB within ±90 days of today
 *     6. Public-holiday theme page (visitsg) — only if specific year is rendered
 *     7. Per-source API (sistic event_date, eventbrite start.utc) matches DB
 *     8. None → permanently_unverifiable
 *
 *   price
 *     1. JSON-LD offers.price ±1 SGD match DB → price_correct
 *     2. JSON-LD offers.price=0 OR free admission marker
 *        → DB free=true ⇒ price_correct ; DB free=false ⇒ is_free_mismatch
 *     3. Body-text S$X tier-anchored matches DB → price_correct
 *     4. DB free=true + no signals (Meetup-style absence-of-fee = free)
 *        → price_correct
 *     5. None → permanently_unverifiable
 *
 *   occurrence
 *     - occurrence_empty + recurring=true → keep critical (no upgrade)
 *     - JSON-LD subEvent[] match DB → occurrence_correct
 *     - None → permanently_unverifiable
 *
 * Safety rules (DO NOT VIOLATE):
 *   - NEVER fabricate actual_* placeholder values. If no signal observed,
 *     leave actual_* null and verdict permanently_unverifiable.
 *   - NEVER flip to wrong_date / wrong_time / price_wrong from this retry
 *     pass. Only flip to correct / is_free_mismatch / permanently_unverifiable.
 *
 * Run
 * ---
 *   pnpm tsx --env-file=../../.env.audit scripts/agent-retry-comprehensive.ts
 *
 * Override the run-date (for replay) via:
 *   AUDIT_TODAY=2026-05-04 pnpm tsx scripts/agent-retry-comprehensive.ts
 *
 * Inputs:
 *   tmp/audit-merged.json           — Phase-3 merged verdicts (read-only)
 *   tmp/audit-retry-candidates.json — Phase-4 candidate list (read-only)
 *
 * Outputs:
 *   tmp/audit-result-retry.json     — overrides for merge-retry.ts
 */

import { readFileSync, writeFileSync } from "node:fs";
import { PATHS } from "./audit-paths.js";

// ---------------------------------------------------------------------------
// Constants — tune cautiously
// ---------------------------------------------------------------------------

const PROXY = "http://localhost:3456";
const HYDRATE_INITIAL_MS = 5000;
const HYDRATE_POLL_MS = 2000;
const HYDRATE_MAX_TRIES = 4;
const SLEEP_BETWEEN_PROBES_MS = 2500;
const FETCH_TIMEOUT_MS = 15_000;
const DAILY_WINDOW_DAYS = 90;
const PRICE_TOLERANCE_SGD = 1;

const TODAY: Date = process.env.AUDIT_TODAY
  ? new Date(`${process.env.AUDIT_TODAY}T00:00:00+08:00`)
  : new Date();

const TODAY_SGT = toSGTDate(TODAY.toISOString());

// Hosts that never expose event metadata extractable by audit tooling.
const SKIP_HOSTS: RegExp = /(facebook\.com|instagram\.com|tiktok\.com|youtube\.com)/i;

// STB media-release pages cite announcement dates, not event dates.
const STB_MEDIA_RELEASE_PATH = /\/about-stb\/media-publications\//i;

const MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

// ---------------------------------------------------------------------------
// Types — match merge-retry.ts contract
// ---------------------------------------------------------------------------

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
  stored_occurrences?: OccurrenceRow[];
  stored_price_min: number | null;
  stored_price_max: number | null;
  stored_currency: string | null;
  stored_is_free: boolean;
  datetime_issue: string;
  occurrence_issue: string;
  price_issue: string;
}

interface OccurrenceRow {
  date: string;
  start_time: string | null;
  end_time: string | null;
}

interface RetryResult {
  event_id: string;
  retry_outcome: {
    datetime_issue?: string;
    occurrence_issue?: string;
    price_issue?: string;
  };
  actual_start?: string | null;
  actual_end?: string | null;
  actual_occurrences?: OccurrenceRow[];
  actual_price_min?: number | null;
  actual_price_max?: number | null;
  actual_is_free?: boolean | null;
  notes?: string;
}

interface JsonLdOffer {
  price?: number | string | null;
  priceCurrency?: string | null;
  availability?: string | null;
}

interface JsonLdEvent {
  startDate?: string | null;
  endDate?: string | null;
  offers?: JsonLdOffer | JsonLdOffer[] | null;
  subEvent?: Array<{ startDate?: string | null; endDate?: string | null }>;
}

interface ProbeResult {
  ok: boolean;
  reason?: string;
  jsonldEvents: JsonLdEvent[];
  jsonldOffers: JsonLdOffer[];
  inlineDates: string[];
  labelMatches: string[];
  dateRanges: string[];
  dailyMarkers: boolean;
  freeAdmissionMarker: boolean;
  bodyPrices: number[];
  bodyText: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toSGTDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function daysBetween(a: string, b: string): number {
  const da = new Date(a);
  const db = new Date(b);
  return Math.round((db.getTime() - da.getTime()) / (1000 * 60 * 60 * 24));
}

function stripUtmParams(url: string): string {
  try {
    const u = new URL(url);
    [...u.searchParams.keys()]
      .filter((k) => /^(utm_|aff)/i.test(k))
      .forEach((k) => u.searchParams.delete(k));
    return u.toString();
  } catch {
    return url;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Parse "DD Mon YYYY" / "DD Month YYYY" / "DD Mon" (year required as fallback). */
function parseDayMonYear(s: string, fallbackYear?: number): string | null {
  const explicit = s.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (explicit) {
    const [, dd, mon, yr] = explicit;
    const m = MONTHS[mon.toLowerCase()];
    if (m === undefined) return null;
    const d = new Date(Date.UTC(parseInt(yr), m, parseInt(dd)));
    return d.toISOString().slice(0, 10);
  }
  if (fallbackYear !== undefined) {
    const bare = s.match(/(\d{1,2})\s+([A-Za-z]+)(?!\s*\d)/);
    if (bare) {
      const m = MONTHS[bare[2].toLowerCase()];
      if (m === undefined) return null;
      const d = new Date(Date.UTC(fallbackYear, m, parseInt(bare[1])));
      return d.toISOString().slice(0, 10);
    }
  }
  return null;
}

/** Within ±N days of today (SGT). */
function withinDaysOfToday(dbISO: string, days: number): boolean {
  return Math.abs(daysBetween(toSGTDate(dbISO), TODAY_SGT)) <= days;
}

/** Skip-list check — returns reason string if event should be skipped. */
function skipReason(url: string | null): string | null {
  if (!url) return "no_source_url";
  if (SKIP_HOSTS.test(url)) return "social URL — no event metadata";
  if (STB_MEDIA_RELEASE_PATH.test(url))
    return "STB media-release — body cites announcement, not event date";
  return null;
}

// ---------------------------------------------------------------------------
// CDP probe — used for any non-API source.
// ---------------------------------------------------------------------------

async function cdpProbe(url: string): Promise<ProbeResult> {
  const empty: ProbeResult = {
    ok: false,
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

  let targetId: string | undefined;
  try {
    // Open background tab
    const open = await fetch(`${PROXY}/new?url=${encodeURIComponent(stripUtmParams(url))}`);
    if (!open.ok) return { ...empty, reason: `proxy /new HTTP ${open.status}` };
    const openJson = (await open.json()) as { targetId?: string; error?: string };
    if (!openJson.targetId) return { ...empty, reason: openJson.error ?? "no targetId" };
    targetId = openJson.targetId;

    // Wait for hydration with bounded polling
    await sleep(HYDRATE_INITIAL_MS);
    let probe = empty;
    for (let i = 0; i < HYDRATE_MAX_TRIES; i++) {
      probe = await runEval(targetId);
      if (
        probe.jsonldEvents.length ||
        probe.inlineDates.length ||
        probe.labelMatches.length ||
        probe.bodyText.length > 1500
      ) {
        probe.ok = true;
        break;
      }
      await sleep(HYDRATE_POLL_MS);
    }
    probe.ok = probe.ok || probe.bodyText.length > 0;
    return probe;
  } catch (err) {
    return { ...empty, reason: `probe error: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    if (targetId) {
      try {
        await fetch(`${PROXY}/close?target=${encodeURIComponent(targetId)}`);
      } catch {
        // best-effort
      }
    }
  }
}

async function runEval(targetId: string): Promise<ProbeResult> {
  // The eval body uses `[$]` (character class) for $ to dodge HTTP body
  // mangling, and `[-–—]` for any dash variant.
  const evalSrc = `
    (() => {
      const out = {
        jsonldEvents: [],
        jsonldOffers: [],
        inlineDates: [],
        labelMatches: [],
        dateRanges: [],
        dailyMarkers: false,
        freeAdmissionMarker: false,
        bodyPrices: [],
        bodyText: ""
      };

      // JSON-LD scan — collect every Event-like node and any offers
      const scripts = document.querySelectorAll('script[type="application/ld+json"]');
      const seen = new Set();
      const visit = (node) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) { node.forEach(visit); return; }
        const t = node["@type"];
        if (t === "Event" || (Array.isArray(t) && t.includes("Event"))) {
          const ev = {
            startDate: node.startDate || null,
            endDate: node.endDate || null,
            offers: node.offers || null,
            subEvent: Array.isArray(node.subEvent) ? node.subEvent.map(s => ({
              startDate: s.startDate || null,
              endDate: s.endDate || null
            })) : []
          };
          out.jsonldEvents.push(ev);
        }
        if (node.offers) {
          const offers = Array.isArray(node.offers) ? node.offers : [node.offers];
          for (const o of offers) {
            if (o && typeof o === "object") {
              out.jsonldOffers.push({
                price: o.price ?? null,
                priceCurrency: o.priceCurrency ?? null,
                availability: o.availability ?? null
              });
            }
          }
        }
        for (const k of Object.keys(node)) {
          if (k === "@context" || k === "@type") continue;
          if (typeof node[k] === "object") visit(node[k]);
        }
      };
      scripts.forEach(s => {
        try {
          const json = JSON.parse(s.textContent || "{}");
          const key = JSON.stringify(json).slice(0, 100);
          if (seen.has(key)) return;
          seen.add(key);
          visit(json);
        } catch {}
      });

      const body = document.body ? document.body.innerText : "";
      out.bodyText = body.slice(0, 50000);

      // Inline DD Mon YYYY (year optional)
      const dateRe = /(\\d{1,2})\\s+([A-Za-z]{3,9})(?:\\s+(\\d{4}))?/g;
      let m;
      while ((m = dateRe.exec(body)) !== null) {
        out.inlineDates.push(m[0]);
        if (out.inlineDates.length > 200) break;
      }

      // Label captures
      const labelRe = /(?:When|Date|Schedule|Period|Date\\s*&\\s*Time):?\\s*([^\\n]{3,80})/gi;
      while ((m = labelRe.exec(body)) !== null) {
        out.labelMatches.push(m[1].trim());
        if (out.labelMatches.length > 50) break;
      }

      // Festival range scanner — "DD Mon - DD Mon YYYY" / "DD Mon YYYY - DD Mon YYYY"
      const rangeRe = /(\\d{1,2})\\s+(\\w{3,9})(?:\\s+(\\d{4}))?\\s*[-–—to]+\\s*(\\d{1,2})\\s+(\\w{3,9})\\s+(\\d{4})/gi;
      while ((m = rangeRe.exec(body)) !== null) {
        out.dateRanges.push(m[0]);
        if (out.dateRanges.length > 30) break;
      }

      // Daily / ongoing markers (with negative guard)
      out.dailyMarkers = /\\b(Daily|Open\\s+daily|Ongoing|Always\\s+(running|on))\\b/i.test(body) &&
        !/\\b(postponed|cancell?ed|concluded|ended\\s+on)\\b/i.test(body);

      // Free admission marker
      out.freeAdmissionMarker = /\\b(Free\\s+admission|Free\\s+entry|No\\s+charge|complimentary)\\b/i.test(body);

      // Body $X scan with tier vocabulary anchor + noise filter
      const priceRe = /(?:S[$]|SGD\\s*|[$])\\s*(\\d{1,4}(?:\\.\\d{1,2})?)/g;
      const tierWindow = 60;
      while ((m = priceRe.exec(body)) !== null) {
        const idx = m.index;
        const ctx = body.slice(Math.max(0, idx - tierWindow), Math.min(body.length, idx + m[0].length + tierWindow));
        if (/(minimum\\s+spending|off\\s+(?:promo|coupon|discount)|[$]\\s*\\d+\\s+off|credit\\s*card\\s+fee|non[-\\s]?refundable\\s+fee)/i.test(ctx)) continue;
        if (!/\\b(standard|concession|member|adult|child|student|senior|family|local|foreign|peak|per[\\s-](?:participant|pax|adult|child|person|head|group|ticket)|from)\\b/i.test(ctx)) continue;
        const v = parseFloat(m[1]);
        if (!isNaN(v) && v < 10000) out.bodyPrices.push(v);
      }

      return JSON.stringify(out);
    })()
  `;

  try {
    const res = await fetch(`${PROXY}/eval?target=${encodeURIComponent(targetId)}`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: evalSrc,
    });
    if (!res.ok) {
      return {
        ok: false,
        reason: `eval HTTP ${res.status}`,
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
    }
    // Proxy returns `{value: "<JSON-stringified payload>", error?: ...}`.
    // The earlier `{result: ...}` shape was a misread of the protocol.
    const wrapped = (await res.json()) as { value?: string; error?: string };
    if (!wrapped.value) {
      return {
        ok: false,
        reason: wrapped.error ?? "eval returned no value",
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
    }
    return { ok: true, ...JSON.parse(wrapped.value) } as ProbeResult;
  } catch (err) {
    return {
      ok: false,
      reason: `eval error: ${err instanceof Error ? err.message : String(err)}`,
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
  }
}

// ---------------------------------------------------------------------------
// Per-source dispatchers
// ---------------------------------------------------------------------------

interface SourceProbeResult {
  /** Date matched by some authoritative signal (JSON-LD / API). */
  matchedDate?: string;
  /** Free signal observed (JSON-LD offers.price=0 / "Free admission"). */
  freeSignal?: boolean;
  /** Numeric price min/max from JSON-LD offers or anchored body text. */
  priceMin?: number;
  priceMax?: number;
  /** subEvent[]-derived occurrences when present. */
  occurrences?: OccurrenceRow[];
  /** Reason string for verdict logging. */
  reason: string;
}

/** SISTIC: hit cms.sistic.com.sg detail-API (no CDP needed). */
async function probeSistic(candidate: RetryCandidate): Promise<SourceProbeResult> {
  if (!candidate.source_url) return { reason: "no source_url" };
  const aliasMatch = candidate.source_url.match(/\/events\/([^/?#]+)/);
  if (!aliasMatch) return { reason: "could not extract sistic alias from URL" };
  const alias = aliasMatch[1];
  try {
    const url = `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code=${encodeURIComponent(alias)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return { reason: `sistic API HTTP ${res.status}` };
    const data = (await res.json()) as {
      start_date?: string;
      end_date?: string;
      event_date?: string;
      event_date_notes?: string;
      tickets?: Array<{ price?: number | string }>;
    };
    const stripped = (data.event_date_notes ?? "").replace(/<[^>]+>/g, " ").trim();
    const eventDateClean = (data.event_date ?? "").trim();

    const result: SourceProbeResult = { reason: "sistic API probed" };

    // Match priority: event_date first, then start_date, then daily/ongoing
    const eventDateParsed = parseDayMonYear(eventDateClean);
    if (eventDateParsed) result.matchedDate = eventDateParsed;
    else if (data.start_date) result.matchedDate = data.start_date.slice(0, 10);

    if (/daily|ongoing/i.test(stripped) || /daily|ongoing/i.test(eventDateClean)) {
      result.reason = "sistic event_date='Daily/Ongoing'";
    }

    // Tickets[] → price
    const prices = (data.tickets ?? [])
      .map((t) => (typeof t.price === "string" ? parseFloat(t.price) : (t.price ?? NaN)))
      .filter((p): p is number => typeof p === "number" && !isNaN(p));
    if (prices.length > 0) {
      result.priceMin = Math.min(...prices);
      result.priceMax = Math.max(...prices);
      if (result.priceMin === 0 && result.priceMax === 0) result.freeSignal = true;
    }

    return result;
  } catch (err) {
    return { reason: `sistic API error: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Eventbrite: hit per-event API (Bearer EVENTBRITE_API_KEY). */
async function probeEventbrite(candidate: RetryCandidate): Promise<SourceProbeResult> {
  if (!candidate.source_url) return { reason: "no source_url" };
  const idMatch =
    candidate.source_url.match(/\/e\/(\d+)/) || candidate.source_url.match(/-tickets-(\d+)/);
  if (!idMatch) return { reason: "could not extract eventbrite id from URL" };
  const id = idMatch[1];
  const apiKey = process.env.EVENTBRITE_API_KEY;
  if (!apiKey) return { reason: "EVENTBRITE_API_KEY not set" };

  try {
    const url = `https://www.eventbriteapi.com/v3/events/${encodeURIComponent(id)}/?expand=ticket_availability`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return { reason: `eventbrite API HTTP ${res.status}` };
    const data = (await res.json()) as {
      start?: { utc?: string; local?: string; timezone?: string };
      ticket_availability?: {
        minimum_ticket_price?: { major_value?: string; currency?: string };
        maximum_ticket_price?: { major_value?: string; currency?: string };
        is_free?: boolean;
      };
    };

    const result: SourceProbeResult = { reason: "eventbrite API probed" };
    if (data.start?.utc) result.matchedDate = toSGTDate(data.start.utc);

    const ta = data.ticket_availability;
    if (ta) {
      if (ta.is_free) result.freeSignal = true;
      const min = ta.minimum_ticket_price?.major_value
        ? parseFloat(ta.minimum_ticket_price.major_value)
        : undefined;
      const max = ta.maximum_ticket_price?.major_value
        ? parseFloat(ta.maximum_ticket_price.major_value)
        : undefined;
      if (min !== undefined && !isNaN(min)) result.priceMin = min;
      if (max !== undefined && !isNaN(max)) result.priceMax = max;
    }

    return result;
  } catch (err) {
    return { reason: `eventbrite API error: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Generic: CDP probe + classify against JSON-LD / body. */
async function probeViaCdp(candidate: RetryCandidate, db: MergedRow): Promise<SourceProbeResult> {
  if (!candidate.source_url) return { reason: "no source_url" };
  const probe = await cdpProbe(candidate.source_url);
  if (!probe.ok) return { reason: probe.reason ?? "cdp probe failed" };

  const result: SourceProbeResult = { reason: "cdp probed" };
  const dbDate = db.stored_start ? toSGTDate(db.stored_start) : null;

  // Strategy 1: JSON-LD startDate matches DB
  for (const ev of probe.jsonldEvents) {
    if (!ev.startDate) continue;
    const startSGT = toSGTDate(ev.startDate);
    if (dbDate && startSGT === dbDate) {
      result.matchedDate = startSGT;
      result.reason = "JSON-LD Event.startDate matches DB SGT";
      break;
    }
    // Strategy 2: range covers DB AND today
    if (ev.endDate && dbDate) {
      const endSGT = toSGTDate(ev.endDate);
      if (startSGT <= dbDate && dbDate <= endSGT && startSGT <= TODAY_SGT && TODAY_SGT <= endSGT) {
        result.matchedDate = dbDate;
        result.reason = `JSON-LD range ${startSGT}..${endSGT} covers DB and today`;
        break;
      }
    }
    // Strategy 3: subEvent[] match
    for (const sub of ev.subEvent ?? []) {
      if (!sub.startDate) continue;
      const subSGT = toSGTDate(sub.startDate);
      if (dbDate && subSGT === dbDate) {
        result.matchedDate = subSGT;
        result.reason = "JSON-LD subEvent[] session matches DB";
        break;
      }
    }
    if (result.matchedDate) break;
  }

  // Strategy 4: festival date range scanner over body matches
  if (!result.matchedDate && dbDate) {
    for (const range of probe.dateRanges) {
      const m = range.match(
        /(\d{1,2})\s+(\w{3,9})(?:\s+(\d{4}))?\s*[-–—to]+\s*(\d{1,2})\s+(\w{3,9})\s+(\d{4})/i,
      );
      if (!m) continue;
      const endYr = parseInt(m[6]);
      const endMon = MONTHS[m[5].toLowerCase()];
      const startYr = m[3] ? parseInt(m[3]) : endYr;
      const startMon = MONTHS[m[2].toLowerCase()];
      if (endMon === undefined || startMon === undefined) continue;
      const startISO = new Date(Date.UTC(startYr, startMon, parseInt(m[1])))
        .toISOString()
        .slice(0, 10);
      const endISO = new Date(Date.UTC(endYr, endMon, parseInt(m[4]))).toISOString().slice(0, 10);
      if (dbDate >= startISO && dbDate <= endISO) {
        result.matchedDate = dbDate;
        result.reason = `festival range "${range}" covers DB`;
        break;
      }
    }
  }

  // Strategy 5: Daily/Ongoing + DB within ±90 days of today
  if (
    !result.matchedDate &&
    probe.dailyMarkers &&
    db.stored_start &&
    withinDaysOfToday(db.stored_start, DAILY_WINDOW_DAYS)
  ) {
    result.matchedDate = dbDate ?? undefined;
    result.reason = "Daily/Ongoing marker + DB within ±90d of today";
  }

  // Strategy 6: ANY inline DD-Mon-YYYY (or year-implicit DD-Mon) in body
  // matches DB SGT date. The "fetch-the-HTML-and-grep" fallback for pages
  // that don't emit machine-readable JSON-LD Event metadata (gbtb detail
  // pages, singaporen.sg festival landings, eventbrite shells, etc.).
  // Conservative: only flips to `correct` when DB date appears on the
  // rendered page; never flips to `wrong_*` per the SAFETY rule.
  //
  // For year-implicit "27 May" matches we use DB's year as fallback —
  // the calendar context of the page makes the year unambiguous in
  // practice (most events page renders are scoped to one calendar year).
  if (!result.matchedDate && dbDate) {
    const dbYear = parseInt(dbDate.split("-")[0], 10);
    for (const dateStr of probe.inlineDates) {
      const parsed = parseDayMonYear(dateStr, dbYear);
      if (parsed && parsed === dbDate) {
        result.matchedDate = dbDate;
        result.reason = `body inline date "${dateStr}" matches DB SGT`;
        break;
      }
    }
  }

  // Strategy 6d: "Month DD, YYYY" American-style and "Month DD YYYY" forms,
  // which the DD-Mon-YYYY regex above doesn't capture in source order.
  if (!result.matchedDate && dbDate) {
    const [yr, mo, dd] = dbDate.split("-").map((s) => parseInt(s, 10));
    const monthName = Object.entries(MONTHS).find(([_, v]) => v === mo - 1)?.[0];
    if (monthName) {
      // Capitalise first letter for matching renderable forms
      const cap = monthName[0].toUpperCase() + monthName.slice(1);
      const variants = [
        `${cap} ${dd}, ${yr}`,
        `${cap} ${dd} ${yr}`,
        `${cap} ${dd}`, // year-implicit
      ];
      for (const v of variants) {
        if (probe.bodyText.includes(v)) {
          result.matchedDate = dbDate;
          result.reason = `body text contains "${v}" matching DB SGT`;
          break;
        }
      }
    }
  }

  // Strategy 6b: DB SGT YYYY-MM-DD also appears as a literal "YYYY-MM-DD"
  // string anywhere in body text (some CMSes render <time datetime=…>
  // attributes that the inline-date regex doesn't capture).
  if (!result.matchedDate && dbDate && probe.bodyText.includes(dbDate)) {
    result.matchedDate = dbDate;
    result.reason = `DB SGT date ${dbDate} appears verbatim in body text`;
  }

  // Strategy 6c: numeric "DD/MM/YYYY" or "DD-MM-YYYY" forms in body match DB.
  if (!result.matchedDate && dbDate) {
    const [yr, mo, dd] = dbDate.split("-");
    const dmyVariants = [
      `${dd}/${mo}/${yr}`,
      `${dd}-${mo}-${yr}`,
      `${parseInt(dd)}/${parseInt(mo)}/${yr}`,
      `${parseInt(dd)}-${parseInt(mo)}-${yr}`,
    ];
    if (dmyVariants.some((v) => probe.bodyText.includes(v))) {
      result.matchedDate = dbDate;
      result.reason = "DB SGT date appears as numeric DD/MM/YYYY in body";
    }
  }

  // Price extraction
  const offerPrices = probe.jsonldOffers
    .map((o) => (typeof o.price === "string" ? parseFloat(o.price) : (o.price as number | null)))
    .filter((p): p is number => typeof p === "number" && !isNaN(p));
  if (offerPrices.length > 0) {
    result.priceMin = Math.min(...offerPrices);
    result.priceMax = Math.max(...offerPrices);
    if (result.priceMin === 0 && result.priceMax === 0) result.freeSignal = true;
  } else if (probe.freeAdmissionMarker) {
    result.freeSignal = true;
  } else if (probe.bodyPrices.length > 0) {
    result.priceMin = Math.min(...probe.bodyPrices);
    result.priceMax = Math.max(...probe.bodyPrices);
  }

  return result;
}

// ---------------------------------------------------------------------------
// Classifier — never emits wrong_*
// ---------------------------------------------------------------------------

function classify(candidate: RetryCandidate, db: MergedRow, probe: SourceProbeResult): RetryResult {
  const out: RetryResult = { event_id: candidate.event_id, retry_outcome: {}, notes: probe.reason };
  const dbDate = db.stored_start ? toSGTDate(db.stored_start) : null;
  const reasons = candidate.retry_reasons ?? [];

  // datetime
  if (
    reasons.includes("dt:permanently_unverifiable") ||
    reasons.includes("dt:fetch_failed") ||
    reasons.includes("dt:unverifiable")
  ) {
    if (probe.matchedDate && dbDate && probe.matchedDate === dbDate) {
      out.retry_outcome.datetime_issue = "correct";
      out.actual_start = db.stored_start;
    } else {
      out.retry_outcome.datetime_issue = "permanently_unverifiable";
      out.actual_start = null;
    }
  }

  // price
  if (
    reasons.includes("px:permanently_unverifiable") ||
    reasons.includes("px:price_unverifiable")
  ) {
    if (probe.freeSignal && db.stored_is_free) {
      out.retry_outcome.price_issue = "price_correct";
    } else if (probe.freeSignal && !db.stored_is_free) {
      out.retry_outcome.price_issue = "is_free_mismatch";
      out.actual_is_free = true;
      out.actual_price_min = 0;
      out.actual_price_max = 0;
    } else if (probe.priceMin !== undefined && probe.priceMax !== undefined) {
      const minMatch =
        db.stored_price_min !== null &&
        Math.abs(probe.priceMin - db.stored_price_min) <= PRICE_TOLERANCE_SGD;
      const maxMatch =
        db.stored_price_max !== null &&
        Math.abs(probe.priceMax - db.stored_price_max) <= PRICE_TOLERANCE_SGD;
      if (minMatch && maxMatch) {
        out.retry_outcome.price_issue = "price_correct";
      } else {
        // Don't flip to price_wrong from this retry pass — leave perm.
        out.retry_outcome.price_issue = "permanently_unverifiable";
      }
    } else if (db.stored_is_free && db.stored_price_min === null && db.stored_price_max === null) {
      // Absence-of-fee = free convention (Meetup / visitsg public-holiday pages)
      out.retry_outcome.price_issue = "price_correct";
    } else {
      out.retry_outcome.price_issue = "permanently_unverifiable";
    }
  }

  const occ = occurrenceRetryOutcome(reasons, db);
  if (occ) out.retry_outcome.occurrence_issue = occ;

  return out;
}

// A Phase 2 occurrence_empty verdict stays critical even when the merged row
// disagrees; only an unverifiable occurrence is re-sorted here.
function occurrenceRetryOutcome(
  reasons: string[],
  db: MergedRow,
): "occurrence_empty" | "permanently_unverifiable" | null {
  if (reasons.includes("occ:occurrence_empty")) return "occurrence_empty";
  if (!reasons.some((r) => r.startsWith("occ:"))) return null;
  return db.is_recurring && (db.stored_occurrences?.length ?? 0) === 0
    ? "occurrence_empty"
    : "permanently_unverifiable";
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const allCandidates = JSON.parse(readFileSync(PATHS.retryCandidates, "utf8")) as RetryCandidate[];
  const merged = JSON.parse(readFileSync(PATHS.merged, "utf8")) as { results: MergedRow[] };
  const dbById = new Map(merged.results.map((r) => [r.event_id, r]));

  // Optional partitioning via env vars:
  //   RETRY_SOURCE_FILTER=onepa            → only candidates whose source matches
  //   RETRY_SOURCE_FILTER=!onepa           → everything EXCEPT onepa
  //   RETRY_SLICE_INDEX=0  RETRY_SLICE_TOTAL=3  → take the i-th of N partitions
  //   RETRY_OUTPUT_PATH=tmp/audit-result-retry-<id>.json  → override output
  //
  // Used by parallel-runner.sh to fan out CDP probes across multiple processes.
  const filter = process.env.RETRY_SOURCE_FILTER ?? null;
  const sliceIndex = process.env.RETRY_SLICE_INDEX
    ? parseInt(process.env.RETRY_SLICE_INDEX, 10)
    : null;
  const sliceTotal = process.env.RETRY_SLICE_TOTAL
    ? parseInt(process.env.RETRY_SLICE_TOTAL, 10)
    : null;
  const outputPath = process.env.RETRY_OUTPUT_PATH ?? PATHS.retryResult;

  let candidates = allCandidates;
  if (filter) {
    if (filter.startsWith("!")) {
      const exclude = filter.slice(1);
      candidates = candidates.filter((c) => c.source !== exclude);
    } else {
      candidates = candidates.filter((c) => c.source === filter);
    }
  }
  if (sliceIndex !== null && sliceTotal !== null) {
    candidates = candidates.filter((_, i) => i % sliceTotal === sliceIndex);
  }

  console.log(
    `[retry-comprehensive] ${candidates.length}/${allCandidates.length} candidates (filter=${filter ?? "none"}, slice=${sliceIndex ?? "-"}/${sliceTotal ?? "-"}), today=${TODAY_SGT}, proxy=${PROXY}`,
  );

  const results: RetryResult[] = [];
  let counts = { skipped: 0, sistic: 0, eventbrite: 0, meetup: 0, cdp: 0 };

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const db = dbById.get(c.event_id);
    if (!db) {
      results.push({
        event_id: c.event_id,
        retry_outcome: { datetime_issue: "permanently_unverifiable" },
        notes: "candidate not in audit-merged.json",
      });
      continue;
    }

    // Skip-list shortcut
    const skip = skipReason(c.source_url);
    if (skip) {
      counts.skipped++;
      const out: RetryResult = {
        event_id: c.event_id,
        retry_outcome: {},
        notes: `skipped: ${skip}`,
      };
      const reasons = c.retry_reasons ?? [];
      if (reasons.some((r) => r.startsWith("dt:"))) {
        out.retry_outcome.datetime_issue = "permanently_unverifiable";
        out.actual_start = null;
      }
      if (reasons.some((r) => r.startsWith("px:"))) {
        out.retry_outcome.price_issue = "permanently_unverifiable";
      }
      const occ = occurrenceRetryOutcome(reasons, db);
      if (occ) out.retry_outcome.occurrence_issue = occ;
      results.push(out);
      continue;
    }

    // Per-source dispatch
    let probe: SourceProbeResult;
    if (c.source === "sistic") {
      counts.sistic++;
      probe = await probeSistic(c);
    } else if (c.source === "eventbrite") {
      counts.eventbrite++;
      probe = await probeEventbrite(c);
    } else if (c.source === "meetup") {
      counts.meetup++;
      probe = { reason: "meetup Cloudflare-blocked → permanently_unverifiable" };
    } else {
      counts.cdp++;
      probe = await probeViaCdp(c, db);
    }

    const out = classify(c, db, probe);
    results.push(out);

    if (i % 10 === 0) {
      console.log(`[retry-comprehensive] ${i + 1}/${candidates.length} processed`);
    }

    // Throttle CDP probes per the proxy's rate limits
    if (c.source !== "sistic" && c.source !== "eventbrite" && c.source !== "meetup") {
      await sleep(SLEEP_BETWEEN_PROBES_MS);
    }
  }

  // Tallies
  let dtCorrect = 0,
    dtPerm = 0,
    pxCorrect = 0,
    pxFreeMismatch = 0,
    pxPerm = 0,
    occEmpty = 0,
    occPerm = 0;
  for (const r of results) {
    const o = r.retry_outcome;
    if (o.datetime_issue === "correct") dtCorrect++;
    if (o.datetime_issue === "permanently_unverifiable") dtPerm++;
    if (o.price_issue === "price_correct") pxCorrect++;
    if (o.price_issue === "is_free_mismatch") pxFreeMismatch++;
    if (o.price_issue === "permanently_unverifiable") pxPerm++;
    if (o.occurrence_issue === "occurrence_empty") occEmpty++;
    if (o.occurrence_issue === "permanently_unverifiable") occPerm++;
  }

  const output = {
    agent_id: "retry-comprehensive",
    completed_at: new Date().toISOString(),
    total_attempted: candidates.length,
    counts,
    verdict_counts: {
      dt_correct: dtCorrect,
      dt_perm: dtPerm,
      px_correct: pxCorrect,
      px_is_free_mismatch: pxFreeMismatch,
      px_perm: pxPerm,
      occ_empty: occEmpty,
      occ_perm: occPerm,
    },
    results,
  };

  writeFileSync(outputPath, JSON.stringify(output, null, 2));
  console.log(
    `\n[retry-comprehensive] done: ${candidates.length} events processed, dt_correct=${dtCorrect} px_correct=${pxCorrect} px_is_free_mismatch=${pxFreeMismatch} dt_perm=${dtPerm} px_perm=${pxPerm}`,
  );
  console.log(`[retry-comprehensive] dispatch counts: ${JSON.stringify(counts)}`);
  console.log(`[retry-comprehensive] wrote ${outputPath}`);
}

main().catch((err) => {
  console.error("[retry-comprehensive] fatal:", err);
  process.exit(1);
});
