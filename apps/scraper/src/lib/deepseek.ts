import type { DeepSeekResponse } from "@sg-today/types";
import { recordDateCall } from "./deepseek-stats.js";

const DEEPSEEK_API_URL = "https://api.deepseek.com/chat/completions";

const SYSTEM_PROMPT =
  "You are a date/time parser for Singapore events. Return JSON only, no markdown fences.";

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
