/**
 * Smoke test for BigModel GLM-4.7-Flash (kept as a probe / re-test tool
 * after the 2026-05-05 step-1 swap was reverted to DeepSeek). Hits the
 * GLM endpoint directly — bypassing the production `callDeepSeek` path,
 * which is back on DeepSeek — so re-running this is the cheapest way to
 * check whether GLM has become a viable provider since:
 *   - 2026-05-05: GLM-4.7-Flash returned HTTP 429 / error 1305 (server
 *     overloaded), GLM-4.5-Flash worked but took 15–22s for simple
 *     prompts and timed out at 30s on the recurring-schedule prompt.
 *
 * Run:
 *   cd apps/scraper && pnpm tsx --env-file=../../.env scripts/smoke-glm.ts
 *
 * Requires GLM_API_KEY in .env. Set GLM_MODEL_OVERRIDE=glm-4.5-flash to
 * probe the older model when 4.7-flash is overloaded.
 *
 * Kept on purpose (owner decision, #705): nothing runs this file. It is for
 * whoever next considers moving the scraper from DeepSeek to GLM, to run once
 * by hand before touching the provider config. `GLM_API_URL` and `GLM_MODEL` in
 * `packages/types/src/llm-config.ts` stay for it, and nothing else reads them.
 */

import { GLM_API_URL, GLM_MODEL } from "@sg-today/types";

const TIMEOUT_MS = 60_000;

interface Sample {
  source: string;
  rawText: string;
  comment: string;
}

const SAMPLES: Sample[] = [
  {
    source: "sistic",
    rawText: "10 Apr 2026, 8pm",
    comment: "easy single date+time, should be high confidence + reusable rule",
  },
  {
    source: "onepa",
    rawText: "Every Saturday from 5 May 2026 to 26 Jul 2026, 10:00 AM - 12:00 PM",
    comment: "weekly recurring with an explicit window — should pick the next session",
  },
  {
    source: "esplanade",
    rawText: "Mon, 22 Dec 2026 - Thu, 30 Apr 2027 (closed Tuesdays)",
    comment: "long exhibition range, should yield start_date + end_date",
  },
];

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

interface ParsedResult {
  extracted?: {
    start_date: string | null;
    start_time: string | null;
    end_date: string | null;
    end_time: string | null;
  };
  is_reusable?: boolean;
  confidence?: number;
  rule?: { pattern_name: string; regex_pattern: string } | null;
}

async function callGlm(
  apiKey: string,
  model: string,
  source: string,
  rawText: string,
): Promise<ParsedResult | { errorBody: string; status: number } | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(GLM_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      // GLM-4.7-Flash is hybrid-thinking and defaults to thinking ON,
      // which makes a simple JSON-extraction prompt take 30s+. Disable
      // it so we measure realistic latency for our use case.
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildUserPrompt(source, rawText) },
        ],
        thinking: { type: "disabled" },
        temperature: 0.1,
        response_format: { type: "json_object" },
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const errorBody = await res.text();
      return { errorBody, status: res.status };
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;
    return JSON.parse(content) as ParsedResult;
  } finally {
    clearTimeout(t);
  }
}

async function main() {
  const apiKey = process.env.GLM_API_KEY;
  if (!apiKey) {
    console.error("[smoke-glm] GLM_API_KEY not set in .env — aborting.");
    process.exit(1);
  }

  const model = process.env.GLM_MODEL_OVERRIDE ?? GLM_MODEL;
  console.log(`=== GLM smoke test (${model}) ===\n`);

  for (const sample of SAMPLES) {
    console.log(`▸ source=${sample.source}`);
    console.log(`  raw="${sample.rawText}"`);
    console.log(`  ${sample.comment}`);
    const t0 = Date.now();
    let result;
    try {
      result = await callGlm(apiKey, model, sample.source, sample.rawText);
    } catch (err) {
      const e = err as Error;
      console.log(`  ⏱  ${Date.now() - t0}ms`);
      console.log(
        `  ✗ error: ${e.name === "AbortError" ? `timeout >${TIMEOUT_MS}ms` : e.message}\n`,
      );
      continue;
    }
    const elapsed = Date.now() - t0;
    console.log(`  ⏱  ${elapsed}ms`);
    if (result === null) {
      console.log("  ✗ result: null (no content in response)\n");
      continue;
    }
    if ("errorBody" in result) {
      console.log(`  ✗ HTTP ${result.status}: ${result.errorBody}\n`);
      continue;
    }
    console.log("  ✓ result:");
    console.log(`    extracted: ${JSON.stringify(result.extracted)}`);
    console.log(`    confidence: ${result.confidence}`);
    console.log(`    is_reusable: ${result.is_reusable}`);
    if (result.rule) {
      console.log(`    rule.pattern_name: ${result.rule.pattern_name}`);
      console.log(`    rule.regex_pattern: ${result.rule.regex_pattern}`);
    }
    console.log("");
  }

  console.log("=== done ===");
}

main().catch((err: unknown) => {
  console.error("[smoke-glm] unexpected error:", err);
  process.exit(1);
});
