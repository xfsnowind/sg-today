# One-off maintenance SQL

Hand-run data repairs. **Not** migrations — nothing here is applied
automatically, and `supabase db push` ignores this directory.

Use `supabase/migrations/` for schema changes. Use this directory when a code fix
leaves behind rows that the fix alone cannot correct (a frozen timestamp, a
learned rule that was never executable).

## Conventions

Every script must:

- be named `YYYYMMDD-short-description.sql`
- open with a comment explaining **what went wrong**, the **measured** scope, and
  why the repair is shaped the way it is
- run inside `BEGIN; … COMMIT;`
- snapshot the affected rows into a `*_backup_YYYYMMDD_*` table before changing
  them — only the affected rows, not the whole table
- `ALTER TABLE … ENABLE ROW LEVEL SECURITY` on that table right after creating
  it, with no policy: without it anyone with the site's public key can read,
  change and delete the snapshot
- gate on the expected row count with a `DO $$ … RAISE EXCEPTION … $$` block, so
  a set that drifted since the script was written aborts instead of guessing
- end with verification `SELECT`s and a commented rollback statement

Prefer `is_active = false` over `DELETE` when the rows are still worth reviewing
in `/admin`. Physical deletes should wait until a cron cycle confirms nothing
regressed.

## When SQL cannot express the predicate

Some repairs need to know something no SQL statement can determine — typically
what an upstream API currently returns. Those belong in `apps/scraper/scripts/`
as a dry-run-by-default tsx script, not here: a file in this directory could
only hardcode today's ids, making it single-use, and these faults recur.

The existing example is `scripts/retire-abandoned-rows.ts` (`pnpm --filter
@sg-today/scraper retire:abandoned -- --source <name>`), which retires rows an
upstream listing has stopped mentioning after an id/slug change. It shares its
predicate with the digest detector (`lib/store/abandoned-rows.ts`) so the reported
count and the repaired count can never disagree.

## Applied

Record the date once a script has been run against production, so the next reader
knows whether it is still pending.

| Script | Applied | Notes |
| ------ | ------- | ----- |
| `20260810-backfill-date-cache-created-at.sql` | pending | Revives DeepSeek date-cache rows whose `created_at` was frozen by an upsert that omitted it. Live rows 13 → 27. On a copy of production from 2026-12-23 its row gate aborts (189 rows, about 99 expected): measure again before running it. |
| `20260810-deactivate-redundant-date-rules.sql` | pending | 244 active `date_format_rules` → 45. The rest were regex-spelling clones of one another (esplanade held 27 rules for a single format) or produced wrong dates. On the same copy its gate aborts too (8 rules left to deactivate, 199 expected). |
| `20261223-visitsg-home-page-source-ids.sql` | pending | #263, #860. **Run it between the old code's last scrape and the fixed code's first one**, at the merge of `refactor/integration` into `main`. Renames 2 visitsg rows (D23 Asia was renamed in production on 2026-12-25), and stores the days of all visitsg rows as days without a time. Without it both events show twice, and so does an event whose old id has left the listing. |
| `20261223-switch-off-category-rules.sql` | pending | #406, #867, #895. Run it at the merge of `refactor/integration` into `main`, before the next scrape. Switches off 9 learned category rules: 6 that start to fire with the fix and are wrong, `market` and `shopping tour`, which make onePA's flea markets and shopping trips `food`, and `presents`, which makes port management courses `music`. Without it about 115 rows get a worse category. |
| `20261224-karaoke-category-answer.sql` | pending | #790. Any time. A karaoke session listed without a description was guessed as `sports`, and the answer is shared by title until 2027-11-07: it becomes `music`. Also deletes one stray answer without an event (`x0`). |
| `20261224-organiser-category-rules.sql` | pending | #796. Run it at the merge of `refactor/integration` into `main`, before the next scrape. **Two steps:** the first one lists the rules learned since 2026-12-23, to add to the list. The second switches off 118 learned category rules that are only the name of a onePA organiser (`nee soon` → `workshops`); without it 57 events still to come keep a wrong category. |
| `20261225-sportshub-borrowed-price.sql` | pending | #836. Run it any time after the first scrape with the fixed code (at the merge of `refactor/integration` into `main`). That scrape corrects every Sports Hub show that is still listed. The script corrects the shows that have left the listing and still hold ENHYPEN's S$168 to S$388 (BTS on 2026-12-25). |
| `20261225-heritage-fest-wrong-year.sql` | pending | #886. Any time before April 2027. Two events of the HeritageFest of April 2026 are stored for April 2027, and their source is deleted, so nothing corrects them: both become `cancelled`. |
| `20261225-sistic-overseas-shows.sql` | pending | #872. Run it at the merge of `refactor/integration` into `main`, or any time after. **Two steps:** the first one lists the sistic rows stored since 2026-12-23 with their halls, to add a new show abroad to the list. The second cancels 17 sistic rows of shows in Japan, Australia, New Zealand, Malaysia, Indonesia and Thailand: 5 to come or still on, and 12 in the list of past events. The fixed code writes no new ones and leaves the stored ones as they are, so without the script they stay on the site, and the digest names the ones SISTIC still lists on every run. |
| `20261225-events-that-are-not-here.sql` | pending | #891, #893, #895. Run it at the merge of `refactor/integration` into `main`, or any time after. **Two steps:** the first one lists the meetups, and the luma pages that may only collect names, stored since 2026-12-25, to add the ones that are not here to the list. The second cancels the rows of the list, 5 so far, that the fixed code leaves out and no longer updates: the National Gallery's exhibition in Shanghai (on the site until 2027-04-07 without it), a meetup in Manila, and three luma pages that only collect names. |
