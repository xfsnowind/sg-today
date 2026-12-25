---
name: sg-today-ig-schedule
description: PAUSED (owner, 2026-11-28) — Instagram is not being published; do NOT schedule, re-schedule or push any reel to the worker. Only read-only inspection (`pnpm ig:queue`) and cancelling are allowed while paused. When active it would: confirm which already-reviewed Instagram reels are ready, build next week's publish timetable, and hand it to the Cloudflare `sgtoday-ig-publisher` worker so each reel auto-posts at its slot via the Instagram Graph API. Use this AFTER /sg-today-weekly-batch has generated the week's posts and you have watched the reels yourself — phrases like "schedule next week's IG posts", "queue the reels", "set up the publish timer", "排下周的 IG 发布", "push the schedule to Cloudflare", "auto-post the reels". Also use it to inspect or cancel an existing schedule ("what's queued?", "cancel Friday's post"). This skill only touches INSTAGRAM; RedNote goes through /sg-today-social-publish, while Facebook goes through /sg-today-fb-groups. It does NOT generate posts and does NOT re-render reels.
---

# SG Today — Instagram publish scheduling

## ⏸ PAUSED (owner, 2026-11-28)

Instagram is paused: the weekly batch no longer makes reels, and nothing is
scheduled. If asked to schedule, queue or re-time a reel, **decline** and say
Instagram is paused — do not call `/schedule` or push to the worker. Allowed
while paused: `pnpm ig:queue` (read-only) and `/cancel` of anything still
queued. At the pause the worker held 47 posts, all published, no alarm armed.
To resume: the owner says so → set `PUBLISH_ENABLED` to `"1"` in
`workers/ig-publisher/wrangler.toml`, run
`pnpm --filter @sg-today/ig-publisher deploy:cf`, check `publishEnabled: true` in
`/status`, then delete this section (and the matching notes in
`/sg-today-weekly-batch` and `/sg-today-instagram`).

Hands a reviewed week of reels to the `sgtoday-ig-publisher` Cloudflare Worker,
which posts each one at its slot through the Instagram Graph API.

## ⚠️  This publishes without a human present

By the owner's decision (2026-08-26) the human gate moves **earlier** rather than
disappearing: you watch the reels, then hand them over, and once scheduled they
go out unattended. `/sg-today-social-publish` works the same way for RedNote —
it arms XHS's own 定时发布 timer rather than stopping at a draft.

That changes what your job is here. You are the last person who sees these reels
before they are public, so the confirmation step below is not paperwork — it is
the review. A mistake you wave through will be on the account at 08:00 on a
Monday with nobody watching.

Two consequences worth internalising:

- **Never schedule a reel you have not actually watched.** Reading a caption is
  not watching a reel. Open the mp4.
- **`PUBLISH_ENABLED` decides whether anything is posted.** Unless it is `"1"`,
  the worker records what it *would* have posted and stops. `wrangler.toml` and
  the live worker have carried `"0"` since 2026-12-25 (Instagram is paused); when
  the owner resumes, set it to `"1"` and redeploy. Tell the user plainly which mode they
  are in — someone who thinks they scheduled a real post and got a dry run will
  find out days later.

## Prerequisites

| Thing | How to check |
| --- | --- |
| Reels rendered **with audio** | `ffprobe -select_streams a` shows an `aac` stream. A silent reel means `social:reel` reported `AUDIO MISSING` — fix before scheduling |
| Assets on R2 | `pnpm --filter @sg-today/scraper social:r2-push -- --date {date}` |
| Public URL reachable | `curl -sI https://cdn.sgtoday.sg/{date}/instagram/{theme}/reel-{date}.mp4` → 200 |
| Captions pass the linter | `pnpm --filter @sg-today/scraper social:caption-lint -- {date}` |
| Worker deployed | `curl https://sgtoday-ig-publisher.<subdomain>.workers.dev/health` → `ok` |
| `SCHEDULE_TOKEN` available | Ask the user; never print it back |

⚠️ **Never echo a Graph API response verbatim.** Paginated responses embed the
full `access_token` in their `next` URL, so relaying one leaks the credential.
Report the fields you needed instead. (Learned the hard way on 2026-08-26.)

The R2 step is not optional and not cosmetic: **Meta's servers fetch the video
themselves**, so a file that exists only on the laptop cannot be published. This
is the single most common way a schedule fails hours later instead of now.

## Workflow

### Step 1 — Find what is ready

Look under `apps/scraper/output/social/{date}/instagram/{theme}/` for the target
week — including the **Saturday repeat** of weekend-essentials, which lives in its
own `{saturday}/instagram/weekend-essentials/` folder (its `post.json` carries
`repost_of`). For each candidate report: theme, publish date, reel duration, whether
it has an audio track, and the caption's first line. Present that as a table. A
Saturday folder whose `post.json` still has `_repost_pending` is unfinished — exclude
it.

### Step 2 — Confirm with the user, one post at a time

Show the reel path and ask the user to confirm each. Ask explicitly whether they
have watched it. If they say "all of them look fine" without having opened any,
say so plainly and ask them to check — you are the last gate, and agreeing too
readily here is what makes the automation dangerous rather than useful.

Anything unconfirmed is excluded. A shorter schedule is fine.

### Step 3 — Build the timetable

The slots are fixed (owner), all **Asia/Singapore**:

| Theme | Slot |
| --- | --- |
| `week-preview` | **Monday 08:00** |
| `tech` | **Tuesday 08:00** |
| `family` | **Wednesday 08:00** |
| `live-music` | **Thursday 08:00** |
| `friday-night` | **Friday 08:00** |
| `weekend-essentials` | **Friday 17:30** |
| `weekend-essentials` (repeat) | **Saturday 09:00** — from the `{saturday}/` folder |
| `next-week` | **Sunday 17:30** |

Friday carries two posts (2026-10-09): `friday-night` at 08:00 and
`weekend-essentials` at 17:30, both from the `{friday}/` folder, queue ids
`{friday}/friday-night` and `{friday}/weekend-essentials`. Same weekday, so the
weekday check cannot tell them apart — `publishAtFor` resolves the time from the
theme, which is why the theme string must be exact. **A worker deployed before
2026-10-09 has no `friday-night` slot** and accepts any `publishAt` for it unchecked
(`matchesSlot` passes a theme with no slot), so redeploy before scheduling one.

The Saturday repeat (owner's call, 2026-10-03) is the same theme published again
from its own folder, so its queue id is `{saturday}/weekend-essentials` and it never
replaces Friday's `{friday}/weekend-essentials`. `publishAtFor("weekend-essentials",
saturday)` returns the 09:00 slot (`REPEAT_SLOTS` in `slots.ts`). **The deployed worker
must include `REPEAT_SLOTS`**, or `/schedule` rejects the Saturday post with "publishAt
does not match the weekend-essentials slot". Once the owner has resumed Instagram, set
`PUBLISH_ENABLED` to `"1"` in `wrangler.toml`, redeploy and confirm `publishEnabled: true`.

**Do not hand-convert these to epoch milliseconds.** Use
`publishAtFor(theme, "YYYY-MM-DD")` from
`workers/ig-publisher/src/slots.ts` — an hour-off conversion still schedules
successfully and simply posts at the wrong time, with nothing to catch it. The
helper also verifies the date's weekday matches the theme, so Wednesday's reel
cannot be scheduled onto a Thursday (the batch names directories by publish date,
so passing the wrong one is a realistic slip).

Run it via a temp file, not `pnpm tsx -e`: `-e` resolves relative imports from
the CWD rather than from a file, and `tsx` is not installed at the root.
(Verified working as written.)

```bash
ROOT=$(git rev-parse --show-toplevel)
cat > /tmp/slots-check.mts <<EOF
import { publishAtFor } from "$ROOT/workers/ig-publisher/src/slots.js";
for (const [t, d] of [["week-preview","2026-08-31"],["tech","2026-09-01"],
                      ["family","2026-09-02"],["live-music","2026-09-03"],
                      ["friday-night","2026-09-04"],
                      ["weekend-essentials","2026-09-04"],["weekend-essentials","2026-09-05"],
                      ["next-week","2026-09-06"]])
  console.log(t.padEnd(20), d, publishAtFor(t, d));
EOF
cd "$ROOT/apps/scraper" && pnpm exec tsx /tmp/slots-check.mts
```

(2026-09-04 carries both Friday themes — 08:00 and 17:30; 2026-09-05 is the
Saturday repeat → 09:00.) A `null` means the theme is unknown,
the date is malformed, or the weekday is
wrong — fix the input rather than working around it.

Then sanity-check before sending:

- **In the future.** The worker rejects a past `publishAt`, but catching it here
  gives a clearer error than a 400.
- **At least a few hours out.** A slot minutes away leaves no room to cancel.

### Step 4 — Push it

```bash
curl -sS -X POST "$WORKER_URL/schedule" \
  -H "Authorization: Bearer $SCHEDULE_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"posts":[
        {"id":"2026-09-07/week-preview",
         "publishAt":1788739200000,
         "videoUrl":"https://cdn.sgtoday.sg/2026-09-07/instagram/week-preview/reel-2026-09-07.mp4",
         "caption":"…the ## Caption section, verbatim…",
         "theme":"week-preview"}
      ]}'
```

`id` is `{date}/{theme}`. Re-sending an id **replaces** that entry rather than
adding a second one, which is what makes a corrected time safe to re-push.

The caption is the `## Caption` section of `caption.md` plus the `## Hashtags`
section — that is what appears under the post, so send exactly what the user
approved, not a paraphrase.

**Markdown is stripped by the worker, not by you.** Instagram renders none of it,
so `**bold**` would reach the feed as literal asterisks — the 2026-08-25 post on
sgtodaysg still shows `**Sisterhood of Speakers**` verbatim, because it was
published by hand. `captionForInstagram` handles this at publish time, which
keeps `caption.md` a reviewable source file. Send the caption as written.

A `400` returns per-post errors; fix and re-push. Report what came back rather
than assuming success.

### Step 5 — Verify and report

```bash
curl -sS "$WORKER_URL/status" -H "Authorization: Bearer $SCHEDULE_TOKEN"
```

Report `publishEnabled`, each post's state, and the next alarm time **in SGT**
(the API returns epoch ms; a raw number tells the user nothing). If
`publishEnabled` is false, say clearly that nothing will actually post.

## Inspecting and cancelling

```bash
# What is queued — one readable table (this is the one to reach for)
pnpm ig:queue

# What each slot will actually POST — caption + reel URL
pnpm ig:queue --detail
pnpm ig:queue --detail tech          # one theme
pnpm ig:queue --detail 2026-09-01    # or one date

pnpm ig:queue --json                 # raw /status, for piping

# Drop one post
curl -sS -X POST "$WORKER_URL/cancel" -H "Authorization: Bearer $SCHEDULE_TOKEN" \
  -H 'Content-Type: application/json' -d '{"id":"2026-09-07/family"}'
```

To change a time, re-schedule the same `id` — no need to cancel first.

### Replacing a scheduled reel

When a reel changes after it was queued:

1. **Re-render** the frames via `/sg-today-instagram` (`social:render-html`),
   then compose with `pnpm --filter @sg-today/scraper social:reel`. Watch the
   new mp4.
2. **Push to R2** with `pnpm --filter @sg-today/scraper social:r2-push -- --date
   {date} --platform instagram --theme {theme}`. The same key overwrites, but
   push never deletes — if the frame count shrank, delete the
   `{date}/instagram/{theme}/` prefix first (see `/sg-today-social-sync`
   "Replacing a post").
3. **Verify the CDN serves the new file**: the md5 of
   `https://cdn.sgtoday.sg/{date}/instagram/{theme}/reel-{date}.mp4` must match
   the local file's. A cached old copy is what Meta would fetch.
4. **Re-schedule the SAME `id`** with `publishAtFor`'s slot and the current
   caption — the queue stores its own caption copy, so this is also how a
   caption edit reaches the worker. Confirm `total` in the response is
   unchanged (a higher `total` means a new id was added, not replaced).

`pnpm ig:queue` reads `/status` and prints slot (SGT) / post / attempts, pulling
warnings to the top: a pending post past its slot, a post stuck in
`publishing` (same 30-minute test as the worker's `publishingTooLong`), a state
the view does not know (printed as itself, marked `!`), pending posts with no
alarm armed, dry-run mode, and a token near expiry. Captions are omitted by default —
they are ~740 chars each and three quarters of why raw `/status` is unreadable.

`--detail` adds the caption and reel URL per slot, i.e. what that slot will
actually publish. Worth checking before a slot fires, because **the queue holds
its own copy of the caption**: editing the local `caption.md` after scheduling
does not change what the worker will post. Re-schedule the same `id` to update
it. A pending post with no caption stored is flagged — it would otherwise
publish blank.

**There is no way to see the queue in the Cloudflare dashboard.** Verified
2026-08-31, and worth knowing so nobody hunts for it:

- **Cron triggers** (Settings → Trigger events) shows only the two worker-level
  crons. Post scheduling is a Durable Object **alarm**, not a cron, and only one
  alarm exists at a time — it points at the soonest pending slot.
- **DO Data Studio** (Compute → Durable Objects → Data Studio) can only query
  data written via the SQL API. This worker stores the queue with the KV API
  (`storage.put`), which lands in a hidden `__cf_kv` table that the SQL API
  explicitly cannot read.
- **A pending alarm time is not exposed anywhere** — not the dashboard, not
  `wrangler` (there is no `wrangler durable-objects` command at all), not the
  REST API (whose DO surface is two GETs returning a `hasStoredData` boolean).
  In-code `ctx.storage.getAlarm()` is the only read.

`/status`'s `nextAlarmAt` is that read, so `null` beside pending posts means the
alarm is lost and `pnpm ig:queue` says NO ALARM. **This needs a worker deployed
with #885.** An older one computes the time from the queue and shows a plausible
one even when the stored alarm is missing, which was the blind spot behind the
2026-08-31 miss.

## When something fails

`state: "failed"` carries an `error`. The useful distinction:

| Error | Meaning | Fix |
| --- | --- | --- |
| `PUBLISH_ENABLED is not 1` | Dry run — nothing posted | Set the var, re-schedule |
| `abandoned: alarm fired Nh late` | Fired too long after its slot, so it was dropped rather than posted stale | Re-schedule for a fresh slot |
| `Invalid OAuth token` | Token expired or wrong | New token via `wrangler secret put IG_ACCESS_TOKEN` |
| `container EXPIRED` | Containers die after 24h | Re-schedule |
| `interrupted mid-publish` | The run died while publishing; the post may be live | Look at the account first; re-schedule only if it is not there |
| `Media type not supported` | Reel is out of spec | Re-render; check H264 / 1080×1920 / ≤300MB |
| 5xx / 429 | Transient | The worker retries up to 6 times with backoff; watch `attempts` |

A retriable failure returns the post to `pending` and the runtime retries the
alarm. A permanent one goes to `failed` and stays — that is deliberate, so a bad
token cannot burn six attempts and then give up having posted nothing.

### The failure mode that looks like success

On 2026-08-31 `week-preview` missed its 08:00 slot and nothing reported it. The
post was neither `published` nor `failed` — it was `pending`, which looks healthy
in every field except the clock. Three things came out of it:

- **`nextAlarmAt` skipped overdue posts.** It only considered `publishAt > now`,
  so once a slot passed with the post still pending, no alarm was ever armed
  again. An overdue pending post now arms the alarm for `now`.
- **`STALE_AFTER_MS` is 20h, was 6h.** 6h was tighter than the observed GitHub
  Actions trigger drift (median 84min; recent days 3–9h), so a late alarm threw
  away a post that was still fine. What actually expires is the Graph container
  at 24h — the content does not.
- **The worker emails its own alerts** (`src/alert.ts`). Any post reaching
  `failed` sends one immediately, and an **hourly** cron sweeps for posts more
  than 30 minutes past their slot and still pending, or that long in `publishing`,
  re-arms the alarm and emails. Needs `RESEND_API_KEY` and `ADMIN_EMAIL` as worker
  secrets; without them alerts log loudly rather than sending, so check the
  worker log if you expected mail.

Manual equivalents of the sweep:

```bash
# Alert + re-arm anything overdue (what the hourly cron calls)
curl -sS -X POST "$WORKER_URL/sweep-stuck" -H "Authorization: Bearer $SCHEDULE_TOKEN"

# Re-arm only, no email
curl -sS -X POST "$WORKER_URL/run-due" -H "Authorization: Bearer $SCHEDULE_TOKEN"
```

**`wrangler deploy` resets the vars to the `wrangler.toml` values**, and
`PUBLISH_ENABLED` is `"0"` there while Instagram is paused.
Deploy with the mode you want, `--var PUBLISH_ENABLED:1` or `:0`, then check
`publishEnabled` in `/status`.

## What this skill does not do

- **Generate posts** → `/sg-today-weekly-batch`
- **Upload to R2** → `pnpm --filter @sg-today/scraper social:r2-push` (`/sg-today-social-sync`)
- **Other platforms** → `/sg-today-social-publish` (RedNote), `/sg-today-fb-groups` (Facebook group posts)
- **Re-render a reel** → re-render the frames via `/sg-today-instagram` (`social:render-html`), then `pnpm --filter @sg-today/scraper social:reel`

Instagram-only is a licence constraint, not a scope choice: the reel's audio bed
comes from the Meta Sound Collection, which may only ship in content published to
Meta products. Scheduling that file anywhere else would breach it.
