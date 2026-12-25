---
name: sg-today-social-sync
description: Sync generated SG Today social-post assets (JPG/PNG slides & covers, reel-{date}.mp4, post.json) between the local `apps/scraper/output/social/{date}/` working tree and the Cloudflare R2 bucket — and the Facebook group posts' cards, event photos and pool under `output/social/fb-groups/{monday}/` (`--platform fb-groups`). Use whenever the user mentions "push to R2", "sync the images", "back up this week's posts", "pull last week's covers", "the images for 2026-05-NN aren't on my laptop", "publish prep — fetch the assets", "push the FB group cards", "back up the fb-groups week", or any phrasing meaning "get the generated images on/off R2". Caption.md stays in git as the reviewed source of truth; this skill only moves binary + metadata files. Wraps `pnpm social:r2-push` and `pnpm social:r2-pull` with sensible defaults so the user rarely has to think about flags. Does NOT generate posts — for that use /sg-today-rednote, /sg-today-instagram, etc. Does NOT publish to social platforms — for that use /sg-today-social-publish (RedNote), /sg-today-ig-schedule (Instagram, automated) or /sg-today-fb-groups (Facebook group posts, armed per week). Never syncs the FB publisher's `_schedule.json` / `_published.json`.
---

# SG Today — Social Asset Sync (R2)

Moves generated slide/cover images (`.jpg` / `.jpeg` / `.png`), the composed
Instagram/Facebook `reel-{date}.mp4`, and the JSON metadata between the local
working tree and the Cloudflare R2 bucket named by `R2_BUCKET` in `.env`
(code default `sgtoday-social`, `scripts/social-r2-shared.ts`). Hand-written
`caption.md` stays in git; binary assets live in R2. The walk is recursive, so the IG **`reel/` subfolder**
(`reel/00-cover.jpg`, `reel/01.jpg` …) is synced along with everything else.
The Facebook group posts live in a second tree, `fb-groups/{monday}/`, which
`--platform fb-groups` selects (see below).

**Per-platform asset shapes** (what a whole-day push moves):
- **rednote/{theme}/** — `cover.jpg`, `event-*.jpg`, `post.json` (1080×1440 carousel), plus the direct-design working files `selection.json`, `_facts.json`, `_render.json`, `_persist.json` and `raw/*.jpg`.
- **instagram/{theme}/** — `reel/00-cover.jpg`, `reel/01.jpg` … `reel/NN.jpg`, `reel-{date}.mp4` (legacy runs: `reel.mp4`; the walk matches any `.mp4`), `post.json` (reel-first, 1080×1920). No top-level `cover.jpg`/`event-*.jpg`.
- **facebook/{theme}/** — `caption.md` only (git-tracked; history since 2026-10-17, when Facebook became group posts in `fb-groups/{monday}/`), so nothing here is pushed to R2. Older dates also carry **threads/{theme}/** captions (dropped 2026-10-01), same rule.
- **fb-groups/{monday}/** — NOT under a date: one folder per week, named by its Monday (written by `/sg-today-fb-groups`). Synced only with `--platform fb-groups --date {monday}`: `card-{n}-*.png` (the 1080×1350 list cards), `photo-{n}-{k}.jpg` (event photos from `social:fb-photos`), `cards.json` + `photos.json` (also in git), `_pool.json` + `_pool.txt` and `_pool-week.json` + `_pool-week.txt` (the week's event pools — the picks were made from them, and a re-run of `social:fb-pool` later returns a different pool), and any `_dryrun-{n}.png` / `_failed-{n}.png` publisher screenshots. The post `*.md` files and `README.md` stay in git. The photos are the part that matters: the cards can be re-rendered from `cards.json`, but an organiser's page can change or drop the image `social:fb-photos` downloaded.

## Why this skill exists

Encodes the defaults, the safe-by-default semantics (pull never overwrites
unless `--force`; push always uploads everything in scope), the required `--`
separator pnpm needs, the bucket name, and the implicit default folder
`apps/scraper/output/social/` — so the model never has to ask where the files are.

## When to invoke

Trigger on phrases like:

- "Push this week's social posts to R2"
- "Sync 2026-05-22 to R2" / "back up 2026-05-22"
- "Pull the rednote images for 2026-05-13" / "fetch last week's covers"
- "I'm switching laptops, get me the assets for the current week"
- "After /sg-today-rednote finishes, send everything to R2"
- "Dry-run a push of 2026-05-24 — I want to see what would go up before I commit"
- "The publish step says the images aren't on disk — pull them"

Do NOT trigger on:

- "Generate the rednote slides" / "render the IG reel" → `/sg-today-rednote`, `/sg-today-instagram`
- "Publish to RedNote" → `/sg-today-social-publish` (Facebook: `/sg-today-fb-groups`)
- "Schedule / publish the IG reels" → `/sg-today-ig-schedule` (IG is automated; it needs assets on R2 FIRST, because Meta fetches the video from a public URL)
- "Edit the caption" → that's a manual `.md` edit; this skill never touches `caption.md`

## Default folder

`apps/scraper/output/social/` is the root for every operation. The CLI infers
it from `import.meta.url` — there is no `--root` flag and the user should not
pass one. All paths in this skill are relative to that root.

## The two commands

### Push (local → R2)

```bash
pnpm --filter @sg-today/scraper social:r2-push -- --date <YYYY-MM-DD> [--platform <X>] [--theme <Y>] [--dry-run]
```

Walks `apps/scraper/output/social/<date>/[<platform>/[<theme>/]]` (recursively,
so the IG `reel/` subfolder is included) and uploads every `*.jpg` / `*.jpeg` /
`*.png` / `*.mp4` / `*.json` / `*.txt` to `r2://<bucket>/<date>/<platform>/<theme>/...`
using the same relative path as the R2 key. That includes `selection.json`,
`_facts.json`, `_render.json`, `_persist.json` and `raw/*.jpg`, not just the
slides. `caption.md` and other extensions are skipped — notably the
direct-design `slides/*.html` and `base.css`. (MIME map lives in
`apps/scraper/scripts/social-r2-shared.ts`.)

**Push never deletes.** A file removed locally stays on R2; see "Replacing a
post".

**`--platform fb-groups` switches trees.** It walks
`apps/scraper/output/social/fb-groups/<monday>/` and uploads to
`r2://<bucket>/fb-groups/<monday>/…` (same relative path as the key). `--date`
is that week's Monday — the folder name, e.g. `2026-11-23` — and `--theme` is
rejected (a week has no themes). A whole-day push of `--date 2026-11-23` does
**not** include `fb-groups/2026-11-23/`; the two trees are always pushed
separately.

**The FB publisher's state never goes to R2** — `_schedule.json` and
`_published.json` are skipped by push, and by pull even with `--force`. They
belong to the one Mac whose launchd job publishes: `social:fb-publish -- --due`
arms every week `_schedule.json` it finds, so a pulled copy would arm a week
without the owner's go-ahead, and a `--force` pull of an older `_published.json`
would drop the results added since: a post put up by hand would look due again
(a double post in a public group). `.fb-publish-clicks.txt` (every click on Post),
`.fb-publish-alerts.json` and `.fb-publish.lock` sit at the `fb-groups/` root,
outside any week, and are never walked either.

**Flags:**

| Flag                | Effect                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--date YYYY-MM-DD` | Required. Scopes the run to one day.                                                                                                                                |
| `--platform <name>` | Optional. Narrows to one platform (e.g. `rednote`). `fb-groups` instead selects the `fb-groups/<date>/` week tree, with `--date` = that week's Monday.              |
| `--theme <name>`    | Optional. Narrows further to one theme within that platform (`family`, `weekend-guide`, etc.). Requires `--platform` to be meaningful. Rejected with `fb-groups`.   |
| `--dry-run`         | Lists what would upload, sizes, total. No network calls. Use this when the user wants confirmation before a big push, or when investigating why files seem missing. |

### Pull (R2 → local)

```bash
pnpm --filter @sg-today/scraper social:r2-pull -- --date <YYYY-MM-DD> [--platform <X>] [--theme <Y>] [--force]
```

Lists everything under the matching R2 prefix and downloads each object to the
mirroring local path. Creates parent directories as needed.

**Flags:**

| Flag                    | Effect                                                                                                                                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--date YYYY-MM-DD`     | Required.                                                                                                                                                                                     |
| `--platform`, `--theme` | Same scoping semantics as push, including `--platform fb-groups` → `r2://<bucket>/fb-groups/<monday>/`.                                                                                     |
| `--force`               | **Without it**, files that already exist locally are SKIPPED (preserves any local edits). **With it**, R2 overwrites local. Default to no-force unless the user explicitly asks to overwrite. |

The reason for the safe-by-default skip: a common flow is "pull last week on the
new laptop, then re-render a slide or edit `post.json` locally". If the user re-runs
`pull` later they shouldn't lose that work (captions are never at risk: R2 has none). Use `--force` only when the
intent is "discard local changes, give me the R2 version" — usually after
asking the user to confirm.

## Common flows

### Flow 1 — End-of-generation push (most common)

After `/sg-today-rednote` or `/sg-today-instagram` finishes producing assets,
push to R2 so they survive a `git clean -x` and are reachable from other
machines:

```bash
pnpm --filter @sg-today/scraper social:r2-push -- --date 2026-05-22
```

Whole-day scope — all platforms, all themes, in one shot.

### Flow 2 — Targeted push (re-render of one theme)

User regenerated just one theme (e.g. rednote/family) after fixing a layout
bug. Push only that subtree to avoid re-uploading the other 26 unchanged
files:

```bash
pnpm --filter @sg-today/scraper social:r2-push -- --date 2026-05-22 --platform rednote --theme family
```

### Flow 3 — Pre-publish pull

User opens a new laptop or wipes `output/social/` and wants to publish via
`/sg-today-social-publish`. That skill reads from the local file tree, so the
images must be on disk first:

```bash
pnpm --filter @sg-today/scraper social:r2-pull -- --date 2026-05-22
```

After this, the local directory has everything R2 holds. `caption.md` is not on R2:
get it from git (`git pull`, or `git restore` after a wipe), then
`/sg-today-social-publish` can proceed.

### Flow 4 — Dry-run before committing to R2

User has stitched together a half-finished post and wants to see the size /
file list before paying the upload time:

```bash
pnpm --filter @sg-today/scraper social:r2-push -- --date 2026-05-22 --dry-run
```

Prints the asset list + total bytes; does not upload.

### Flow 5 — Facebook group week

After `/sg-today-fb-groups` has rendered the cards (`social:fb-cards`) and
downloaded the photos (`social:fb-photos`), back the week up:

```bash
pnpm --filter @sg-today/scraper social:r2-push -- --date 2026-11-23 --platform fb-groups
```

`--date` is the folder name under `fb-groups/` (the week's Monday). To back up
every week at once, run it once per folder in `ls apps/scraper/output/social/fb-groups/`.
On another machine, pull the week before re-running `social:fb-lint` or
publishing from there:

```bash
pnpm --filter @sg-today/scraper social:r2-pull -- --date 2026-11-23 --platform fb-groups
```

The pulled week is **not armed** on that machine (no `_schedule.json`). Arming
stays a separate `social:fb-publish -- --arm` with the owner's go-ahead
(`/sg-today-fb-groups`).

A push of the weekly batch does not cover this: the batch's dated folders
(`{sunday}/` … `{saturday}/`) and `fb-groups/{monday}/` are separate pushes.

## Environment

The push/pull scripts require three env vars in `.env` at the project root; `R2_BUCKET` is optional:

```
R2_ACCOUNT_ID=<32-char hex from R2 endpoint URL>
R2_ACCESS_KEY_ID=<from "Manage R2 API Tokens" → S3 credentials>
R2_SECRET_ACCESS_KEY=<from same screen>
R2_BUCKET=<bucket name; code default sgtoday-social>
```

If one of the three is missing, the script throws on first invocation with a list of the
missing keys. Direct the user to Cloudflare Dashboard → R2 → Manage API
Tokens to mint them.

### Repeat posts reference their source date

The Saturday repeat of weekend-essentials (`{saturday}/instagram/weekend-essentials/` —
Instagram only since 2026-10-18; older weeks also have a `rednote/` one,
`post.json` carries `repost_of`) does NOT hold its event images (unless
an event had already started, when `social:repost` copies them): its `post.json`
`images` point into the Friday post's folder (`../../../{friday}/…`). So:

- **Push** of the Saturday date uploads only its own files — cover, caption-adjacent
  JSON, `reel-{saturday}.mp4`. That is complete: Meta fetches the mp4, and the event
  images are already on R2 under the Friday date.
- **Pull** of the Saturday date alone is NOT enough to publish it to RedNote or
  re-run `social:reel` / `social:image-lint`: pull the Friday date too
  (`--date {friday}`), or the referenced images are missing.

### Replacing a post

Because push only uploads, a post that LOST a file leaves an orphan on R2 —
e.g. the 2026-10-02 RN post went from 17 events to 16, and the old 17th slide
would stay on R2 and come back on the next pull. To replace a post:

1. Delete the `{date}/{platform}/{theme}/` prefix on R2 first (for an FB group
   week, `fb-groups/{monday}/` — e.g. after `social:fb-photos` re-downloaded a
   post's photos with fewer files).
2. Then push that scope as normal.

There is no committed delete tool. Write a one-off script (scratchpad, not the
repo) that imports `createR2Client` and `R2_BUCKET` from
`apps/scraper/scripts/social-r2-shared.ts`, lists the prefix with
`ListObjectsV2Command`, and removes it with `DeleteObjectsCommand`. **List the
keys for the user and get a yes before deleting** — scope the prefix to the one
theme, never a whole date.

## Reporting

After a run, report a single-line summary plus relevant detail:

| Operation      | Format                                                                          |
| -------------- | ------------------------------------------------------------------------------- |
| Push (success) | `Pushed N files, X MB → r2://<bucket>/<date>/.`                                 |
| Push (partial) | `Pushed N/M files, X MB. M-N failed:` then list `<key>: <error>` per failure.   |
| Pull (success) | `Pulled N files, X MB. K skipped (already local; use --force to overwrite).`    |
| Dry-run        | `Would push N files, X MB.` followed by the file list as printed by the script. |

The CLI prints per-file `PUT`/`GET`/`SKIP`/`FAIL` lines on stdout — relay
those verbatim, then add the summary line.

## Error handling

| Failure mode                                 | What to do                                                                                                                                                                                                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `R2 env vars missing: …`                     | Surface the message to the user; do not retry. Point them to the Cloudflare dashboard step.                                                                                                                                                                                                       |
| Network timeout on a single file             | The CLI continues past per-file errors and reports them at the end. Re-run the same command — files that succeeded last time are uploaded again (push is idempotent; R2 overwrites). For pull, the `--force` flag is NOT needed for files that failed to download (they don't exist locally yet). |
| User asks to push a date with no local files | The CLI exits with `no assets found for date=<date>` and code 0. Tell the user the date is empty and ask if they meant a different date.                                                                                                                                                          |
| User asks to pull a date with no R2 objects  | Same shape: `no objects found under r2://<bucket>/<date>/`. Likely the date was never pushed — offer to list nearby dates with `aws s3 ls` (if available) or check the R2 Dashboard.                                                                                                              |
| Pull skipped everything                      | Means local files already exist. Confirm with the user whether they wanted `--force`; do not pass `--force` unprompted because it discards local edits.                                                                                                                                           |

## Tracked vs synced

Only `caption.md`, `**/*.md` and `**/*.mjs` under `output/social/` (campaign
READMEs and render scripts) are tracked in git, plus directories; everything
else is gitignored. The binary assets (`*.jpg` / `*.png` / `*.mp4`) and the
JSON files live in R2 — including the whole IG `reel/` subfolder and the
composed `reel-{date}.mp4`. If a contributor has these in their working tree,
`git status` will not flag them — they stay on disk and sync via this skill.

**FB group weeks** (`fb-groups/{monday}/`): the post `*.md`, `README.md`,
`cards.json` and `photos.json` are in git; cards, photos and the `_pool*` files
are in R2; `_schedule.json`, `_published.json` (and the root-level
`.fb-publish-clicks.txt`, `.fb-publish-alerts.json`, `.fb-publish.lock`) are
local only, on the publishing Mac. A wiped disk loses them, and the week must be
re-armed by hand. **Before you re-arm**, look in the groups for the posts of that
week that are already up, and write each one into its `_published.json` as
`published` (the format is in `/sg-today-fb-groups`, Step 8). `--arm` also
schedules slots that have passed, so a post without a result goes up a second
time.

**`slides/*.html` and `base.css` are in neither.** They are gitignored and not
pushed, so they exist only on the machine that rendered the post. A re-render
on another machine starts from the designer, not from these files.

## Related skills

| Skill                                      | Relationship                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `/sg-today-rednote`, `/sg-today-instagram` | Upstream — produce the assets this skill syncs. Common pattern: run them, then this skill to push.      |
| `/sg-today-weekly-batch`                   | Upstream — produces a whole week's assets but does NOT sync; push afterwards with this skill.           |
| `/sg-today-social-publish`                 | Downstream — reads the local file tree. If the tree is empty, pull first via this skill.                |
| `/sg-today-fb-groups`                      | Upstream — writes `fb-groups/{monday}/`; push it with `--platform fb-groups --date {monday}`.           |
| `/sg-today-precommit-checks`               | Adjacent — does not interact, but a typical pre-publish sequence is: pull → precommit-checks → publish. |
