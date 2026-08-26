# sgtoday-ig-publisher

Publishes reviewed Instagram reels at scheduled times via the Instagram Graph API.

## ⚠️ This worker publishes publicly with no human in the loop

Every other publish path in this repo stops at a draft
(`sg-today-social-publish` never clicks Share). This one does not. Owner's
decision, 2026-08-26 — the human gate moves earlier: reels are reviewed before
being scheduled, then posted unattended.

`PUBLISH_ENABLED` is the kill switch and **ships as `"0"`**. In that state the
worker logs what it would have posted and marks the post failed with a dry-run
reason. Flip it to `"1"` only deliberately.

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

```bash
cd workers/ig-publisher
pnpm install

wrangler secret put IG_ACCESS_TOKEN   # long-lived Instagram Graph token
wrangler secret put SCHEDULE_TOKEN    # shared secret for the scheduling API
wrangler deploy
```

`IG_USER_ID` is in `wrangler.toml` (`17841438439411131`, sgtodaysg) — it is
readable from the public profile API, so it is not a secret.

For local work put the two secrets in `.dev.vars` (gitignored) and run
`wrangler dev`.

To go live: set `PUBLISH_ENABLED = "1"` in `wrangler.toml` and redeploy, or
override it in the dashboard.

## API

All routes except `/health` need `Authorization: Bearer $SCHEDULE_TOKEN`.

| Route | Method | Purpose |
| --- | --- | --- |
| `/health` | GET | Liveness, unauthenticated |
| `/schedule` | POST | `{posts:[{id, publishAt, videoUrl, caption, theme}]}`. Validates all posts and rejects the batch on any error. Re-sending an `id` replaces it |
| `/status` | GET | `publishEnabled`, `nextAlarmAt`, and every post's state |
| `/cancel` | POST | `{id}` — remove a queued post |

`publishAt` is epoch **milliseconds**.

## Guards

- **Validation at schedule time**, not publish time — a bad URL fails while a
  human is still watching, rather than hours later.
- **Staleness cut-off** (`STALE_AFTER_MS`, 6h): a post whose alarm fires much
  later than its slot is abandoned, not published. An outage must not push
  Friday's reel out on Sunday.
- **Retriable vs permanent errors** are distinguished: 5xx/429 return the post to
  `pending` for the runtime to retry; a bad token or rejected media goes straight
  to `failed`, so it cannot burn six attempts and then give up anyway.
- **Attempt ceiling** matches the alarm retry budget (6).

## Tests

Logic lives in `src/graph.ts` and `src/schedule.ts`, both free of Workers
runtime dependencies so they run under the scraper's vitest:

```bash
cd apps/scraper && pnpm vitest run tests/ig-publisher/
```
