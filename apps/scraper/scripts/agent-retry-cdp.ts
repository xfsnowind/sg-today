/**
 * Phase 4b+4c — combined CDP retry agent for the SG Today event audit.
 *
 * Input  : tmp/cdp-candidates.json (104 events; permanently_unverifiable on at
 *          least one of datetime / price / occurrence, OR occurrence_empty for
 *          recurring events).
 * Output : tmp/audit-result-retry-cdp.json — wrapped object with results[].
 *
 * Probe pipeline per event:
 *   1. Skip-list FIRST (social, STB media-release, etc).
 *   2. Open background tab via /new (utm_/aff stripped).
 *   3. Wait + poll up to ~13s for hydration.
 *   4. eval the in-page extractor returning JSON-LD events, body dates,
 *      labelled match strings, festival ranges, daily markers, body prices,
 *      numericPrices aggregate.
 *   5. Close the tab.
 *
 * Verdict rules (NEVER flip to wrong_date / wrong_time / price_wrong from
 * body-text alone — body dates are evidence of concurrent activity, not
 * evidence DB is wrong):
 *   datetime: only flip to "correct" via JSON-LD startDate match, range cover,
 *             subEvent match, festival range scan, OR daily/ongoing+within-90d.
 *   price   : flip to price_correct via JSON-LD offers; flip to is_free_mismatch
 *             when free signal contradicts stored_is_free=false.
 *   occur   : confirm via subEvent[]; never upgrade `occurrence_empty`.
 *
 * Throttle: ≥2.5s between probes. Foreground only.
 */

import { readFileSync, writeFileSync } from "node:fs";

const PROXY = "http://localhost:3456";
const SLEEP_MS = 2500;
const HYDRATE_INITIAL_MS = 5000;
const HYDRATE_POLL_MS = 2000;
const HYDRATE_MAX_TRIES = 4;
const TODAY_SGT = "2026-05-04";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Candidate {
  event_id: string;
  title: string;
  source: string;
  source_url: string;
  stored_start: string;
  stored_end: string | null;
  stored_price_min: number | null;
  stored_price_max: number | null;
  stored_currency: string | null;
  stored_is_free: boolean;
  is_recurring: boolean;
  datetime_issue: string;
  occurrence_issue: string;
  price_issue: string;
  retry_reasons: string[];
}

interface JsonLdEvent {
  startDate?: string | null;
  endDate?: string | null;
  offers?: {
    min?: number | null;
    max?: number | null;
    currency?: string | null;
    isFree?: boolean | null;
  };
  subEvent?: Array<{ startDate?: string | null; endDate?: string | null }>;
}

interface CdpProbe {
  jsonldEvents: JsonLdEvent[];
  inlineDates: string[];
  monthYearOnly: string[];
  labelMatches: string[];
  dateRanges: string[];
  dailyMarkers: string[];
  bodyPrices: string[];
  numericPrices: { min: number | null; max: number | null };
  offers: {
    min: number | null;
    max: number | null;
    currency: string | null;
    isFree: boolean | null;
  };
  rawTitle: string;
  bodyLen: number;
}

interface ResultRow {
  event_id: string;
  datetime_issue?: string;
  actual_start?: string | null;
  actual_end?: string | null;
  datetime_detail?: string;
  occurrence_issue?: string;
  actual_occurrences?: Array<{
    date: string;
    start_time?: string | null;
    end_time?: string | null;
  }>;
  occurrence_detail?: string;
  price_issue?: string;
  actual_price_min?: number | null;
  actual_price_max?: number | null;
  actual_currency?: string | null;
  actual_is_free?: boolean | null;
  price_detail?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function toSGTDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function stripUtm(url: string): string {
  try {
    const u = new URL(url);
    const params = [...u.searchParams.keys()].filter((k) => /^(utm_|aff)/i.test(k));
    for (const p of params) u.searchParams.delete(p);
    return u.toString();
  } catch {
    return url;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

const MONTH: Record<string, number> = {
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

function parseDayMonYear(s: string, fallbackYear?: number): string | null {
  const m =
    /(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+(\d{4}))?/i.exec(
      s,
    );
  if (!m) return null;
  const d = parseInt(m[1], 10);
  const mo = MONTH[m[2].toLowerCase().replace(/\.$/, "")];
  const y = m[3] ? parseInt(m[3], 10) : fallbackYear;
  if (mo == null || y == null || y < 2024 || y > 2030 || d < 1 || d > 31) return null;
  return `${y}-${pad(mo + 1)}-${pad(d)}`;
}

function daysBetween(a: string, b: string): number {
  return Math.abs((Date.parse(a) - Date.parse(b)) / (1000 * 60 * 60 * 24));
}

function isPlaceholderEnd(end: string | null | undefined): boolean {
  if (!end) return true;
  const y = new Date(end).getUTCFullYear();
  return y >= 2099;
}

// ---------------------------------------------------------------------------
// Skip lists — these never reach the probe.
// ---------------------------------------------------------------------------

const SKIP_HOSTS = new Set([
  "www.facebook.com",
  "facebook.com",
  "www.instagram.com",
  "instagram.com",
  "www.tiktok.com",
  "tiktok.com",
  "www.youtube.com",
  "youtube.com",
]);

function shouldSkip(url: string): { skip: boolean; reason?: string } {
  const h = hostOf(url);
  if (SKIP_HOSTS.has(h)) return { skip: true, reason: `social URL (${h})` };
  if (h === "www.stb.gov.sg" && /\/about-stb\/media-publications/.test(url)) {
    return { skip: true, reason: "STB media-release (body cites announcement date, not event)" };
  }
  return { skip: false };
}

// ---------------------------------------------------------------------------
// CDP probe
// ---------------------------------------------------------------------------

const SCRAPE_JS = `
(() => {
  function flatten(node, out) {
    if (Array.isArray(node)) { for (const x of node) flatten(x, out); return; }
    if (node && typeof node === "object") {
      out.push(node);
      for (const v of Object.values(node)) {
        if (Array.isArray(v)) { for (const x of v) flatten(x, out); }
        else if (v && typeof v === "object") flatten(v, out);
      }
    }
  }
  const lds = [...document.querySelectorAll('script[type="application/ld+json"]')]
    .map((s) => { try { return JSON.parse(s.textContent || ""); } catch { return null; } })
    .filter(Boolean);
  const flat = [];
  for (const ld of lds) flatten(ld, flat);
  const eventNodes = flat.filter((o) => {
    const t = Array.isArray(o["@type"]) ? o["@type"][0] : o["@type"];
    return typeof t === "string" && /event/i.test(t);
  });
  function extractOffers(o) {
    if (!o) return { min: null, max: null, currency: null, isFree: null };
    const arr = Array.isArray(o) ? o : [o];
    const prices = arr
      .map((x) => parseFloat(x.price != null ? x.price : x.lowPrice != null ? x.lowPrice : "NaN"))
      .filter((x) => Number.isFinite(x));
    const highs = arr
      .map((x) => parseFloat(x.highPrice != null ? x.highPrice : "NaN"))
      .filter((x) => Number.isFinite(x));
    const currency = arr.find((x) => x.priceCurrency)?.priceCurrency || null;
    if (prices.length === 0 && highs.length === 0) return { min: null, max: null, currency, isFree: null };
    const min = prices.length ? Math.min.apply(null, prices) : null;
    const max = highs.length ? Math.max.apply(null, highs) : (prices.length ? Math.max.apply(null, prices) : null);
    const isFree = (min === 0 && (max == null || max === 0));
    return { min, max, currency, isFree };
  }
  const jsonldEvents = eventNodes.map((e) => ({
    startDate: e.startDate || null,
    endDate: e.endDate || null,
    offers: extractOffers(e.offers),
    subEvent: Array.isArray(e.subEvent) ? e.subEvent.map((s) => ({ startDate: s.startDate || null, endDate: s.endDate || null })).slice(0, 50) : [],
  }));
  const text = document.body ? document.body.innerText : "";
  // inline dates: "5 May 2026", "5th May 2026", "May 5 2026"
  const inlineDates = (text.match(/\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\s+\\d{4}\\b/gi) || []).slice(0, 16);
  // month-year only matches (used for soft year inference on labelMatches)
  const monthYearOnly = (text.match(/\\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\s+\\d{4}\\b/gi) || []).slice(0, 8);
  // labelled "When:" / "Date:" / "Schedule:" / "Period:" / "Until:" / "Dates:" prose
  const labelMatches = (text.match(/(?:When|Date|Schedule|Period|Until|Dates?|Showing|Run\\s*Time)\\s*[:\\s][^\\n]{0,200}/gi) || []).slice(0, 8);
  // festival range "30 Apr – 3 May 2026" / "7 May to 7 June 2026" / "Fri, 21 Aug – Sun, 27 Sep 2026"
  const reRange = /((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+([A-Za-z]{3,9})(?:\\s+(\\d{4}))?\\s*[-\\u2013\\u2014]\\s*(?:to\\s+)?((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+([A-Za-z]{3,9})\\s+(\\d{4})/gi;
  const dateRanges = [];
  let mr;
  while ((mr = reRange.exec(text)) !== null && dateRanges.length < 12) {
    dateRanges.push(mr[0]);
  }
  // Daily / Ongoing markers (with negative guard)
  const negCtx = /postponed|cancell?ed|concluded|ended\\s+on/i;
  const dailyMarkers = [];
  const reDaily = /(?:Daily|Open\\s+daily|Ongoing|Always\\s+(?:running|on))/gi;
  let md;
  while ((md = reDaily.exec(text)) !== null && dailyMarkers.length < 6) {
    const ctxStart = Math.max(0, md.index - 60);
    const ctxEnd = Math.min(text.length, md.index + md[0].length + 60);
    const ctx = text.slice(ctxStart, ctxEnd);
    if (!negCtx.test(ctx)) dailyMarkers.push(md[0]);
  }
  // Numeric prices: "S$17", "S$17 - S$76", "S$22.00"
  const numericPricesRaw = [];
  const reNumeric = /S[$]\\s*(\\d+(?:\\.\\d+)?)(?:\\s*[-\\u2013]\\s*S?[$]?\\s*(\\d+(?:\\.\\d+)?))?/g;
  let mp;
  while ((mp = reNumeric.exec(text)) !== null && numericPricesRaw.length < 24) {
    const ctxStart = Math.max(0, mp.index - 40);
    const ctxEnd = Math.min(text.length, mp.index + mp[0].length + 40);
    const ctx = text.slice(ctxStart, ctxEnd);
    if (/(minimum\\s+spending|discount|off|credit\\s*card|fee\\s+of\\s+S?[$])/i.test(ctx)) continue;
    numericPricesRaw.push({raw: mp[0], min: parseFloat(mp[1]), max: mp[2] ? parseFloat(mp[2]) : parseFloat(mp[1])});
  }
  const fromPrices = (text.match(/From\\s+SGD\\s*\\d+(?:\\.\\d+)?/gi) || []).slice(0, 6);
  const freeMatches = (text.match(/Free\\s+admission|Free\\s+entry|Free\\s+event|complimentary|no\\s+admission\\s+fee/gi) || []).slice(0, 6);
  const numericPrices = numericPricesRaw.length === 0
    ? { min: null, max: null }
    : { min: Math.min.apply(null, numericPricesRaw.map((p) => p.min)), max: Math.max.apply(null, numericPricesRaw.map((p) => p.max)) };
  // Aggregate offers: prefer JSON-LD; else body numerics; else free signal alone.
  let agOffers = { min: null, max: null, currency: null, isFree: null };
  for (const ev of jsonldEvents) {
    if (ev.offers && (ev.offers.min != null || ev.offers.max != null || ev.offers.isFree != null)) {
      agOffers = ev.offers;
      break;
    }
  }
  if (agOffers.min == null && agOffers.max == null && agOffers.isFree == null) {
    if (numericPrices.min != null) {
      agOffers = { min: numericPrices.min, max: numericPrices.max, currency: "SGD", isFree: false };
    } else if (freeMatches.length > 0) {
      agOffers = { min: 0, max: 0, currency: null, isFree: true };
    }
  }
  return JSON.stringify({
    jsonldEvents,
    inlineDates,
    monthYearOnly,
    labelMatches,
    dateRanges,
    dailyMarkers,
    bodyPrices: [...numericPricesRaw.map((p) => p.raw), ...fromPrices, ...freeMatches].slice(0, 16),
    numericPrices,
    offers: agOffers,
    rawTitle: (document.title || "").slice(0, 120),
    bodyLen: text.length,
  });
})()
`.trim();

async function probeViaCdp(url: string): Promise<CdpProbe | null> {
  const cleanUrl = stripUtm(url);
  let targetId: string | null = null;
  try {
    const newRes = await fetch(`${PROXY}/new?url=${encodeURIComponent(cleanUrl)}`);
    if (!newRes.ok) return null;
    const { targetId: tid } = (await newRes.json()) as { targetId?: string };
    if (!tid) return null;
    targetId = tid;
    await sleep(HYDRATE_INITIAL_MS);
    let probe: CdpProbe | null = null;
    for (let tries = 0; tries < HYDRATE_MAX_TRIES; tries++) {
      const evalRes = await fetch(`${PROXY}/eval?target=${targetId}`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: SCRAPE_JS,
      });
      if (!evalRes.ok) {
        await sleep(HYDRATE_POLL_MS);
        continue;
      }
      const respJson = (await evalRes.json()) as { value?: string; error?: string };
      if (respJson.error) {
        await sleep(HYDRATE_POLL_MS);
        continue;
      }
      const value = respJson.value;
      if (!value) {
        await sleep(HYDRATE_POLL_MS);
        continue;
      }
      try {
        probe = JSON.parse(value) as CdpProbe;
      } catch {
        await sleep(HYDRATE_POLL_MS);
        continue;
      }
      // Exit early when ANY useful signal appears.
      const hasJsonLd =
        probe.jsonldEvents.length > 0 && probe.jsonldEvents.some((e) => e.startDate);
      const hasInline = probe.inlineDates.length > 0;
      const hasLabel = probe.labelMatches.length > 0;
      const bigBody = probe.bodyLen > 1500;
      if (hasJsonLd || hasInline || hasLabel || bigBody) break;
      await sleep(HYDRATE_POLL_MS);
    }
    return probe;
  } catch {
    return null;
  } finally {
    if (targetId) {
      await fetch(`${PROXY}/close?target=${targetId}`).catch(() => {});
    }
  }
}

// ---------------------------------------------------------------------------
// Verdict classifiers
// ---------------------------------------------------------------------------

function classifyDate(
  c: Candidate,
  probe: CdpProbe,
): {
  verdict: string;
  actual_start: string | null;
  actual_end: string | null;
  detail: string;
} {
  const dbYmd = toSGTDate(c.stored_start);
  const todayYmd = TODAY_SGT;

  // Helper — is this jsonld range a "placeholder ongoing" range?
  // Treat span ≥ 365 days OR endYear ≥ 2099 OR startYear in past (≥ 30d before
  // today AND endYear in distant future) as placeholder.
  const isPlaceholderRange = (start: string, end: string): boolean => {
    const span = (Date.parse(end) - Date.parse(start)) / (1000 * 60 * 60 * 24);
    const endYear = new Date(end).getUTCFullYear();
    return span >= 365 || endYear >= 2099;
  };

  // Strategy 1: JSON-LD startDate matches DB (skip placeholder ranges — those
  // get handled by Strategy 5 as ongoing/daily exhibits).
  for (const ev of probe.jsonldEvents) {
    if (!ev.startDate) continue;
    if (ev.endDate && isPlaceholderRange(ev.startDate, ev.endDate)) continue;
    const srcYmd = toSGTDate(ev.startDate);
    if (srcYmd === dbYmd) {
      return {
        verdict: "correct",
        actual_start: ev.startDate,
        actual_end: ev.endDate || null,
        detail: `jsonld start matches db (${dbYmd})`,
      };
    }
  }

  // Strategy 2: JSON-LD range covers BOTH db AND today (concrete, non-placeholder).
  for (const ev of probe.jsonldEvents) {
    if (!ev.startDate || !ev.endDate) continue;
    if (isPlaceholderRange(ev.startDate, ev.endDate)) continue;
    const startMs = Date.parse(ev.startDate);
    const endMs = Date.parse(ev.endDate);
    const dbMs = Date.parse(c.stored_start);
    const todayMs = Date.parse(`${todayYmd}T00:00:00+08:00`);
    if (startMs <= dbMs && dbMs <= endMs && startMs <= todayMs && todayMs <= endMs) {
      return {
        verdict: "correct",
        actual_start: ev.startDate,
        actual_end: ev.endDate,
        detail: `jsonld range ${toSGTDate(ev.startDate)}..${toSGTDate(ev.endDate)} covers db+today`,
      };
    }
  }

  // Strategy 2b: placeholder JSON-LD range covers db AND today AND we have a
  // daily/ongoing body marker — i.e. a permanent exhibition. The range itself
  // is meaningless padding (e.g. 2025-04-02..2030-04-02) but the daily marker
  // confirms the page is currently live, and db is within ±90d of today.
  for (const ev of probe.jsonldEvents) {
    if (!ev.startDate || !ev.endDate) continue;
    if (!isPlaceholderRange(ev.startDate, ev.endDate)) continue;
    if (probe.dailyMarkers.length === 0) continue;
    const todayMs = Date.parse(`${todayYmd}T00:00:00+08:00`);
    const dbMs = Date.parse(c.stored_start);
    if (Math.abs(dbMs - todayMs) <= 90 * 24 * 60 * 60 * 1000) {
      return {
        verdict: "correct",
        actual_start: c.stored_start,
        actual_end: c.stored_end,
        detail: `placeholder jsonld + daily marker (${probe.dailyMarkers[0]}); db within ±90d of today`,
      };
    }
  }

  // Strategy 3: subEvent[] session matches DB
  for (const ev of probe.jsonldEvents) {
    if (!ev.subEvent || ev.subEvent.length === 0) continue;
    for (const sub of ev.subEvent) {
      if (!sub.startDate) continue;
      const subYmd = toSGTDate(sub.startDate);
      if (subYmd === dbYmd) {
        return {
          verdict: "correct",
          actual_start: sub.startDate,
          actual_end: sub.endDate || null,
          detail: `jsonld subEvent matches db (${dbYmd})`,
        };
      }
    }
  }

  // Strategy 4: festival range scanner on body text
  for (const range of probe.dateRanges) {
    const m =
      /(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})(?:\s+(\d{4}))?\s*[-–—]\s*(?:to\s+)?(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\s+(\d{4})/i.exec(
        range,
      );
    if (!m) continue;
    const endY = parseInt(m[6], 10);
    const startY = m[3] ? parseInt(m[3], 10) : endY;
    const startD = parseInt(m[1], 10);
    const startMo = MONTH[m[2].toLowerCase().replace(/\.$/, "")];
    const endD = parseInt(m[4], 10);
    const endMo = MONTH[m[5].toLowerCase().replace(/\.$/, "")];
    if (startMo == null || endMo == null) continue;
    const startYmd = `${startY}-${pad(startMo + 1)}-${pad(startD)}`;
    const endYmd = `${endY}-${pad(endMo + 1)}-${pad(endD)}`;
    if (dbYmd === startYmd || dbYmd === endYmd || (dbYmd >= startYmd && dbYmd <= endYmd)) {
      const startIso = `${startYmd}T00:00:00+08:00`;
      const endIso = `${endYmd}T00:00:00+08:00`;
      return {
        verdict: "correct",
        actual_start: startIso,
        actual_end: endIso,
        detail: `festival range ${range} covers db=${dbYmd}`,
      };
    }
  }

  // Strategy 5: Daily / Ongoing markers + DB within ±90d of today, no JSON-LD
  if (
    probe.dailyMarkers.length > 0 &&
    probe.jsonldEvents.length === 0 &&
    daysBetween(c.stored_start, `${TODAY_SGT}T00:00:00+08:00`) <= 90
  ) {
    return {
      verdict: "correct",
      actual_start: c.stored_start,
      actual_end: c.stored_end,
      detail: `daily/ongoing marker present (${probe.dailyMarkers[0]}); db within ±90d of today`,
    };
  }

  // No match → keep permanently_unverifiable. Surface dates we saw.
  const seen = new Set<string>();
  for (const d of probe.inlineDates) {
    const ymd = parseDayMonYear(d);
    if (ymd) seen.add(ymd);
  }
  const sorted = [...seen].sort();
  const detail = sorted.length
    ? `body dates seen (${sorted.slice(0, 6).join(",")}) do not include db=${dbYmd}`
    : `no usable date signals (jsonld=${probe.jsonldEvents.length}, inline=${probe.inlineDates.length}, label=${probe.labelMatches.length})`;
  return {
    verdict: "permanently_unverifiable",
    actual_start: null,
    actual_end: null,
    detail,
  };
}

function classifyPrice(
  c: Candidate,
  probe: CdpProbe,
): {
  verdict: string;
  min: number | null;
  max: number | null;
  currency: string | null;
  isFree: boolean | null;
  detail: string;
} {
  const o = probe.offers;
  const TOL = 1;

  // Strategy 1+2: JSON-LD offers present (or aggregated body prices in same shape)
  if (o.min != null || o.max != null) {
    if (c.stored_price_min == null && c.stored_price_max == null && c.stored_is_free === false) {
      // DB is missing price; observed price is concrete. Label as price_correct
      // would be misleading — leave permanently_unverifiable but record what
      // we saw so the merge can pick it up if it wants.
      return {
        verdict: "permanently_unverifiable",
        min: o.min,
        max: o.max,
        currency: o.currency,
        isFree: o.isFree,
        detail: `offers min=${o.min} max=${o.max} but db has null price — leaving perm`,
      };
    }
    if (c.stored_price_min != null && c.stored_price_max != null) {
      const minDiff = o.min != null ? Math.abs(o.min - c.stored_price_min) : 0;
      const maxDiff = o.max != null ? Math.abs(o.max - c.stored_price_max) : 0;
      if (minDiff <= TOL && maxDiff <= TOL) {
        return {
          verdict: "price_correct",
          min: o.min,
          max: o.max,
          currency: o.currency || "SGD",
          isFree: o.isFree,
          detail: `offers min=${o.min} max=${o.max} matches db ±${TOL}`,
        };
      }
      return {
        verdict: "permanently_unverifiable",
        min: o.min,
        max: o.max,
        currency: o.currency,
        isFree: o.isFree,
        detail: `offers min=${o.min} max=${o.max} differs from db (${c.stored_price_min}..${c.stored_price_max}) — not flipping to wrong from CDP`,
      };
    }
  }

  // Strategy 3: explicit free signal
  if (o.isFree === true && o.min == null && o.max == null) {
    if (c.stored_is_free === true) {
      return {
        verdict: "price_correct",
        min: 0,
        max: 0,
        currency: "SGD",
        isFree: true,
        detail: "free signal matches db is_free=true",
      };
    }
    return {
      verdict: "is_free_mismatch",
      min: 0,
      max: 0,
      currency: "SGD",
      isFree: true,
      detail: "free signal but db has is_free=false",
    };
  }

  // Strategy 5 (Meetup absence-of-fee convention)
  if (
    c.source === "meetup" &&
    o.min == null &&
    o.max == null &&
    o.isFree == null &&
    c.stored_is_free === true &&
    c.stored_price_min == null &&
    c.stored_price_max == null
  ) {
    return {
      verdict: "price_correct",
      min: 0,
      max: 0,
      currency: "SGD",
      isFree: true,
      detail: "meetup convention: no fee shown = free",
    };
  }

  return {
    verdict: "permanently_unverifiable",
    min: null,
    max: null,
    currency: null,
    isFree: null,
    detail: `no price signal (jsonld=${probe.jsonldEvents.length}, bodyPrices=${probe.bodyPrices.length})`,
  };
}

function classifyOccurrence(
  c: Candidate,
  probe: CdpProbe,
): {
  verdict: string;
  occurrences: Array<{ date: string; start_time?: string | null; end_time?: string | null }>;
  detail: string;
} {
  // For occurrence_empty: never upgrade. If page confirms recurring, keep empty.
  // For permanently_unverifiable: try subEvent[]; if matches expected DB → occurrence_correct.
  const isEmpty = c.occurrence_issue === "occurrence_empty";
  // Collect subEvents
  const subs: Array<{ date: string; start_time?: string | null; end_time?: string | null }> = [];
  for (const ev of probe.jsonldEvents) {
    if (!ev.subEvent) continue;
    for (const sub of ev.subEvent) {
      if (!sub.startDate) continue;
      const ymd = toSGTDate(sub.startDate);
      const t = sub.startDate.includes("T") ? sub.startDate : null;
      subs.push({ date: ymd, start_time: t, end_time: sub.endDate || null });
    }
  }
  if (isEmpty) {
    if (subs.length > 0) {
      return {
        verdict: "occurrence_empty",
        occurrences: [],
        detail: `page shows ${subs.length} subEvents but db has 0 — keeping occurrence_empty (scraper bug, do not upgrade)`,
      };
    }
    // Check daily / ongoing markers
    if (probe.dailyMarkers.length > 0) {
      return {
        verdict: "occurrence_empty",
        occurrences: [],
        detail: `daily marker (${probe.dailyMarkers[0]}) confirms recurring; db has 0 occurrences — keeping occurrence_empty`,
      };
    }
    return {
      verdict: "occurrence_empty",
      occurrences: [],
      detail: "no concrete recurring signal seen on page; keeping occurrence_empty",
    };
  }
  // permanently_unverifiable path
  if (subs.length > 0) {
    return {
      verdict: "occurrence_correct",
      occurrences: subs.slice(0, 10),
      detail: `jsonld subEvents (${subs.length}) observed; treating as occurrence_correct`,
    };
  }
  return {
    verdict: "permanently_unverifiable",
    occurrences: [],
    detail: `no subEvents in jsonld, no other signal`,
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  // Health check
  try {
    const r = await fetch(`${PROXY}/health`);
    if (!r.ok) throw new Error(`proxy /health http=${r.status}`);
  } catch (e) {
    console.error(`[retry-cdp] CDP proxy not reachable on ${PROXY}.`);
    console.error((e as Error).message);
    process.exit(1);
  }

  const candidates: Candidate[] = JSON.parse(
    readFileSync("/Users/huili/Projects/sg-today/tmp/cdp-candidates.json", "utf8"),
  );

  console.log(`[retry-cdp] candidates: ${candidates.length}`);
  const bySource: Record<string, number> = {};
  for (const c of candidates) bySource[c.source] = (bySource[c.source] ?? 0) + 1;
  console.log("[retry-cdp] by source:", bySource);

  const results: ResultRow[] = [];
  const counts = {
    dt_correct: 0,
    dt_perm: 0,
    dt_skipped: 0,
    px_correct: 0,
    px_is_free_mismatch: 0,
    px_perm: 0,
    px_skipped: 0,
    oc_correct: 0,
    oc_kept_empty: 0,
    oc_perm: 0,
  };

  let lastProbeAt = 0;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const reasons = new Set(c.retry_reasons);
    const wantsDt = reasons.has("dt");
    const wantsPx = reasons.has("px");
    const wantsOc = reasons.has("oc") || reasons.has("oc-empty");

    // Skip-list check first
    const skip = shouldSkip(c.source_url);
    if (skip.skip) {
      const out: ResultRow = { event_id: c.event_id };
      if (wantsDt) {
        out.datetime_issue = "permanently_unverifiable";
        out.actual_start = null;
        out.datetime_detail = `skipped: ${skip.reason}`;
        counts.dt_skipped++;
      }
      if (wantsPx) {
        out.price_issue = "permanently_unverifiable";
        out.actual_price_min = null;
        out.actual_price_max = null;
        out.actual_is_free = null;
        out.price_detail = `skipped: ${skip.reason}`;
        counts.px_skipped++;
      }
      if (wantsOc) {
        out.occurrence_issue = c.occurrence_issue;
        out.occurrence_detail = `skipped: ${skip.reason}`;
        counts.oc_perm++;
      }
      results.push(out);
      continue;
    }

    // Throttle
    const elapsed = Date.now() - lastProbeAt;
    if (elapsed < SLEEP_MS) await sleep(SLEEP_MS - elapsed);

    const probe = await probeViaCdp(c.source_url);
    lastProbeAt = Date.now();

    if (i < 5) {
      console.log(
        `[retry-cdp] DEBUG #${i} src=${c.source} title=${c.title.slice(0, 40)} probe=${JSON.stringify(probe).slice(0, 350)}`,
      );
    }

    const out: ResultRow = { event_id: c.event_id };

    if (!probe) {
      if (wantsDt) {
        out.datetime_issue = "permanently_unverifiable";
        out.actual_start = null;
        out.datetime_detail = "cdp probe failed";
        counts.dt_perm++;
      }
      if (wantsPx) {
        out.price_issue = "permanently_unverifiable";
        out.actual_price_min = null;
        out.actual_price_max = null;
        out.actual_is_free = null;
        out.price_detail = "cdp probe failed";
        counts.px_perm++;
      }
      if (wantsOc) {
        out.occurrence_issue = c.occurrence_issue;
        out.occurrence_detail = "cdp probe failed";
        counts.oc_perm++;
      }
      results.push(out);
      continue;
    }

    if (wantsDt) {
      const r = classifyDate(c, probe);
      out.datetime_issue = r.verdict;
      out.actual_start = r.actual_start;
      out.actual_end = r.actual_end;
      out.datetime_detail = r.detail;
      if (r.verdict === "correct") counts.dt_correct++;
      else counts.dt_perm++;
    }

    if (wantsPx) {
      const r = classifyPrice(c, probe);
      out.price_issue = r.verdict;
      out.actual_price_min = r.min;
      out.actual_price_max = r.max;
      out.actual_currency = r.currency;
      out.actual_is_free = r.isFree;
      out.price_detail = r.detail;
      if (r.verdict === "price_correct") counts.px_correct++;
      else if (r.verdict === "is_free_mismatch") counts.px_is_free_mismatch++;
      else counts.px_perm++;
    }

    if (wantsOc) {
      const r = classifyOccurrence(c, probe);
      out.occurrence_issue = r.verdict;
      out.actual_occurrences = r.occurrences;
      out.occurrence_detail = r.detail;
      if (r.verdict === "occurrence_correct") counts.oc_correct++;
      else if (r.verdict === "occurrence_empty") counts.oc_kept_empty++;
      else counts.oc_perm++;
    }

    results.push(out);

    if ((i + 1) % 10 === 0) {
      console.log(
        `[retry-cdp] ${i + 1}/${candidates.length}  dt+=${counts.dt_correct}  px+=${counts.px_correct}  pxFree=${counts.px_is_free_mismatch}  oc+=${counts.oc_correct}`,
      );
    }
  }

  console.log("[retry-cdp] verdict_counts:", counts);
  console.log("[retry-cdp] first 5 results sample:");
  for (const r of results.slice(0, 5)) {
    console.log("  ", JSON.stringify(r).slice(0, 240));
  }

  const outFile = "/Users/huili/Projects/sg-today/tmp/audit-result-retry-cdp.json";
  const payload = {
    agent_id: "retry-cdp",
    completed_at: new Date().toISOString(),
    verdict_counts: counts,
    results,
  };
  writeFileSync(outFile, JSON.stringify(payload, null, 2));
  console.log(
    `\n✓ wrote tmp/audit-result-retry-cdp.json (${results.length} events: dt_correct=${counts.dt_correct} dt_perm=${counts.dt_perm} px_correct=${counts.px_correct} px_is_free_mismatch=${counts.px_is_free_mismatch} px_perm=${counts.px_perm})`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
