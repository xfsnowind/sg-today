-- Clear truncation negatives cached under the OLD 800-token date ceiling.
--
-- `DATE_MAX_TOKENS` moved 800 -> 2400 on 2026-09-06 (apps/scraper/src/lib/deepseek.ts).
-- Rows written by `answerToCache` at TRUNCATED_CONFIDENCE (0) mean "we asked at
-- both the base and escalated ceilings and got nothing to read" — a claim that
-- was true at 800/2400 but is NOT necessarily true at 2400/3600. Both
-- date-family calls in the 2026-09-06 digest needed only 2,172 and 1,799
-- completion tokens, so prompts of that shape are answerable now.
--
-- These rows do not self-invalidate; they age out with CACHE_TTL_DAYS (60).
-- Leaving them would make the raised ceiling a no-op for up to two months on
-- exactly the events it was meant to rescue — the cache would keep serving
-- "unanswerable" and the call would never be re-attempted.
--
-- Scope is deliberately narrow. `confidence = 0` is written ONLY by the
-- truncation path (every real answer carries the model's own confidence, and
-- the resolve/activate gates sit at 70/80), and `start_time is null` further
-- restricts to rows carrying no usable answer. A genuine "this prose names no
-- single day" negative — the 2026-09-05 fix that stopped re-billing sportshub's
-- "The Rally On Tour" — is stored with the model's real confidence (95 in that
-- case), so it is NOT matched here and keeps saving its call.
delete from deepseek_date_cache
where confidence = 0
  and start_time is null;
