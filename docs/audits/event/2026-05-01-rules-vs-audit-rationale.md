# Why `date_format_rules` accumulates but the audit still finds many wrong dates

## Question

> We already have rules saved in the database — why do we still see so many wrong date/time parses across data sources?

## TL;DR

The rules system and the audit's wrong_date/time findings are **two essentially disjoint paths**. The 111 rules in `date_format_rules` are working as designed, but they only cover one specific failure mode (~3% of audit issues). The other ~97% are business-logic bugs that no amount of regex rules can express.

## Four reasons in detail

### 1. 7 of 11 scrapers never go through the rules pipeline

`date_format_rules` is only consulted by `extractDateTime()` in `apps/scraper/src/lib/date-handler.ts` (Layer 1). Per CLAUDE.md:

> Scrapers with `raw_date_text` (GBTB, NParks, SportsHub, SISTIC) call `extractDateTime()` first.
> Scrapers with structured API dates (NLB, Eventbrite, Meetup, OnePA, Sentosa, STB, Esplanade, NatGallery) use their API fields directly.

That means NLB / Eventbrite / Meetup / OnePA / STB / Esplanade / NatGallery / Sentosa pull ISO timestamps from API responses or JSON-LD and **never query the rules table**. Examples that the rules system can't possibly fix:

- meetup 9 wrong_time (non-SGT timezone for online events from Bangkok / India)
- eventbrite 4 wrong_time
- onepa 10 wrong_date (list-API roll-forward to next session)
- natgallery 4 wrong_date (placeholder JSON-LD)
- visitsg 7 wrong_date (STB feature window)

That's **34 wrong_date/time cases** with zero connection to the rules system.

### 2. Rules can fix "parser doesn't recognise the format"; they can't fix "wrong meaning extracted from valid format"

`extractDateTime`'s 4-layer pipeline only triggers DeepSeek (the rule generator) when Layer 4 returns `null` — i.e. when no parser could read the text. But most audit issues are cases where a parser **did** read the text and produced a syntactically valid ISO timestamp with the wrong semantic meaning:

- **GBTB 12 wrong_date** — `raw_date_text = "Until 30 Jun 2026"`. `parseDateRange` returns `start = 2026-06-30` (treats the only date as the start). Result is a valid ISO date; Layer 1 never triggers DeepSeek.
- **SISTIC 84 wrong_date** — `enrichWithDetailTimes` (`apps/scraper/src/sources/sistic.ts:230-242`) chooses between the list-API single date and the `event_date_notes`-parsed run-open date based on a future-date guard. The picker has nothing to do with the rules pipeline.
- **OnePA 9 wrong_date** — list API gives the "next upcoming session"; the scraper used that instead of reading `sessions[]` from the detail page.

All of these produce valid ISO timestamps that pass `validateExtraction`. They are exactly the class of errors issue #4 describes.

### 3. Issue #4 closes the door on rule learning for these cases

Even if we wanted the rules system to learn these patterns, the validator gate is too narrow. `runValidationAndAutoFix` only forwards events that fail `validateExtraction`, which checks `midnight_utc / inverted_end / expired` — three structural failure modes. Semantically wrong but structurally valid events pass the gate, never reach DeepSeek, and therefore never produce new rules.

So:

- saveRule itself is fine (verified against prod; 111 rules persisted)
- DeepSeek prompt is fine
- But the **pipeline entry is too narrow** — eligible-for-fixing events never enter

### 4. These failures don't fit `regex + extract_logic` even if the gate opened

Even if we fixed issue #4 and fed "Until 30 Jun 2026" to DeepSeek, the schema asks the model to produce `regex_pattern + extract_logic`. The actual fix needed is "match `Until\s+(...)` and assign the captured date to `end_time` instead of `start_time`" — a **role-swap rule**, not a format-recognition rule. DeepSeek's prompt biases it heavily toward ONE-OFF for anything that isn't a pure parsing task, so it's unlikely to reliably emit such rules.

The same applies to:

- "SISTIC multi-show series: pick the run-open date, not the future-end date" — business decision
- "OnePA list-API vs detail-page priority" — business decision
- "Meetup online events use the host's local timezone, not SGT" — business decision

None of these are format problems. They need per-source business code, which is exactly what PR #11's 14 fix commits do.

## Summary table

| Error class | Share of audit | Rules system can fix? | How it actually got / will get fixed |
| ----- | ----- | ----- | ----- |
| API uses wrong field / picks wrong session / list-vs-detail | ~70% | ❌ Business logic — human-written per-source code | PR #11 commits `60bb5f0` (meetup) / `57e182a` (onepa) / `09bdae2` (eventbrite) / `7bcc7c0` (visitsg) / `6d36e03` (sportshub) etc. |
| Semantically wrong but parse-valid (GBTB Until / SISTIC future-guard) | ~20% | Theoretically yes, but validator gate (#4) blocks | PR #11 commit `6c0e311` (GBTB) + still-open SISTIC future-guard fix |
| Audit-side false positive (SGT/UTC slice / placeholder JSON-LD) | ~7% | ❌ Not actually wrong | Audit skill commit `cab8ac3` |
| `raw_date_text` is a format the parser doesn't recognise | ~3% | ✅ This is exactly the rules system's range | DeepSeek auto-learns → 111 rules accumulated |

The rules system **is working** — it just covers the ~3% slice. The other ~97% require different fixes.

## Implications

- Don't measure date accuracy by "rule count growth" — they measure different things.
- The validator gate (issue #4) is the single biggest reason rules don't accumulate faster, but even fixing #4 would only push the rules system from 3% coverage to maybe 10-15%, not anywhere near the audit's full surface area.
- The pragmatic path is **two parallel repair tracks**:
  - Per-source business logic, fixed by human PR (this is what PR #11 demonstrates — 14 commits, ~80% of audit issues addressed, < 100 lines changed per commit on average)
  - Format-class failures, learned automatically by the rules system (will improve once #4 lands)
- A reasonable internal mental model:
  - Rules system → "treats `unrecognised date format`"
  - Audit → "treats `wrong meaning extracted` and `wrong source pipeline`"
  - These two sets are nearly disjoint.

## Next concrete step

Land issue #4 (`extraction_fallback` flag in scrapers + drift detector) so the second repair track widens. After that, evaluate whether the rules system actually grows on the new traffic, and only then revisit prompt design if the role-swap class of rules turns out to be reachable.

## See also

- [`2026-05-01-rootcause.md`](./2026-05-01-rootcause.md) — top-level root-cause aggregate across all sources
- [`2026-05-01-rootcause-{A..E}.md`](./) — per-source root-cause breakdowns
- [`2026-05-01.md`](./2026-05-01.md) — the audit report itself
- [`prices-2026-05-01.md`](../prices-2026-05-01.md) — price audit
- GitHub issue #4 — validator narrowness
- GitHub issue #8 — saveRule gate / observability
- GitHub issue #10 — saveRule defensive throw + email digest (shipped in PR #11)
