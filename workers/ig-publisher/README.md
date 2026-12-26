# sgtoday-ig-publisher

Publishes reviewed Instagram reels at scheduled times via the Instagram Graph API.

## ⚠️ This worker publishes publicly with no human in the loop

Owner's decision, 2026-08-26 — the human gate moves earlier: reels are reviewed
before being scheduled, then posted unattended.

`PUBLISH_ENABLED` is the kill switch. It is **`"0"` in `wrangler.toml` and on the
live worker since 2026-12-25, while Instagram is paused, so nothing is
published.** With any value but `"1"` the worker logs what it would have posted
and marks the post failed with a dry-run reason. To resume, set it to `"1"` and
redeploy.

## Why Durable Object alarms rather than a cron trigger

A cron fires on a fixed schedule and has to be edited in the dashboard. An alarm
fires at an **exact** timestamp, is set programmatically when the schedule is
pushed, and retries itself on failure (6 attempts, exponential backoff).
SQLite-backed Durable Objects are available on the Workers **free** plan.

## Why containers are built at publish time, never in advance

A Graph API media container **expires 24 hours after creation**, while the
schedule runs a week out. So the DO stores the ingredients — public video URL and
caption — and runs all three Graph steps back to back when the alarm fires:

1. `POST /{ig-user-id}/media` with `media_type=REELS` → container id
2. `GET /{container-id}?fields=status_code` → poll until `FINISHED`
3. `POST /{ig-user-id}/media_publish` → published

## Why the video must be a public URL

Meta's servers **fetch** the file; there is no binary upload. Ours are served
from `https://cdn.sgtoday.sg` (R2 + custom domain) — verified anonymous 200,
correct `Content-Type`, and range requests honoured.

## Setup

**Deploy BEFORE setting secrets.** `wrangler secret put` fails on a worker that
has never been deployed ("the latest version of your Worker isn't currently
deployed"), so the order matters:

```bash
cd workers/ig-publisher
pnpm install
wrangler deploy                       # creates the worker + the SQLite DO namespace

wrangler secret put IG_ACCESS_TOKEN   # long-lived Instagram token (the SEED — see below)
wrangler secret put SCHEDULE_TOKEN    # any strong random string: openssl rand -base64 32
wrangler deploy                       # redeploy so the secrets are bound
```

`SCHEDULE_TOKEN` is not issued by anyone — it is a password you invent, gating
the scheduling API (which can trigger a public post).

## Token rotation — why this exists

Long-lived Instagram tokens last **60 days and never renew themselves**. Without
rotation the publisher dies ~2 months after setup, and it dies the quiet way: the
alarm fires, Graph rejects the token, the post is marked failed, and nobody
notices because the whole point of this worker is that nobody watches it.

A weekly cron (`[triggers]` in wrangler.toml, Mondays 02:00 UTC) calls
`refresh_access_token`. Weekly rather than monthly because the window is
one-sided: a token must still be **valid** to be refreshed, and once it lapses
recovery means redoing the Meta dashboard flow by hand. Weekly leaves ~8 attempts.

**A Worker cannot rewrite its own secret** — `env` bindings are static. So
`IG_ACCESS_TOKEN` is the SEED and rotated tokens live in the Durable Object's
storage, which already exists for the schedule (no KV namespace, no extra
binding, no latency on the publish path). The store is read FIRST; preferring the
secret would silently keep using a token drifting toward expiry.

`/status` reports `tokenDaysLeft` and `tokenRotated`. `POST /refresh-token`
forces one.

`IG_USER_ID` is in `wrangler.toml` (`17841438439411131`, sgtodaysg) — public
information, not a secret.

**Two ids exist for the same account and the wrong one fails at publish time.**
`/me` returns `28287291274216517`, an app-scoped identity. Graph resource paths
use `17841438439411131` — verified 2026-08-26: `/17841438439411131/media`
returned the account's posts, and Meta's own pagination URLs are built with it.
Config holds the resource id; `/me` is only a token liveness check.

⚠️ **Redact tokens before pasting Graph API output anywhere.** Paginated
responses embed the full `access_token` in their `next` URL, so a copied
response leaks it. Rotate the token in the Meta dashboard if that happens.

For local work put the two secrets in `.dev.vars` (gitignored) and run
`wrangler dev`.

`wrangler deploy` takes `PUBLISH_ENABLED` from `wrangler.toml`, where it is `"0"`:
the worker runs, and nothing is posted. To publish for real set it to `"1"` first.

## API

All routes except `/health` need `Authorization: Bearer $SCHEDULE_TOKEN`.

| Route | Method | Purpose |
| --- | --- | --- |
| `/health` | GET | Liveness, unauthenticated |
| `/schedule` | POST | `{posts:[{id, publishAt, videoUrl, caption, theme}]}`. Validates all posts and rejects the batch on any error. Re-sending an `id` replaces it |
| `/status` | GET | `publishEnabled`, `nextAlarmAt` (the alarm that is armed, or null), and every post's state |
| `/cancel` | POST | `{id}` — remove a queued post |
| `/refresh-token` | POST | Force a token refresh; the weekly cron calls this |

`publishAt` is epoch **milliseconds**.

## Guards

- **Validation at schedule time**, not publish time — a bad URL fails while a
  human is still watching, rather than hours later.
- **Staleness cut-off** (`STALE_AFTER_MS`, 20h): a post whose alarm fires much
  later than its slot is abandoned, not published. An outage must not push
  Friday's reel out on Sunday.
- **Retriable vs permanent errors** are distinguished: 5xx/429 return the post to
  `pending` for the runtime to retry; a bad token or rejected media goes straight
  to `failed`, so it cannot burn six attempts and then give up anyway.
- **Attempt ceiling** matches the alarm retry budget (6).
- **Interrupted publish** (#106): a post still in `publishing` when an alarm
  starts was left by a run that died before its final save (a deploy, a reset,
  a storage error). It is marked `failed` with an alert, not retried, because
  that run may already have published it. The hourly stuck sweep and `/run-due`
  pick up a post that has been `publishing` for over 30 minutes, counted from
  `publishingSince` (the slot, for posts stored without it), as well as an
  overdue `pending` one.

## Tests

Logic lives in `src/graph.ts` and `src/schedule.ts`, both free of Workers
runtime dependencies so they run under plain vitest.
`stuck-publishing.test.ts` drives `IgScheduler` itself against an in-memory
storage, with every fetch stubbed:

```bash
pnpm --filter @sg-today/ig-publisher test
```
