/**
 * Output ceiling for the admin DeepSeek date calls (`/admin/api/ai-fix` and
 * `/admin/api/session-audit`). They had none until issue #73.
 *
 * Sized from the scraper's recorded date answers, with no new call. These routes
 * ask the same model the same date question about the same rows (the ones every
 * extraction layer failed), with thinking on. The worst legitimate answer
 * recorded with thinking on needed 2,172 completion tokens (2026-09-06, see
 * `DATE_MAX_TOKENS` in `apps/scraper/src/lib/deepseek.ts`). The scraper asks at
 * 2,400 and re-asks a truncation once at 3,600. These routes never re-ask, so
 * their one generation gets the 3,600: 1.66x the worst recorded answer, above
 * the 1.55x margin a one-shot thinking call keeps, and far below the 10,750
 * tokens one uncapped date call produced.
 *
 * Thinking stays on (no `thinking` field). The per-shape policy that makes
 * thinking-off safe lives in the scraper, and it falls back to thinking for
 * anything it does not recognise.
 */
export const ADMIN_DATE_MAX_TOKENS = 3600;
