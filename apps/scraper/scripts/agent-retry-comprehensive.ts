/**
 * Phase 4 — comprehensive retry agent (single-round design).
 *
 * Purpose
 * -------
 * ONE script that resolves every `permanently_unverifiable` /
 * `occurrence_empty` candidate in a single pass. It replaced five specialized
 * agents, now only in git history (the event-audit skill says how to read
 * them). Future audits should run THIS script as the canonical Phase-4 step
 * instead of incrementally iterating multiple retry rounds.
 *
 * Pipeline:
 *   1. Skip-list (social URLs / STB media-release / known-deleted hosts)
 *      → permanently_unverifiable immediately.
 *   2. Per-source dispatch:
 *        sistic     → SISTIC detail-API (cms.sistic.com.sg) — no CDP
 *        eventbrite → Eventbrite per-event API — no CDP
 *        meetup     → Cloudflare-blocked → permanently_unverifiable
 *        all others → CDP probe via web-access proxy (localhost:3456)
 *   3. Judge the date, the price and the occurrences by the ladders in
 *      `src/lib/audit/audit-retry.ts`: the first check that confirms the
 *      stored value wins, and none ⇒ permanently_unverifiable.
 *   4. Output to tmp/audit-result-retry.json (consumed by merge-retry.ts).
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
import {
  classifyRetry,
  countOutcomes,
  dateEvidence,
  pricesFrom,
  selectCandidates,
  sgtDayOf,
  skippedResult,
  skipReason,
  type MergedRow,
  type PageSignals,
  type RetryCandidate,
  type RetryResult,
  type SourceProbeResult,
} from "../src/lib/audit/audit-retry.js";
import { sgtDate } from "../src/lib/dates/sgt-time.js";
import type { SisticDetailResponse } from "../src/lib/handlers/sistic-detail.js";
import { sisticListingToEvent, type SisticEvent } from "../src/lib/handlers/sistic-listing.js";
import { sisticDetailPriceFloor } from "../src/lib/handlers/sistic-price.js";
import { parseDateField } from "../src/lib/handlers/sistic.js";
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

/** The SGT day of the run. */
const TODAY = sgtDate(
  process.env.AUDIT_TODAY ? `${process.env.AUDIT_TODAY}T00:00:00+08:00` : new Date().toISOString(),
);

interface ProbeResult extends PageSignals {
  ok: boolean;
  reason?: string;
}

const EMPTY_PAGE: PageSignals = {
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

const failed = (reason: string): ProbeResult => ({ ok: false, reason, ...EMPTY_PAGE });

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

// ---------------------------------------------------------------------------
// CDP probe — used for any non-API source.
// ---------------------------------------------------------------------------

async function cdpProbe(url: string): Promise<ProbeResult> {
  let targetId: string | undefined;
  try {
    // Open background tab
    const open = await fetch(`${PROXY}/new`, { method: "POST", body: stripUtmParams(url) });
    if (!open.ok) return failed(`proxy /new HTTP ${open.status}`);
    const openJson = (await open.json()) as { targetId?: string; error?: string };
    if (!openJson.targetId) return failed(openJson.error ?? "no targetId");
    targetId = openJson.targetId;

    // Wait for hydration with bounded polling
    await sleep(HYDRATE_INITIAL_MS);
    let probe: ProbeResult = { ok: false, ...EMPTY_PAGE };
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
    return failed(`probe error: ${err instanceof Error ? err.message : String(err)}`);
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

      // Inline DD Mon YYYY (year optional), not the "30 May" in "2030 May"
      const dateRe = /(?<!\\d)(\\d{1,2})\\s+([A-Za-z]{3,9})(?:\\s+(\\d{4}))?/g;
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
      const rangeRe = /(?<!\\d)(\\d{1,2})\\s+(\\w{3,9})(?:\\s+(\\d{4}))?\\s*[-–—to]+\\s*(\\d{1,2})\\s+(\\w{3,9})\\s+(\\d{4})/gi;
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
    if (!res.ok) return failed(`eval HTTP ${res.status}`);
    // Proxy returns `{value: "<JSON-stringified payload>", error?: ...}`.
    // The earlier `{result: ...}` shape was a misread of the protocol.
    const wrapped = (await res.json()) as { value?: string; error?: string };
    if (!wrapped.value) return failed(wrapped.error ?? "eval returned no value");
    return { ok: true, ...JSON.parse(wrapped.value) } as ProbeResult;
  } catch (err) {
    return failed(`eval error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ---------------------------------------------------------------------------
// Per-source dispatchers
// ---------------------------------------------------------------------------

/** The dates and prices of the listing, and the fields only the detail API has. */
type SisticAnswer = Omit<SisticEvent, "venue_name" | "thumb_image"> & SisticDetailResponse;

/**
 * SISTIC: hit cms.sistic.com.sg detail-API (no CDP needed). The day and the price come
 * from it the way the scraper takes them.
 */
async function probeSistic(candidate: RetryCandidate): Promise<SourceProbeResult> {
  if (!candidate.source_url) return { reason: "no source_url" };
  const aliasMatch = candidate.source_url.match(/\/events\/([^/?#]+)/);
  if (!aliasMatch) return { reason: "could not extract sistic alias from URL" };
  const alias = aliasMatch[1];
  try {
    const url = `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code=${encodeURIComponent(alias)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return { reason: `sistic API HTTP ${res.status}` };
    const data = (await res.json()) as SisticAnswer;
    const daily = /daily|ongoing/i.test(`${data.event_date} ${data.event_date_notes}`);
    const [start] = parseDateField(data.event_date, data.start_date, data.end_date);
    return {
      ...(start && { matchedDate: start.slice(0, 10) }),
      ...sisticPrice(data),
      reason: daily ? "sistic event_date='Daily/Ongoing'" : "sistic API probed",
    };
  } catch (err) {
    return { reason: `sistic API error: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function sisticPrice(
  data: SisticAnswer,
): Pick<SourceProbeResult, "priceMin" | "priceMax" | "freeSignal"> {
  const times = { start: "", end: null, missed: false };
  const row = { ...data, venue_name: null, thumb_image: null };
  const listed = sisticListingToEvent(row, data.id, "", times);
  const priceMin = sisticDetailPriceFloor(listed, data) ?? listed.price_min;
  const priceMax = listed.price_max ?? priceMin;
  if (priceMin != null && priceMax != null) return { priceMin, priceMax };
  return listed.is_free && priceMax == null ? { freeSignal: true } : {};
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
    if (data.start?.utc) result.matchedDate = sgtDayOf(data.start.utc) ?? undefined;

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

/** Any other source: the rendered page, in the browser. */
async function probePage(candidate: RetryCandidate, db: MergedRow): Promise<SourceProbeResult> {
  if (!candidate.source_url) return { reason: "no source_url" };
  const probe = await cdpProbe(candidate.source_url);
  if (!probe.ok) return { reason: probe.reason ?? "cdp probe failed" };

  const day = db.stored_start ? sgtDayOf(db.stored_start) : null;
  const evidence = dateEvidence(probe, day, TODAY);
  return {
    ...(evidence && day && { matchedDate: day }),
    ...pricesFrom(probe),
    reason: evidence ?? "cdp probed",
  };
}

/** The sources that need no browser. Any other is a page, with a pause after it for the proxy. */
const API_PROBES = new Map<string, (c: RetryCandidate) => Promise<SourceProbeResult>>([
  ["sistic", probeSistic],
  ["eventbrite", probeEventbrite],
  ["meetup", async () => ({ reason: "meetup Cloudflare-blocked → permanently_unverifiable" })],
]);

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/** Tries the candidates one by one. `counts` says how each was tried. */
async function retryAll(candidates: RetryCandidate[], dbById: Map<string, MergedRow>) {
  const results: RetryResult[] = [];
  const counts: Record<string, number> = {
    skipped: 0,
    sistic: 0,
    eventbrite: 0,
    meetup: 0,
    cdp: 0,
  };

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
      results.push(skippedResult(c, db, skip));
      continue;
    }

    const probeApi = API_PROBES.get(c.source);
    counts[probeApi ? c.source : "cdp"]++;
    const probe = probeApi ? await probeApi(c) : await probePage(c, db);
    results.push(classifyRetry(c, db, probe));

    if (i % 10 === 0) {
      console.log(`[retry-comprehensive] ${i + 1}/${candidates.length} processed`);
    }

    // Throttle CDP probes per the proxy's rate limits
    if (!probeApi) await sleep(SLEEP_BETWEEN_PROBES_MS);
  }

  return { results, counts };
}

const envInt = (name: string) => (process.env[name] ? parseInt(process.env[name], 10) : null);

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
  const sliceIndex = envInt("RETRY_SLICE_INDEX");
  const sliceTotal = envInt("RETRY_SLICE_TOTAL");
  const outputPath = process.env.RETRY_OUTPUT_PATH ?? PATHS.retryResult;

  const candidates = selectCandidates(
    allCandidates,
    filter,
    sliceIndex !== null && sliceTotal !== null ? { index: sliceIndex, total: sliceTotal } : null,
  );

  console.log(
    `[retry-comprehensive] ${candidates.length}/${allCandidates.length} candidates (filter=${filter ?? "none"}, slice=${sliceIndex ?? "-"}/${sliceTotal ?? "-"}), today=${TODAY}, proxy=${PROXY}`,
  );

  const { results, counts } = await retryAll(candidates, dbById);
  const verdicts = countOutcomes(results);
  const output = {
    agent_id: "retry-comprehensive",
    completed_at: new Date().toISOString(),
    total_attempted: candidates.length,
    counts,
    verdict_counts: verdicts,
    results,
  };

  writeFileSync(outputPath, JSON.stringify(output, null, 2));
  console.log(
    `\n[retry-comprehensive] done: ${candidates.length} events processed, dt_correct=${verdicts.dt_correct} px_correct=${verdicts.px_correct} px_is_free_mismatch=${verdicts.px_is_free_mismatch} dt_perm=${verdicts.dt_perm} px_perm=${verdicts.px_perm}`,
  );
  console.log(`[retry-comprehensive] dispatch counts: ${JSON.stringify(counts)}`);
  console.log(`[retry-comprehensive] wrote ${outputPath}`);
}

main().catch((err) => {
  console.error("[retry-comprehensive] fatal:", err);
  process.exit(1);
});
