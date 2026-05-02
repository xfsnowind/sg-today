import type { DeepSeekResponse } from "@sg-today/types";
import { recordDateCall } from "./deepseek-stats.js";

const DEEPSEEK_API_URL = "https://api.deepseek.com/chat/completions";

const SYSTEM_PROMPT =
  "You are a date/time parser for Singapore events. Return JSON only, no markdown fences.";

const PRICE_SYSTEM_PROMPT =
  "You are a price parser for Singapore event listings. Return JSON only, no markdown fences.";

function buildUserPrompt(source: string, rawText: string): string {
  const now = new Date().toLocaleString("en-SG", { timeZone: "Asia/Singapore" });
  return `INPUTS:
- Source: ${source}
- Raw text: "${rawText}"
- Current date/time: ${now} (Singapore Time, UTC+8)

TASK 1: Extract the next upcoming event session:
- start_date: YYYY-MM-DD (next session date, not series start)
- start_time: HH:MM (24-hour, SGT) or null if no time
- end_date: YYYY-MM-DD or null
- end_time: HH:MM (24-hour, SGT) or null

TASK 2: Is this format REUSABLE (consistent pattern other events would use) or ONE-OFF (arbitrary/vague)?

TASK 3: If reusable, generate a JavaScript function body that takes (text) and returns { start, end, date, endDate } where start/end are "HH:MM" and date/endDate are "YYYY-MM-DD". Also provide a regex to identify this format.

Return JSON:
{
  "extracted": { "start_date": "YYYY-MM-DD" or null, "start_time": "HH:MM" or null, "end_date": "YYYY-MM-DD" or null, "end_time": "HH:MM" or null },
  "is_reusable": true/false,
  "confidence": 0-100,
  "rule": { "pattern_name": "snake_case_name", "regex_pattern": "...", "extract_function": "...", "examples": ["..."] } or null
}`;
}

export async function callDeepSeek(
  source: string,
  rawText: string,
): Promise<DeepSeekResponse | null> {
  // Audit mode short-circuit. The audit pipeline runs against a frozen
  // snapshot of code + rules — letting DeepSeek learn new rules mid-run
  // would change the answer between scraper invocation and audit, making
  // the accuracy reading unreliable. Set SKIP_DEEPSEEK=1 in .env.audit.
  if (process.env.SKIP_DEEPSEEK === "1" || process.env.SKIP_DEEPSEEK === "true") {
    return null;
  }

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    console.warn("[deepseek] DEEPSEEK_API_KEY not set, skipping");
    return null;
  }

  // Audit-mode counter (no-op when not running under audit). Counted before
  // fetch so HTTP errors / timeouts still appear in the API quota tally.
  recordDateCall(source);

  try {
    const res = await fetch(DEEPSEEK_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "deepseek-v4-flash",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildUserPrompt(source, rawText) },
        ],
        temperature: 0.1,
        response_format: { type: "json_object" },
      }),
    });

    if (!res.ok) {
      console.error(`[deepseek] HTTP ${res.status}`);
      return null;
    }

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;

    return JSON.parse(content) as DeepSeekResponse;
  } catch (err) {
    console.error(`[deepseek] Error: ${err}`);
    return null;
  }
}

/**
 * Issue #6 — DeepSeek price extractor + pattern learner.
 *
 * Returns a parsed price plus an optional reusable rule. The returned
 * `rule` object is suitable for INSERT into price_patterns.
 *
 * Rule shape mirrors the date format flow: confidence, is_reusable,
 * extracted, and rule { pattern_name, regex_pattern, extract_function,
 * examples }.
 */
export interface DeepSeekPriceResponse {
  extracted: {
    min: number | null;
    max: number | null;
    currency: string | null;
    isFree: boolean;
  };
  is_reusable: boolean;
  confidence: number;
  rule: {
    pattern_name: string;
    regex_pattern: string;
    extract_function: string;
    examples: string[];
  } | null;
}

function buildPricePrompt(source: string, rawText: string): string {
  return `INPUTS:
- Source: ${source}
- Raw price prose: "${rawText.slice(0, 800)}"

TASK 1: Extract the event price:
- min: lowest numeric price seen (number, in source currency) or null if free
- max: highest numeric price seen (number) or null if free
- currency: ISO code like "SGD" / "USD" or null. Default "SGD" for SG sources.
- isFree: true ONLY if the prose explicitly says free admission / no charge / FOC.
  Otherwise false.

TASK 2: Is this price format REUSABLE (a pattern other event prose
on this source would share, e.g. "Tickets from $X to $Y") or ONE-OFF
(arbitrary copy)?

TASK 3: If reusable, generate a JavaScript function body that takes
\`(text)\` and returns \`{ min, max, currency, isFree? }\` or null. Also
provide a regex_pattern that quickly identifies this format.

Return JSON:
{
  "extracted": { "min": <number|null>, "max": <number|null>, "currency": "SGD"|null, "isFree": <bool> },
  "is_reusable": true/false,
  "confidence": 0-100,
  "rule": { "pattern_name": "snake_case", "regex_pattern": "...", "extract_function": "...", "examples": ["..."] } | null
}`;
}

export async function callDeepSeekPrice(
  source: string,
  rawText: string,
): Promise<DeepSeekPriceResponse | null> {
  if (process.env.SKIP_DEEPSEEK === "1" || process.env.SKIP_DEEPSEEK === "true") {
    return null;
  }
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    console.warn("[deepseek-price] DEEPSEEK_API_KEY not set, skipping");
    return null;
  }

  // Counter — same recordDateCall accumulator since the runtime cost is
  // identical to a date call. Distinguishing kinds for stats is a separate
  // issue (#9 — defer until that ships its purpose-tag refactor).
  recordDateCall(source);

  try {
    const res = await fetch(DEEPSEEK_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "deepseek-v4-flash",
        messages: [
          { role: "system", content: PRICE_SYSTEM_PROMPT },
          { role: "user", content: buildPricePrompt(source, rawText) },
        ],
        temperature: 0.1,
        response_format: { type: "json_object" },
      }),
    });

    if (!res.ok) {
      console.error(`[deepseek-price] HTTP ${res.status}`);
      return null;
    }

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;

    return JSON.parse(content) as DeepSeekPriceResponse;
  } catch (err) {
    console.error(`[deepseek-price] Error: ${err}`);
    return null;
  }
}
