# Caption limits — one table, mechanically enforced

Source of truth for caption length/shape across all four platforms. The numbers
here are the same ones in `apps/scraper/src/social/caption-lint.ts`; if you change
one, change both (a test pins the platform list so a new platform can't silently
skip linting).

## Why this file exists

Before 2026-08-26 these numbers lived in three different SKILL.md files, some as
prose ("~250 words") rather than bounds. An audit of the 68 most recent caption
files found **19 violations of limits the skills already stated** — including
every Instagram caption. Nothing had ever flagged one, because:

- Phase D's audit scores six **visual** axes and never counts a character;
- the final verify step asks a human to read 16 files per run.

A character count is a computable fact. It does not belong in a prompt the model
is asked to police itself against.

**But the linter is the BACKSTOP, not the mechanism.** The generating skills state
the budget as a hard constraint to write TO, because a generate → fail → rewrite
loop burns a whole render cycle per post. Audit alone would mean every run writes
~1200 chars and then redoes it. Both halves are required: budget at write time,
linter to catch drift.

## Two kinds of limit — do not conflate them

**Platform-enforced** (publishing breaks or truncates):

| Platform | Limit | What breaks |
| --- | --- | --- |
| Instagram | 2200 chars, 30 hashtags | Refuses to publish past either |
| Threads | **500 chars PER POST** | Past 500 it silently sets `aria-disabled` on "Add to thread", so the publish skill cannot chain reply variants |
| Xiaohongshu | title 20 chars | Title truncates in-feed |

**Editorial** (ours, for a consistent voice) — everything else below.

## The table

| Platform | Body section | Body chars | Tags | Other |
| --- | --- | --- | --- | --- |
| `instagram` | `## Caption` | **150–500** | ≤ 30 (aim ≤ 20) | — |
| `rednote` | `## 正文` | **600–800** | ≤ 10 | `## 标题` first line **≤ 20 chars, strict**; `#SGToday` **forbidden** |
| `threads` | `## Threads post` | main ≤ 500, **each** `Variant N` ≤ 500 | none (Threads convention) | — |
| `facebook` | `## Page post` | 200–2500 | none | hook (first line) **60–80 chars**; `## Group post` section required |

Notes on the traps behind specific numbers:

- **Instagram 500 is EDITORIAL, not the platform ceiling.** Instagram allows
  2200; 500 is an owner decision (2026-08-26) because a wall of text past the
  "…more" fold costs more attention than the detail buys. Do not raise it to
  2200 "because the platform allows it" — a test pins the value.
  The way to fit 500 is to STOP enumerating all 9 events: at ~132 chars per
  event line, 9 lines is ~1188 chars on their own. The reel's 9 slides carry the
  list; the caption only has to earn the watch. The 9-event floor applies to
  SLIDES, never to caption lines — 3 of the 4 most recent captions already list
  zero events.
- **RedNote 600–800.** Measured across 39 files: min 404, median 688, max 1059.
  800 sits just above the median and near where Xiaohongshu folds the body.
- **Threads body is a section, not a post.** `## Threads post` holds the main
  post *plus* its chained variants, so its total is meaningless — only the
  per-post caps apply. Checking the section total produces false failures.
- **RedNote title is the FIRST LINE only.** Emoji count toward the 20; a title
  like `📚 带娃打卡图书馆！8月第3周12场亲子活动全整理` is 26 and truncates.
- **`#SGToday` on RedNote wastes one of only 10 tag slots** — it has no search
  volume in the Chinese index. Instagram is the opposite: there it's the brand tag.
- **The Facebook hook is what shows above the fold.** A 202-char hook (shipped
  2026-08-26) is a whole paragraph before the reader decides to expand.

## Running it

```bash
pnpm --filter @sg-today/scraper social:caption-lint            # every date
pnpm --filter @sg-today/scraper social:caption-lint -- 2026-09-01   # one date
```

Any violation is a **FAIL**, not a warning: a warning nobody reads is what
produced the 19 violations in the first place.
