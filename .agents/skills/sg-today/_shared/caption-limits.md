# Caption limits — one table, mechanically enforced

Source of truth for caption length/shape across all four platforms. The numbers
here are the same ones in `apps/scraper/src/social/caption-lint.ts`; if you change
one, change both (a test pins the platform list so a new platform can't silently
skip linting).

**The linter is the BACKSTOP, not the mechanism.** State the budget to the
generating skill as a hard constraint to write TO. A generate → fail → rewrite
loop burns a whole render cycle per post, so both halves are required: budget at
write time, linter to catch drift.

A character count is a computable fact. It does not belong in a prompt the model
is asked to police itself against.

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
| `threads` | `## Threads post` | section 80–2600; **each post ≤ 500** (main and every `Variant A`/`B`/… independently; lint also accepts `Variant 1`) | none (Threads convention) | — |
| `facebook` | `## Page post` | 200–2500 | none | hook (first line) **60–80 chars**; `## Group post` section required |

Notes on the traps behind specific numbers:

- **Instagram 500 is EDITORIAL, not the platform ceiling.** Instagram allows
  2200; 500 is an owner decision, because a wall of text past the "…more" fold
  costs more attention than the detail buys. Do not raise it to 2200 "because the
  platform allows it" — a test pins the value.
  The way to fit 500 is to STOP enumerating the events: at ~132 chars per event
  line, even 9 lines is ~1188 chars on their own. The reel's frames carry the
  list; the caption only has to earn the watch. **The slide target and floor
  apply to SLIDES, never to caption lines**, so this band does not move when the
  slide target does.
- **RedNote 600–800.** 800 sits near where Xiaohongshu folds the body. The band
  does NOT scale with the slide target, so **the per-event line shrinks
  instead**: budget **~30 chars per line at 17 events** (list ~510, prose
  90–290). A comfortable 43-char line at 12 events becomes ~730 chars of list at
  17 and overruns — past 900 XHS starts dropping newlines during paste. Buy the
  difference by dropping bilingual title duplication and using compact times
  (`周四 下午4:00` → `周四16:00`), not by dropping the venue — on RN the venue is
  often the hook.
- **Threads caps PER POST, not per section.** `## Threads post` holds the main
  post *plus* its chained variants, so the section total is only a loose sanity
  band (80–2600); what matters is that the main post and **each** variant independently clear
  500. Letters are the convention (`**Variant A (curiosity):**`, `B`, …); the lint
  matches `Variant (?:\d+|[A-Z])`, so every Variant A/B/… is capped at 500 on its
  own.
- **RedNote title is the FIRST LINE only.** Emoji count toward the 20 — a title
  like `📚 带娃打卡图书馆！8月第3周12场亲子活动全整理` is 26 and truncates.
- **`#SGToday` on RedNote wastes one of only 10 tag slots** — it has no search
  volume in the Chinese index. Instagram is the opposite: there it's the brand tag.
- **The Facebook hook is what shows above the fold.** Only the first ~125 chars
  show before the fold, so a hook that runs to a full paragraph is spent before
  the reader decides to expand.

## Running it

```bash
pnpm --filter @sg-today/scraper social:caption-lint            # every date
pnpm --filter @sg-today/scraper social:caption-lint -- 2026-09-01   # one date
```

Any violation is a **FAIL**, not a warning.
