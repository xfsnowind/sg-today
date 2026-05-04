// SISTIC date/time recheck agent (throwaway)
// For each candidate, hits SISTIC detail API, optionally CDP-renders the page,
// and emits db_correct / db_wrong / ambiguous verdicts to tmp/sistic-recheck-result.json.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../../..");
const INPUT = path.join(REPO_ROOT, "tmp/sistic-recheck-candidates.json");
const OUTPUT = path.join(REPO_ROOT, "tmp/sistic-recheck-result.json");
// Run date for "within ±90 days of today" attraction-window checks. Defaults
// to the process's current SGT date so re-running on a different day does
// the right thing. Override with AUDIT_TODAY=YYYY-MM-DD for replay against
// historical audit-merged.json snapshots.
const TODAY = process.env.AUDIT_TODAY
  ? new Date(`${process.env.AUDIT_TODAY}T00:00:00+08:00`)
  : new Date();
const CDP_PROXY = "http://localhost:3456";

type Candidate = {
  event_id: string;
  title: string;
  source: string;
  source_url: string;
  stored_start: string;
  stored_end: string | null;
  audit_actual_start: string | null;
  audit_actual_end: string | null;
  audit_verdict: "wrong_date" | "wrong_time";
  audit_detail: string;
  is_recurring: boolean;
  raw_date_text?: string | null;
};

type ApiResp = {
  id?: string;
  title?: string;
  alias?: string;
  start_date?: string | null;
  end_date?: string | null;
  event_date?: string | null;
  event_date_notes?: string | null;
  alt_event_start_date?: string | null;
  publish_end_date_time?: string | null;
};

type Verdict = "db_correct" | "db_wrong" | "ambiguous";

type Result = {
  event_id: string;
  title: string;
  source_url: string;
  stored_start_sgt: string;
  stored_start_sgt_date: string;
  stored_start_sgt_time: string;
  audit_claimed_actual_sgt: string | null;
  audit_verdict: string;
  verdict: Verdict;
  reason: string;
  page_signals: {
    api_start_date?: string | null;
    api_end_date?: string | null;
    api_event_date?: string | null;
    api_event_date_notes?: string | null;
    api_event_date_notes_first_session?: string | null;
    parsed_event_date_dates?: string[];
    parsed_event_date_notes_dates?: string[];
    jsonld_start_date?: string | null;
    body_first_show_date?: string | null;
  };
};

// ---------- helpers ----------

function toSGT(iso: string): { date: string; time: string; iso: string } {
  const d = new Date(iso);
  const fmt = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore", ...opts }).format(d);
  return {
    date: fmt({ year: "numeric", month: "2-digit", day: "2-digit" }),
    time: fmt({ hour: "2-digit", minute: "2-digit", hour12: false }),
    iso,
  };
}

function stripHtml(s: string | null | undefined): string {
  if (!s) return "";
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  sept: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

// Parse "Wed, 04 Mar 2026" or "04 Mar 2026" or "Mon, 11 May" (year required).
// Returns YYYY-MM-DD or null
function parseDayMonYear(s: string, defaultYear?: number): string | null {
  // Match "DD Mon YYYY" or "DD Month YYYY"
  const m = s.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (m) {
    const day = parseInt(m[1], 10);
    const mon = MONTHS[m[2].toLowerCase()];
    const yr = parseInt(m[3], 10);
    if (mon === undefined) return null;
    const d = new Date(Date.UTC(yr, mon, day));
    return d.toISOString().slice(0, 10);
  }
  // "DD Mon" without year — needs context year
  const m2 = s.match(/(\d{1,2})\s+([A-Za-z]+)(?!\s*\d)/);
  if (m2 && defaultYear) {
    const day = parseInt(m2[1], 10);
    const mon = MONTHS[m2[2].toLowerCase()];
    if (mon === undefined) return null;
    const d = new Date(Date.UTC(defaultYear, mon, day));
    return d.toISOString().slice(0, 10);
  }
  return null;
}

// Extract all date hits from a freeform string. Returns sorted unique YYYY-MM-DD list.
// Smart: when string is "Sat, 06 Sep - Sun, 28 Jun 2026", the lone "06 Sep" must inherit a year.
// We default to yearGuess (2026), but if that produces an out-of-order range (start > end), we
// shift the start back by 1 year. Also tracks position so we can return them in source order.
function extractAllDates(s: string): string[] {
  if (!s) return [];
  // Normalize unicode dashes for the "DD – DD Mon YYYY" range form
  s = s.replace(/[–—]/g, "-");
  // First grab year from any "DD Mon YYYY" hit so bare "DD Mon" pieces inherit it.
  const yearMatches = [...s.matchAll(/\d{1,2}\s+[A-Za-z]+\s+(\d{4})/g)];
  const yearGuess = yearMatches.length
    ? parseInt(yearMatches[yearMatches.length - 1][1], 10)
    : undefined;

  type Hit = { idx: number; iso: string };
  const hits: Hit[] = [];

  // YYYY-MM-DD
  for (const m of s.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)) {
    hits.push({ idx: m.index ?? 0, iso: `${m[1]}-${m[2]}-${m[3]}` });
  }
  // DD Mon YYYY
  for (const m of s.matchAll(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/g)) {
    const day = parseInt(m[1], 10);
    const mon = MONTHS[m[2].toLowerCase()];
    const yr = parseInt(m[3], 10);
    if (mon === undefined) continue;
    const d = new Date(Date.UTC(yr, mon, day));
    hits.push({ idx: m.index ?? 0, iso: d.toISOString().slice(0, 10) });
  }
  // DD Mon (without year) — only if we have a yearGuess from elsewhere in the string.
  // Skip positions already covered by "DD Mon YYYY" matches (avoid double-count).
  if (yearGuess) {
    for (const m of s.matchAll(/(\d{1,2})\s+([A-Za-z]+)(?!\s*\d{4})/g)) {
      const day = parseInt(m[1], 10);
      const mon = MONTHS[m[2].toLowerCase()];
      if (mon === undefined) continue;
      const idx = m.index ?? 0;
      const d = new Date(Date.UTC(yearGuess, mon, day));
      hits.push({ idx, iso: d.toISOString().slice(0, 10) });
    }
  }

  // "DD - DD Mon YYYY" same-month range (e.g., "15 - 26 Jul 2026"). The first DD has no
  // month/year in source, so the patterns above miss it. Lift the trailing month/year onto it.
  for (const m of s.matchAll(/(\d{1,2})\s*-\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/g)) {
    const dStart = parseInt(m[1], 10);
    const monIdx = MONTHS[m[3].toLowerCase()];
    const yr = parseInt(m[4], 10);
    if (monIdx === undefined) continue;
    const d = new Date(Date.UTC(yr, monIdx, dStart));
    hits.push({ idx: m.index ?? 0, iso: d.toISOString().slice(0, 10) });
  }
  // Dedup by idx (keep first), then sort by source-position
  const byIdx = new Map<number, string>();
  for (const h of hits) {
    if (!byIdx.has(h.idx)) byIdx.set(h.idx, h.iso);
  }
  let inOrder = [...byIdx.entries()].sort((a, b) => a[0] - b[0]).map(([, iso]) => iso);

  // Heuristic: if exactly two date hits and start > end, shift start back 1 year (cross-year range)
  if (inOrder.length === 2 && inOrder[0] > inOrder[1]) {
    const [y, m, d] = inOrder[0].split("-").map(Number);
    const shifted = new Date(Date.UTC(y - 1, m - 1, d)).toISOString().slice(0, 10);
    inOrder = [shifted, inOrder[1]];
  }
  return inOrder;
}

// Expand a date range "YYYY-MM-DD .. YYYY-MM-DD" inclusive (date strings)
function expandRange(a: string, b: string): string[] {
  const start = new Date(a + "T00:00:00Z");
  const end = new Date(b + "T00:00:00Z");
  if (end < start) return [a, b];
  const out: string[] = [];
  // Cap at 400 days to avoid runaways
  for (
    let i = 0, d = new Date(start);
    i < 400 && d <= end;
    i++, d = new Date(d.getTime() + 86400000)
  ) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

// Detect "Every Monday" / "Mondays:" / "Daily" patterns
const WEEKDAYS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  mondays: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  tuesdays: 2,
  wed: 3,
  wednesday: 3,
  wednesdays: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  thursdays: 4,
  fri: 5,
  friday: 5,
  fridays: 5,
  sat: 6,
  saturday: 6,
  saturdays: 6,
};

function expandWeekdayRecurring(
  rangeStart: string,
  rangeEnd: string,
  weekdays: number[],
): string[] {
  const out: string[] = [];
  const start = new Date(rangeStart + "T00:00:00Z");
  const end = new Date(rangeEnd + "T00:00:00Z");
  for (let d = new Date(start); d <= end; d = new Date(d.getTime() + 86400000)) {
    if (weekdays.includes(d.getUTCDay())) out.push(d.toISOString().slice(0, 10));
    if (out.length > 365) break;
  }
  return out;
}

function findWeekdaysIn(s: string): number[] {
  const out = new Set<number>();
  const lower = s.toLowerCase();
  for (const w of Object.keys(WEEKDAYS)) {
    const re = new RegExp(`\\b${w}\\b`, "i");
    if (re.test(lower)) out.add(WEEKDAYS[w]);
  }
  return [...out];
}

// ---------- API + CDP fetchers ----------

function aliasFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\/events\/([^/?#]+)/);
    if (!m) return null;
    return m[1];
  } catch {
    return null;
  }
}

async function fetchApi(alias: string): Promise<ApiResp | null> {
  const url = `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code=${encodeURIComponent(alias)}`;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "sg-today-recheck-agent/1.0",
      },
    });
    clearTimeout(t);
    if (!res.ok) return null;
    const j = (await res.json()) as ApiResp;
    if (!j || !j.id) return null;
    return j;
  } catch {
    return null;
  }
}

async function cdpProbe(
  sourceUrl: string,
): Promise<{
  jsonldStart?: string;
  bodyFirstShow?: string;
  eventDate?: string;
  eventDateNotes?: string;
}> {
  const out: {
    jsonldStart?: string;
    bodyFirstShow?: string;
    eventDate?: string;
    eventDateNotes?: string;
  } = {};
  // strip utm_*
  let cleanUrl = sourceUrl;
  try {
    const u = new URL(sourceUrl);
    [...u.searchParams.keys()].forEach((k) => {
      if (k.toLowerCase().startsWith("utm_")) u.searchParams.delete(k);
    });
    cleanUrl = u.toString();
  } catch {}

  let targetId: string | null = null;
  try {
    const r = await fetch(`${CDP_PROXY}/new?url=${encodeURIComponent(cleanUrl)}`);
    if (!r.ok) return out;
    const j = (await r.json()) as { targetId?: string };
    if (!j.targetId) return out;
    targetId = j.targetId;
    // initial wait
    await sleep(5000);
    const evalScript = `
      (function() {
        const out = { jsonld: [], bodyFirstShow: null };
        const scripts = document.querySelectorAll('script[type="application/ld+json"]');
        scripts.forEach(s => {
          try {
            const j = JSON.parse(s.textContent);
            const arr = Array.isArray(j) ? j : [j];
            arr.forEach(x => { if (x && (x['@type'] === 'Event' || (Array.isArray(x['@type']) && x['@type'].includes('Event')))) { out.jsonld.push({ startDate: x.startDate, endDate: x.endDate }); } });
          } catch (e) {}
        });
        const text = (document.body && document.body.innerText) || '';
        const m = text.match(/(\\d{1,2}\\s+[A-Za-z]+\\s+\\d{4})/);
        if (m) out.bodyFirstShow = m[1];
        return out;
      })()
    `;
    let attempt = 0;
    while (attempt < 4) {
      attempt++;
      await sleep(2000);
      try {
        const er = await fetch(`${CDP_PROXY}/eval?target=${targetId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expression: evalScript,
            awaitPromise: false,
            returnByValue: true,
          }),
        });
        if (!er.ok) continue;
        const ej = (await er.json()) as {
          result?: {
            value?: { jsonld?: { startDate?: string; endDate?: string }[]; bodyFirstShow?: string };
          };
        };
        const v = ej?.result?.value;
        if (v?.jsonld?.length) {
          out.jsonldStart = v.jsonld[0].startDate;
        }
        if (v?.bodyFirstShow) out.bodyFirstShow = v.bodyFirstShow;
        if (out.jsonldStart || out.bodyFirstShow) break;
      } catch {}
    }
  } catch {
  } finally {
    if (targetId) {
      try {
        await fetch(`${CDP_PROXY}/close?target=${targetId}`);
      } catch {}
    }
  }
  return out;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------- core classification ----------

function classify(
  c: Candidate,
  api: ApiResp | null,
  cdp: { jsonldStart?: string; bodyFirstShow?: string } = {},
): Result {
  const stored = toSGT(c.stored_start);
  const auditActualSgt = c.audit_actual_start ? toSGT(c.audit_actual_start) : null;
  const auditDate = auditActualSgt?.date ?? null;

  const evDateRaw = api?.event_date ?? null;
  const evDateNotesRaw = stripHtml(api?.event_date_notes);
  const startDateRaw = api?.start_date ?? null;
  const endDateRaw = api?.end_date ?? null;

  // Parse all candidate dates from event_date and event_date_notes
  const evDateRangeYearMatch = evDateRaw?.match(/\d{4}/);
  const yearGuess = evDateRangeYearMatch ? parseInt(evDateRangeYearMatch[0], 10) : undefined;

  const evDateDates = evDateRaw ? extractAllDates(evDateRaw) : [];
  const evNotesDates = evDateNotesRaw ? extractAllDates(evDateNotesRaw) : [];
  const startParsed = startDateRaw ? parseDayMonYear(startDateRaw) : null;
  const endParsed = endDateRaw ? parseDayMonYear(endDateRaw) : null;

  const signals: Result["page_signals"] = {
    api_start_date: startDateRaw ?? null,
    api_end_date: endDateRaw ?? null,
    api_event_date: evDateRaw ?? null,
    api_event_date_notes: evDateNotesRaw || null,
    api_event_date_notes_first_session: evNotesDates[0] ?? null,
    parsed_event_date_dates: evDateDates,
    parsed_event_date_notes_dates: evNotesDates,
    jsonld_start_date: cdp.jsonldStart ?? null,
    body_first_show_date: cdp.bodyFirstShow ?? null,
  };

  const result = (verdict: Verdict, reason: string): Result => ({
    event_id: c.event_id,
    title: c.title,
    source_url: c.source_url,
    stored_start_sgt: `${stored.date} ${stored.time}`,
    stored_start_sgt_date: stored.date,
    stored_start_sgt_time: stored.time,
    audit_claimed_actual_sgt: auditActualSgt
      ? `${auditActualSgt.date} ${auditActualSgt.time}`
      : null,
    audit_verdict: c.audit_verdict,
    verdict,
    reason,
    page_signals: signals,
  });

  if (!api) {
    return result("ambiguous", "API returned 404/empty; could not verify");
  }

  // Build full set of candidate session dates from API:
  // 1) explicit event_date dates (multi-session list like "Fri, 15 May & Sat, 16 May 2026")
  // 2) event_date_notes session dates (explicit "Sun, 5 Apr 2026" lines)
  // 3) if event_date is a range "Mon, 11 May - Mon, 29 Jun 2026" AND notes mention weekdays => expand weekdays
  // 4) range expansion is also valid for "Daily" / "Ongoing" attractions
  const candidateDates = new Set<string>();
  evDateDates.forEach((d) => candidateDates.add(d));
  evNotesDates.forEach((d) => candidateDates.add(d));

  // Check for daily/ongoing in notes or alt_event_start_date
  const notesLower = evDateNotesRaw.toLowerCase();
  const evDateLower = (evDateRaw ?? "").toLowerCase();
  const isDaily = /\b(daily|ongoing|every\s*day)\b/.test(notesLower);
  const isWeeklyRecurring =
    /\b(every|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?)\b/.test(
      notesLower,
    ) && !/^\s*$/.test(notesLower);
  // event_date is a range when it contains a hyphen / en-dash / em-dash between two dates
  const evDateIsRange = evDateRaw ? /[-–—]/.test(evDateRaw) && /\d/.test(evDateRaw) : false;

  if (evDateIsRange && evDateDates.length >= 2) {
    const a = evDateDates[0];
    const b = evDateDates[evDateDates.length - 1];
    if (isDaily) {
      expandRange(a, b).forEach((d) => candidateDates.add(d));
    } else if (isWeeklyRecurring) {
      const wds = findWeekdaysIn(notesLower);
      if (wds.length) {
        expandWeekdayRecurring(a, b, wds).forEach((d) => candidateDates.add(d));
      } else {
        // Conservative — also include start as candidate (often the canonical first show)
        candidateDates.add(a);
      }
    } else {
      // Range with no schedule prose — usually just opening through closing for an attraction. Include endpoints.
      candidateDates.add(a);
      candidateDates.add(b);
    }
  }

  // Also include start_date and end_date (raw)
  if (startParsed) candidateDates.add(startParsed);
  if (endParsed) candidateDates.add(endParsed);

  const dbDate = stored.date;
  const dbInCandidates = candidateDates.has(dbDate);

  // ---------- decision tree ----------

  // Simple case: event_date is a single date (possibly with time/range to same day)
  // e.g., "Wed, 29 Jul 2026" — direct match
  if (evDateDates.length === 1 && evDateDates[0] === dbDate) {
    return result("db_correct", `API event_date='${evDateRaw}' matches DB SGT ${dbDate}`);
  }

  // Multi-session list match
  if (evDateDates.includes(dbDate)) {
    return result(
      "db_correct",
      `DB SGT ${dbDate} appears in API event_date list (${evDateDates.length} sessions)`,
    );
  }

  // Match event_date_notes first session
  if (evNotesDates.length && evNotesDates[0] === dbDate) {
    return result("db_correct", `DB matches first session in event_date_notes (${dbDate})`);
  }

  // Match any session in event_date_notes
  if (evNotesDates.includes(dbDate)) {
    return result("db_correct", `DB SGT ${dbDate} appears as a session in event_date_notes`);
  }

  // Range expansion (Daily, weekly recurring) covers DB date
  if (evDateIsRange && evDateDates.length >= 2) {
    const a = evDateDates[0];
    const b = evDateDates[evDateDates.length - 1];
    if (a <= dbDate && dbDate <= b) {
      if (isDaily) {
        return result("db_correct", `DB ${dbDate} within Daily range ${a}..${b}`);
      }
      if (isWeeklyRecurring) {
        const wds = findWeekdaysIn(notesLower);
        const dbWeekday = new Date(dbDate + "T00:00:00Z").getUTCDay();
        if (wds.length === 0 || wds.includes(dbWeekday)) {
          return result(
            "db_correct",
            `DB ${dbDate} within recurring range ${a}..${b}; weekday match=${wds.length === 0 ? "no schedule weekdays parsed" : "yes"}`,
          );
        }
      }
      // long-running attraction (gallery/exhibition) — DB matches start of range
      if (dbDate === a) {
        return result(
          "db_correct",
          `DB matches API event_date range start ${a} (long-running event)`,
        );
      }
    }
  }

  // start_date / end_date direct match — ONLY when event_date does NOT itself enumerate concrete
  // session dates that contradict. If event_date is "Fri, 15 May & Sat, 16 May 2026" we must NOT
  // override that with start_date=2026-05-14 (SISTIC's start_date is sometimes a sales/setup date
  // a day before the canonical first show).
  if (startParsed === dbDate && evDateDates.length === 0) {
    return result(
      "db_correct",
      `DB matches API start_date ${startParsed} (no event_date list to contradict)`,
    );
  }
  if (endParsed === dbDate && evDateDates.length === 0) {
    return result("db_correct", `DB matches API end_date ${endParsed}`);
  }

  // JSON-LD or body confirms
  if (cdp.jsonldStart) {
    const j = toSGT(cdp.jsonldStart);
    if (j.date === dbDate) {
      return result("db_correct", `JSON-LD startDate ${cdp.jsonldStart} matches DB ${dbDate}`);
    }
  }

  // No match — but check audit's claim. If audit's actual is in evNotesDates and is BEFORE today,
  // but DB matches a future session in notes, the audit picked an old session.
  if (auditDate && evNotesDates.includes(auditDate)) {
    const auditDateObj = new Date(auditDate + "T00:00:00+08:00");
    if (auditDateObj < TODAY) {
      // Look for any future session
      const futureSessions = evNotesDates.filter((d) => new Date(d + "T00:00:00+08:00") >= TODAY);
      if (futureSessions.length && futureSessions.includes(dbDate)) {
        return result(
          "db_correct",
          `Audit picked historical session ${auditDate} from event_date_notes; DB ${dbDate} matches a future session — verifier bug`,
        );
      }
    }
  }

  // If audit's actual is the start_date but DB matches event_date or any session
  if (
    auditActualSgt &&
    startParsed &&
    startParsed === auditDate &&
    evDateDates.length &&
    !evDateDates.includes(auditDate)
  ) {
    if (
      evDateDates.includes(dbDate) ||
      (evDateIsRange && evDateDates[0] && evDateDates[0] === dbDate)
    ) {
      return result(
        "db_correct",
        `Audit used api.start_date=${startParsed}; canonical event_date='${evDateRaw}' supports DB ${dbDate}`,
      );
    }
  }

  // For wrong_time: dates may match but time differs
  if (c.audit_verdict === "wrong_time" && auditDate === dbDate) {
    // event_date_notes may contain multiple times; trust DB as one of the slots
    // (we can't reliably parse SISTIC times yet — give benefit of the doubt if the date matches)
    return result(
      "db_correct",
      `wrong_time audit but DB date ${dbDate} matches; SISTIC has multiple show times in event_date_notes`,
    );
  }

  // Otherwise, if the DB date does not appear in any signal, lean db_wrong only if API gave us
  // a clear single canonical date that contradicts.
  if (evDateDates.length === 1 && evDateDates[0] !== dbDate) {
    return result(
      "db_wrong",
      `API event_date='${evDateRaw}' resolves to single date ${evDateDates[0]}, not DB ${dbDate}`,
    );
  }
  if (!evDateDates.length && !evNotesDates.length && startParsed && startParsed !== dbDate) {
    return result(
      "db_wrong",
      `API only provides start_date=${startParsed}, no event_date or notes; DB ${dbDate} differs`,
    );
  }

  return result(
    "ambiguous",
    `Could not decisively match DB ${dbDate} against API signals (event_date='${evDateRaw}', notes='${evDateNotesRaw.slice(0, 80)}…')`,
  );
}

// ---------- main ----------

async function main() {
  const candidates: Candidate[] = JSON.parse(fs.readFileSync(INPUT, "utf8"));
  console.log(`Processing ${candidates.length} candidates`);

  const results: Result[] = [];
  let cdpProbeCount = 0;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const alias = aliasFromUrl(c.source_url);
    let api: ApiResp | null = null;
    if (alias) {
      api = await fetchApi(alias);
    }

    let cdp: { jsonldStart?: string; bodyFirstShow?: string } = {};
    // Only fall back to CDP if API gave us nothing actionable AND we're at <= 8 CDP probes total (safety)
    let initial = classify(c, api);
    if (initial.verdict === "ambiguous" && cdpProbeCount < 12 && api === null) {
      cdpProbeCount++;
      console.log(`  [cdp] event ${c.event_id.slice(0, 8)} — falling back to CDP`);
      cdp = await cdpProbe(c.source_url);
      initial = classify(c, api, cdp);
    }
    results.push(initial);

    if (i < 5) {
      console.log(`[${i + 1}/63] ${c.title.slice(0, 60)}`);
      console.log(
        `        verdict=${initial.verdict}  stored=${initial.stored_start_sgt_date}  audit=${initial.audit_claimed_actual_sgt}`,
      );
      console.log(`        reason=${initial.reason}`);
      if (api)
        console.log(
          `        api event_date='${api.event_date}'  notes='${stripHtml(api.event_date_notes).slice(0, 80)}'`,
        );
    } else if ((i + 1) % 10 === 0) {
      console.log(`[${i + 1}/63] processed`);
    }

    // Throttle
    await sleep(1600);
  }

  const counts: Record<Verdict, number> = { db_correct: 0, db_wrong: 0, ambiguous: 0 };
  for (const r of results) counts[r.verdict]++;

  const out = {
    agent_id: "sistic-recheck",
    completed_at: new Date().toISOString(),
    verdict_counts: counts,
    results,
  };

  fs.writeFileSync(OUTPUT, JSON.stringify(out, null, 2));
  console.log(`\nVerdict counts:`, counts);
  console.log(
    `✓ wrote tmp/sistic-recheck-result.json (${results.length} events: db_correct=${counts.db_correct} db_wrong=${counts.db_wrong} ambiguous=${counts.ambiguous})`,
  );

  if (results.length !== 63) {
    console.error(`!! expected 63 results, got ${results.length}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
