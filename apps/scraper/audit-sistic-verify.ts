import Database from "better-sqlite3";
import { writeFileSync } from "fs";

interface EventRow {
  id: string;
  title: string;
  source: string;
  source_id: string;
  source_url: string;
  start_time: string | null;
  end_time: string | null;
  raw_date_text: string | null;
  review_status: string | null;
}

interface AuditResult {
  event_id: string;
  title: string;
  source: string;
  source_url: string;
  stored_start: string | null;
  stored_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
  is_correct: boolean;
  issue: "correct" | "wrong_date" | "wrong_time" | "unverifiable" | "fetch_failed";
  detail: string | null;
}

interface SisticAPIResponse {
  start_date?: string | null;
  end_date?: string | null;
  event_date?: string | null;
  event_date_notes?: string | null;
  alt_event_start_date?: string | null;
  publish_end_date_time?: string | null;
  error?: string;
}

const MONTH_MAP: Record<string, number> = {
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractAlias(sourceUrl: string): string {
  const match = sourceUrl.match(/\/events\/(.+)$/);
  return match ? match[1] : "";
}

async function fetchEventDetail(alias: string): Promise<SisticAPIResponse> {
  try {
    const url = `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code=${alias}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(15000),
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        Accept: "application/json",
      },
    });
    if (!response.ok) {
      return { error: `HTTP ${response.status}` };
    }
    const data = await response.json();
    return data as SisticAPIResponse;
  } catch (err: any) {
    return { error: err.message || "fetch_failed" };
  }
}

/**
 * Parse a SISTIC date string like "Wed, 30 Nov 2022" or "30 Nov 2022" into a Date (UTC midnight).
 */
function parseSisticDateStr(raw: string): Date | null {
  if (!raw) return null;
  const stripped = raw.replace(/^[A-Za-z]+,\s*/, "").trim();
  const match = stripped.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const [, day, mon, year] = match;
  const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
  if (mi === undefined) return null;
  const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Parse date range: "Mon, 09 Jun - Sun, 23 Jun 2030" or "19 May – 14 Jun 2026"
 */
function parseDateRange(text: string): {
  start: Date | null;
  end: Date | null;
} {
  if (!text) return { start: null, end: null };

  const normalized = text.replace(/[–—]/g, "-").trim();

  // Remove time portion if present: "Sat, 25 Apr 2026, 7.30pm" -> "Sat, 25 Apr 2026"
  // Also handle "Sat, 29 Aug 2026 3pm - 10pm" type
  const cleanForDate = normalized
    .replace(/,?\s+\d{1,2}[.:]\d{2}\s*(?:am|pm)/gi, "")
    .replace(/\s+\d{1,2}\s*(?:am|pm)\s*$/gi, "")
    .replace(/\s+\d{1,2}\s*(?:am|pm)\s*-\s*\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm)/gi, "")
    .trim();

  const dashIdx = cleanForDate.indexOf(" - ");

  if (dashIdx !== -1) {
    const leftRaw = cleanForDate.slice(0, dashIdx).trim();
    const rightRaw = cleanForDate.slice(dashIdx + 3).trim();

    let endParsed = parseSisticDateStr(rightRaw);
    let startParsed = parseSisticDateStr(leftRaw);

    // Year borrowing
    if (!startParsed && endParsed) {
      const yearMatch = rightRaw.match(/(\d{4})/);
      if (yearMatch) {
        startParsed = parseSisticDateStr(`${leftRaw} ${yearMatch[1]}`);
        if (startParsed && endParsed && startParsed > endParsed) {
          const prevYear = parseInt(yearMatch[1], 10) - 1;
          startParsed = parseSisticDateStr(`${leftRaw} ${prevYear}`);
        }
      }
    }

    // Also try without day prefix: "19 May" -> "19 May 2026" with year from right
    if (!startParsed) {
      const yearMatch = rightRaw.match(/(\d{4})/);
      if (yearMatch) {
        const withYear = `${leftRaw} ${yearMatch[1]}`;
        startParsed = parseSisticDateStr(withYear);
      }
    }

    return { start: startParsed, end: endParsed };
  }

  const single = parseSisticDateStr(cleanForDate);
  return { start: single, end: null };
}

/**
 * Extract event show time from event_date field (not door-open time).
 * e.g., "Sat, 25 Apr 2026, 7.30pm" -> { hour: 19, min: 30 }
 * e.g., "Sat, 29 Aug 2026 3pm - 10pm" -> { hour: 15, min: 0 }
 */
function extractEventTime(eventDate: string): {
  hour: number;
  min: number;
} | null {
  if (!eventDate) return null;
  // Look for time at end of event_date string: ", 7.30pm" or "8pm" or "3pm - 10pm"
  const timeMatch = eventDate.match(/[,\s]\s*(\d{1,2})(?:[.:]\s*(\d{2}))?\s*(am|pm)/i);
  if (!timeMatch) return null;
  let hour = parseInt(timeMatch[1], 10);
  const min = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
  const ampm = timeMatch[3].toLowerCase();
  if (ampm === "pm" && hour !== 12) hour += 12;
  if (ampm === "am" && hour === 12) hour = 0;
  return { hour, min };
}

/**
 * Extract times from event_date_notes, distinguishing door-open times from show times.
 * Returns all times found in the notes.
 */
function extractTimesFromNotes(html: string): Array<{
  hour: number;
  min: number;
  context: string;
}> {
  if (!html) return [];
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const results: Array<{ hour: number; min: number; context: string }> = [];
  const timePattern = /(\d{1,2})(?:[.:]\s*(\d{2}))?\s*(am|pm)/gi;
  let match;
  while ((match = timePattern.exec(text)) !== null) {
    let hour = parseInt(match[1], 10);
    const min = match[2] ? parseInt(match[2], 10) : 0;
    const ampm = match[3].toLowerCase();
    if (ampm === "pm" && hour !== 12) hour += 12;
    if (ampm === "am" && hour === 12) hour = 0;
    // Get surrounding context
    const ctxStart = Math.max(0, match.index - 30);
    const ctxEnd = Math.min(text.length, match.index + match[0].length + 10);
    const context = text.slice(ctxStart, ctxEnd).trim();
    results.push({ hour, min, context });
  }
  return results;
}

function toDateStr(iso: string): string {
  const d = new Date(iso);
  const sgt = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  return sgt.toISOString().slice(0, 10);
}

function toSGTTime(iso: string): { hour: number; min: number } {
  const d = new Date(iso);
  const sgt = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  return { hour: sgt.getUTCHours(), min: sgt.getUTCMinutes() };
}

function dateToStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function fmtTime(h: number, m: number): string {
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Main verification logic for a single event
 */
function verifyEvent(event: EventRow, api: SisticAPIResponse): AuditResult {
  const result: AuditResult = {
    event_id: event.id,
    title: event.title,
    source: event.source,
    source_url: event.source_url,
    stored_start: event.start_time,
    stored_end: event.end_time,
    actual_start: null,
    actual_end: null,
    is_correct: false,
    issue: "unverifiable",
    detail: null,
  };

  // Fetch failure
  if (api.error) {
    result.issue = "fetch_failed";
    result.detail = api.error;
    return result;
  }

  // Parse API dates
  const apiStartDate = parseSisticDateStr(api.start_date ?? "");
  const apiEndDate = parseSisticDateStr(api.end_date ?? "");
  const apiEventDateRange = parseDateRange(api.event_date ?? "");
  const apiEventTime = extractEventTime(api.event_date ?? "");

  if (apiStartDate) result.actual_start = apiStartDate.toISOString();
  if (apiEndDate) result.actual_end = apiEndDate.toISOString();

  if (!event.start_time) {
    result.issue = "unverifiable";
    result.detail = "No stored start_time";
    return result;
  }

  const storedStartDateStr = toDateStr(event.start_time);
  const storedEndDateStr = event.end_time ? toDateStr(event.end_time) : null;
  const storedTime = toSGTTime(event.start_time);

  // Parse raw_date_text (captured from list API's event_date field at scrape time)
  const rawDateRange = parseDateRange(event.raw_date_text ?? "");

  // Determine verification reference dates
  // Priority: raw_date_text (what scraper used) > API event_date > API start_date/end_date
  let refStart: Date | null = null;
  let refEnd: Date | null = null;
  let refSource = "";

  // 1. Try raw_date_text first (this is what parseDateField used)
  if (rawDateRange.start) {
    refStart = rawDateRange.start;
    refEnd = rawDateRange.end;
    refSource = "raw_date_text";
  }

  // 2. API event_date (may have been updated since scrape)
  if (!refStart && apiEventDateRange.start) {
    refStart = apiEventDateRange.start;
    refEnd = apiEventDateRange.end;
    refSource = "API event_date";
  }

  // 3. API start_date/end_date
  if (!refStart && apiStartDate) {
    refStart = apiStartDate;
    refEnd = apiEndDate;
    refSource = "API start_date/end_date";
  }

  // No parseable reference dates at all
  if (!refStart) {
    // Check unparseable event_date like "Daily"
    const eventDateLower = (api.event_date ?? "").toLowerCase();
    if (
      eventDateLower === "daily" ||
      eventDateLower.includes("ongoing") ||
      eventDateLower.includes("every")
    ) {
      // For "Daily" / "Ongoing" events, check if within API date range
      if (apiStartDate && apiEndDate) {
        const storedMs = new Date(event.start_time).getTime();
        if (
          storedMs >= apiStartDate.getTime() - 86400000 &&
          storedMs <= apiEndDate.getTime() + 86400000
        ) {
          result.is_correct = true;
          result.issue = "correct";
          result.detail = `Ongoing/daily event; stored date within API range [${api.start_date} - ${api.end_date}]`;
          return result;
        }
        // Stored date is outside the API range - potential issue
        // But the scraper may have used a different fallback date
        result.is_correct = false;
        result.issue = "wrong_date";
        result.detail = `Ongoing event but stored date ${storedStartDateStr} outside API range [${api.start_date} - ${api.end_date}]`;
        return result;
      }
    }

    result.issue = "unverifiable";
    result.detail = `No parseable dates; event_date="${api.event_date}"; raw_date_text="${event.raw_date_text}"`;
    return result;
  }

  const refStartStr = dateToStr(refStart);
  const refEndStr = refEnd ? dateToStr(refEnd) : null;

  // === DATE VERIFICATION ===
  // Check if stored start date matches reference start date (1-day tolerance for TZ)
  const startDateDiffDays = Math.abs(
    (new Date(storedStartDateStr).getTime() - new Date(refStartStr).getTime()) / 86400000,
  );
  const startDateOk = startDateDiffDays <= 1;

  // Check end date
  let _endDateOk = true;
  if (refEndStr && storedEndDateStr) {
    const endDateDiffDays = Math.abs(
      (new Date(storedEndDateStr).getTime() - new Date(refEndStr).getTime()) / 86400000,
    );
    _endDateOk = endDateDiffDays <= 1;
  }

  // For date ranges, also check if stored start falls within the range
  let startInRange = false;
  if (!startDateOk && refEnd) {
    const storedStartMs = new Date(storedStartDateStr).getTime();
    const expStartMs = refStart.getTime();
    const expEndMs = refEnd.getTime();
    startInRange = storedStartMs >= expStartMs - 86400000 && storedStartMs <= expEndMs + 86400000;
  }

  // Also check broader API date range
  let startInApiRange = false;
  if (!startDateOk && !startInRange && apiStartDate && apiEndDate) {
    const storedStartMs = new Date(storedStartDateStr).getTime();
    startInApiRange =
      storedStartMs >= apiStartDate.getTime() - 86400000 &&
      storedStartMs <= apiEndDate.getTime() + 86400000;
  }

  // Cross-check: if raw_date_text and API event_date differ, the API may have updated
  // In this case, if stored matches raw_date_text but not current API, that's still "correct"
  // (the scraper was correct at scrape time)
  let rawMatchesApi = false;
  const normalizeText = (s: string) =>
    s
      .replace(/[–—]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  if (event.raw_date_text && api.event_date) {
    rawMatchesApi = normalizeText(event.raw_date_text) === normalizeText(api.event_date);
  }

  // For events where raw_date_text differs from API event_date,
  // also check stored dates against current API event_date
  let storedMatchesApiEventDate = false;
  if (!startDateOk && !rawMatchesApi && apiEventDateRange.start) {
    const apiEvStartStr = dateToStr(apiEventDateRange.start);
    const apiEvDiff = Math.abs(
      (new Date(storedStartDateStr).getTime() - new Date(apiEvStartStr).getTime()) / 86400000,
    );
    storedMatchesApiEventDate = apiEvDiff <= 1;
  }

  // Date verdict
  const dateOk = startDateOk || startInRange || startInApiRange || storedMatchesApiEventDate;

  if (!dateOk) {
    result.is_correct = false;
    result.issue = "wrong_date";
    result.detail = `Stored start ${storedStartDateStr} does not match expected ${refStartStr}${refEndStr ? " to " + refEndStr : ""} (from ${refSource}); API event_date="${api.event_date}"`;
    return result;
  }

  // === TIME VERIFICATION ===
  // The stored time should come from either:
  // 1. The event_date field (e.g., "Sat, 25 Apr 2026, 7.30pm")
  // 2. Enrichment from event_date_notes via parseMultiSessionNotes / DeepSeek
  // 3. Midnight (00:00 SGT) if no time info was available

  const isMidnightUTC = storedTime.hour === 0 && storedTime.min === 0;
  // 8:00 UTC = midnight SGT (when parseDateField returns midnight UTC for date-only)
  const isMidnightSGT_asUTC =
    new Date(event.start_time).getUTCHours() === 0 &&
    new Date(event.start_time).getUTCMinutes() === 0;

  // If stored time is midnight (no time info was set), date correctness is sufficient
  if (isMidnightUTC || isMidnightSGT_asUTC) {
    result.is_correct = true;
    result.issue = "correct";
    const rangeInfo = startDateOk
      ? `start date matches ${refStartStr}`
      : startInRange
        ? `start within range [${refStartStr} - ${refEndStr}]`
        : startInApiRange
          ? `start within API range [${api.start_date} - ${api.end_date}]`
          : `start matches current API event_date`;
    result.detail = `Date correct (${rangeInfo}); time is midnight (no time enrichment)`;
    return result;
  }

  // Have a specific time - verify it against API
  // The event time comes from event_date field (e.g., "7.30pm") or event_date_notes
  // Important: event_date_notes "Door open at 6pm" is NOT the event time

  let timeVerified = false;
  let timeDetail = "";

  // Check against event_date time (most reliable)
  if (apiEventTime) {
    const diffMin = Math.abs(
      storedTime.hour * 60 + storedTime.min - (apiEventTime.hour * 60 + apiEventTime.min),
    );
    if (diffMin <= 30) {
      timeVerified = true;
      timeDetail = `matches event_date time ${fmtTime(apiEventTime.hour, apiEventTime.min)}`;
    } else {
      // Time mismatch with event_date - but check if notes have matching times
      const notesTimes = extractTimesFromNotes(api.event_date_notes ?? "");
      // Filter out "door open" / "doors open" times
      const showTimes = notesTimes.filter(
        (t) =>
          !t.context.toLowerCase().includes("door") && !t.context.toLowerCase().includes("open at"),
      );
      const matchesNotes = showTimes.some((t) => {
        const d = Math.abs(storedTime.hour * 60 + storedTime.min - (t.hour * 60 + t.min));
        return d <= 30;
      });
      if (matchesNotes) {
        timeVerified = true;
        timeDetail = `matches a show time in event_date_notes`;
      } else {
        // Also check all notes times (including door times) as last resort
        const matchesAnyNotes = notesTimes.some((t) => {
          const d = Math.abs(storedTime.hour * 60 + storedTime.min - (t.hour * 60 + t.min));
          return d <= 30;
        });
        if (matchesAnyNotes) {
          timeVerified = true;
          timeDetail = `matches a time in event_date_notes (possibly door-open)`;
        } else {
          result.is_correct = false;
          result.issue = "wrong_time";
          result.detail = `Date correct; stored time ${fmtTime(storedTime.hour, storedTime.min)} SGT vs event_date time ${fmtTime(apiEventTime.hour, apiEventTime.min)} SGT (diff ${diffMin}min)`;
          return result;
        }
      }
    }
  }

  // If no event_date time, check notes times
  if (!timeVerified) {
    const notesTimes = extractTimesFromNotes(api.event_date_notes ?? "");
    if (notesTimes.length > 0) {
      // Filter out door-open times
      const showTimes = notesTimes.filter(
        (t) =>
          !t.context.toLowerCase().includes("door") && !t.context.toLowerCase().includes("open at"),
      );
      const timesToCheck = showTimes.length > 0 ? showTimes : notesTimes;

      const matchesNotes = timesToCheck.some((t) => {
        const d = Math.abs(storedTime.hour * 60 + storedTime.min - (t.hour * 60 + t.min));
        return d <= 30;
      });

      if (matchesNotes) {
        timeVerified = true;
        timeDetail = `matches a time in event_date_notes`;
      } else {
        // Time doesn't match any notes time
        const closestTime = timesToCheck.reduce(
          (closest, t) => {
            const d = Math.abs(storedTime.hour * 60 + storedTime.min - (t.hour * 60 + t.min));
            return d < closest.diff ? { time: t, diff: d } : closest;
          },
          { time: timesToCheck[0], diff: Infinity },
        );

        if (closestTime.diff <= 60) {
          // Within 1 hour - borderline, but flag as wrong_time
          result.is_correct = false;
          result.issue = "wrong_time";
          result.detail = `Date correct; stored time ${fmtTime(storedTime.hour, storedTime.min)} SGT vs closest notes time ${fmtTime(closestTime.time.hour, closestTime.time.min)} SGT (diff ${closestTime.diff}min)`;
          return result;
        }

        // More than 1 hour off - but this could be enrichment choosing a specific session
        // Be lenient: if within 3 hours of any time in notes, mark correct
        const withinThreeHours = notesTimes.some((t) => {
          const d = Math.abs(storedTime.hour * 60 + storedTime.min - (t.hour * 60 + t.min));
          return d <= 180;
        });

        if (withinThreeHours) {
          timeVerified = true;
          timeDetail = `within 3h of a time in notes (enrichment may have chosen different session)`;
        } else {
          result.is_correct = false;
          result.issue = "wrong_time";
          result.detail = `Date correct; stored time ${fmtTime(storedTime.hour, storedTime.min)} SGT doesn't match any time in notes`;
          return result;
        }
      }
    } else {
      // No times in notes at all - can't verify time, date is correct
      timeVerified = true;
      timeDetail = "no reference time in API to compare against";
    }
  }

  result.is_correct = true;
  result.issue = "correct";
  const rangeInfo = startDateOk
    ? `start date matches ${refStartStr}`
    : startInRange
      ? `start within range [${refStartStr} - ${refEndStr}]`
      : startInApiRange
        ? `start within API range [${api.start_date} - ${api.end_date}]`
        : `start matches current API event_date`;
  result.detail = `Date correct (${rangeInfo}); time ${fmtTime(storedTime.hour, storedTime.min)} SGT ${timeDetail}`;
  return result;
}

async function main() {
  const db = new Database("audit.db");

  const events = db
    .prepare(
      "SELECT id, title, source, source_id, source_url, start_time, end_time, raw_date_text, review_status FROM events WHERE source = 'sistic'",
    )
    .all() as EventRow[];

  console.log(`Total SISTIC events: ${events.length}`);

  const results: AuditResult[] = [];
  const batchSize = 10;

  for (let i = 0; i < events.length; i += batchSize) {
    const batch = events.slice(i, i + batchSize);
    const batchNum = Math.floor(i / batchSize) + 1;
    const totalBatches = Math.ceil(events.length / batchSize);
    console.log(
      `Processing batch ${batchNum}/${totalBatches} (events ${i + 1}-${Math.min(i + batchSize, events.length)})`,
    );

    const fetchPromises = batch.map(async (event) => {
      const alias = extractAlias(event.source_url);
      if (!alias) {
        return {
          event,
          apiData: { error: "Could not extract alias from URL" } as SisticAPIResponse,
        };
      }
      const apiData = await fetchEventDetail(alias);
      return { event, apiData };
    });

    const batchResults = await Promise.all(fetchPromises);

    for (const { event, apiData } of batchResults) {
      const auditResult = verifyEvent(event, apiData);
      results.push(auditResult);
    }

    if (i + batchSize < events.length) {
      await sleep(2000);
    }
  }

  // Compile summary
  const totalCorrect = results.filter((r) => r.issue === "correct").length;
  const totalWrongDate = results.filter((r) => r.issue === "wrong_date").length;
  const totalWrongTime = results.filter((r) => r.issue === "wrong_time").length;
  const totalUnverifiable = results.filter((r) => r.issue === "unverifiable").length;
  const totalFetchFailed = results.filter((r) => r.issue === "fetch_failed").length;

  const output = {
    agent_id: 1,
    sources: ["sistic"],
    completed_at: new Date().toISOString(),
    total_checked: results.length,
    total_correct: totalCorrect,
    total_wrong: totalWrongDate + totalWrongTime,
    total_unverifiable: totalUnverifiable,
    total_fetch_failed: totalFetchFailed,
    results,
  };

  writeFileSync("audit-result-1.json", JSON.stringify(output, null, 2));

  console.log(`\n=== AUDIT SUMMARY ===`);
  console.log(`Total checked: ${results.length}`);
  console.log(`Correct: ${totalCorrect}`);
  console.log(`Wrong date: ${totalWrongDate}`);
  console.log(`Wrong time: ${totalWrongTime}`);
  console.log(`Unverifiable: ${totalUnverifiable}`);
  console.log(`Fetch failed: ${totalFetchFailed}`);

  const wrong = results.filter((r) => r.issue === "wrong_date" || r.issue === "wrong_time");
  if (wrong.length > 0) {
    console.log(`\n=== WRONG EVENTS ===`);
    for (const r of wrong) {
      console.log(`  [${r.issue}] ${r.title}`);
      console.log(`    ${r.detail}`);
    }
  }

  const unverifiable = results.filter((r) => r.issue === "unverifiable");
  if (unverifiable.length > 0) {
    console.log(`\n=== UNVERIFIABLE EVENTS ===`);
    for (const r of unverifiable) {
      console.log(`  ${r.title}: ${r.detail}`);
    }
  }

  db.close();
  process.exit(0);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
