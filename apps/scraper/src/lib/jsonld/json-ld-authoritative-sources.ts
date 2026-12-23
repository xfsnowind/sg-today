/**
 * Sources whose dates come from structured JSON-LD or API payloads (not
 * free-text prose). Their `start_time` / `end_time` are already ISO with
 * year + timezone, and their `raw_date_text` is typically the same ISO
 * (or, after deliberate prose-lift, a parsed schedule string).
 *
 * `runValidationAndAutoFix` in `audit.ts` must SKIP these when looking
 * for events to send to DeepSeek autofix: a correctly-stored ISO end_time
 * in the past would otherwise trigger DeepSeek to misread the prose
 * into a future year (e.g. yearless "Sunday 2 March, 3pm" → 2031).
 *
 * See docs/audits/event/2026-06-21-fix-plan.md P1b.
 */
export const JSON_LD_AUTHORITATIVE_SOURCES = [
  "natgallery",
  "heritage-museum",
  "luma",
  "sentosa",
  "mandai",
] as const;
