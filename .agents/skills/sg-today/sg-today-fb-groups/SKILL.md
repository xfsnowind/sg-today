---
name: sg-today-fb-groups
description: Write the week's SG Today Facebook GROUP posts — one post per joined group (expat events, kids/parents, Sengkang–Punggol and Tampines neighbours, and theme groups for arts, fitness and food), each in that group's own audience, area and rules, always in English, with a 1080×1350 list card and a per-group UTM link. Most groups get the coming weekend's list (posted Wed–Fri); four get the whole week's list on Monday or Tuesday, linking to the week page. Pulls the weekend and week pools (`social:fb-pool`), picks per group, fact-checks every pick on the organiser's page with parallel subagents, writes `output/social/fb-groups/{monday}/{n}-{slug}.md` + `cards.json`, renders the cards (`social:fb-cards`), downloads 0–3 event photos per post (`social:fb-photos`), gates the posts (`social:fb-lint`), and on the owner's go-ahead arms the week (`social:fb-publish -- --arm`) so a launchd job publishes each post at its slot through the owner's Chrome. Use for "generate the facebook posts", "FB group posts for next week", "写下周的 Facebook 小组帖", "facebook for this weekend", or a results review of last week's groups. Meta closed group posting to apps, so publishing drives the logged-in browser (web-access CDP proxy), as the Sgtoday Page. This replaces the old per-theme Facebook Page/Group captions that reused the Instagram reel.
---

# SG Today — Facebook group posts

**The posts exist to bring readers to sgtoday.sg** (owner, 2026-12-01), not to
promote the events themselves: the list is the reason to click, the link is
the point.

Facebook is **groups, not the Page** (since 2026-10-17): the Page reached no one,
and an event list posted into the right group is read as help, not an ad. The
group posting API is closed, so each post is text + a list card + up to three
event photos. Writing them never opens Facebook; **publishing** does, on our own
schedule (owner, 2026-11-03): `social:fb-publish` posts through the owner's
logged-in Chrome via the web-access CDP proxy, at each group's slot.

Each joined group has an entry in **`apps/scraper/src/social/fb-groups.ts`
(`FB_GROUPS`)**: URL, audience, area, which rules apply (links,
hashtags, English only, CAPS audience line, price on every item, repost gap,
last post day), slot, UTM campaign, landing page, and which groups share members. That file is
the authority — read it first; never restate a rule from memory.

The reference weeks are `apps/scraper/output/social/fb-groups/2026-10-19/` and
`2026-10-26/`: read the latest week's posts and README before writing, both for
the format and so this week does not repeat it.

## When

`scopeOf(g)` says what a group's post lists (owner, 2026-12-01; from the week
of Mon 7 Dec, `WEEK_LISTS_FROM`):

- **`week`** — groups 3, 10, 11, 13: the whole week, Mon–Sun, posted **Monday
  or Tuesday**, linking to `/events/week…`. These groups post at once and have
  no repost gap, and the week page has more on it than the weekend page.
- **`weekend`** — everyone else: the coming Fri–Sun, posted **Wednesday to
  Friday**. The All About network (1, 14–16) reviews every post by hand, in
  arrival order with no fixed wait, and needs a 10-day gap, so a Monday list
  could surface midweek. Its rules, re-read 2026-12-15
  (https://expatsg.com/rules), say "For events, send it in days or weeks
  before, never hours before", and its Thursday and Friday lists of 3–4 Dec
  were still pending after their weekend. So all four post on **Wednesday**,
  and a list is due by **Thursday** (`postBy`): a gap that runs past Thursday
  skips the week (`postDate`), and `--arm` refuses a later date
  (`postByError`). Before 2026-12-15 the gap pushed #1 to Saturday (31 Oct,
  12 Dec). The network also says "Do not send it again" (never resubmit a
  pending post: the copy goes to the back of the line and reads as spam), no
  selling or links in comments, and an unapproved post gets no message (a
  second one brings a warning, an ignored warning a ban from all four).
  The two groups that approved posts are dropped: #9 (participation review,
  2026-12-05) and #17 (its admins declined both posts, 2026-12-10). A
  `pending-approval` result does not mean the post will appear: check the
  group's `/my_pending_content` and `/my_declined_content` pages in a results
  review.

Run **Friday evening to Sunday** for the coming week, alongside the RedNote
batch. The earliest slot is **Monday 10am** (#13), so the posts must be
written, gated and armed by Sunday night. A run on Monday still saves
Monday's posts (armed past their slot, they go up at once and catch up until
Tuesday 12pm); after that they are missed — say so.
`FRIDAY` = the coming Friday (`YYYY-MM-DD`); the week folder is its Monday
(`weekDir`), e.g. Fri 2026-12-11 → `fb-groups/2026-12-07/`.

If the folder already has posts, list them and ask: overwrite / cancel
(default cancel). A post may already be up.

## Step 1 — Pool and dates

```bash
cd apps/scraper && pnpm social:fb-pool -- --weekend {FRIDAY}
```

It writes `_pool.json` + `_pool.txt` for the weekend (Fri–Sun) and
`_pool-week.json` + `_pool-week.txt` for the week lists (Mon–Sun) — one line per
event, `{NE}` marks
Northeast venues and `{E}` east ones (Tampines, Pasir Ris, Simei, Bedok) — read from where the event is held; the onePA organiser in
brackets counts only when the place is a bare room, court or block, or carries the organiser's name — `<…>` NLB audience tiers, `RUNNING` = started before the
window (`RUNNING all week` in the week pool) — after dropping what the source page shows as full / gone / online, and
prints each group's **list (`[week list]` / `[weekend list]`), post date and time** — the slot weekday, pushed later by the repost
gap, or `SKIP this week` (repost gap). The gap counts from when the group's last post went up, as `--arm` does (`lastPostedDate`: every earlier week's
`_published.json`, else its `_schedule.json`, else a hand-posted week's `- Post on:`). A missed post never went up and does not count: until
2026-12-15 the pool read last week's `- Post on:` lines, and on the week of 14 Dec it skipped #14 for a 12 Dec post that was missed. Use those dates and times; a skipped group gets no post this week.
The time is the group's slot moved into the Mac's hours, **10am–6pm SGT**
(owner, 2026-11-28; `postTime` in `src/social/fb-schedule.ts`): a slot before
10am posts at 10am, one after 5pm at 5pm, on the same day, and the pool prints
e.g. `5pm (group's best: 8–9pm)`.

The pool is a pointer, not facts. Stored times are often run bounds (SISTIC) or
stale, and a row with a day but no clock time has none stored (Sentosa); prices
are often missing.

## Step 2 — Pick per group

Pick a `weekend` group's list from `_pool.txt` and a `week` group's from
`_pool-week.txt`, by its `audience`, `area` and `angle`:

| Audience | Picks |
|---|---|
| `events` | island-wide, marquee shows first (with prices), then free/outdoor; 8–10 items |
| `kids` | ages ~4–12 with a parent; free first; a named time and place for each |
| `neighbourhood` | only venues tagged with the group's `area` — `{NE}` for `northeast`, `{E}` for `east` — plus at most one island-wide big day (e.g. an Istana open house); kids / teens & adults groups. Fewer than 4 area picks after the fact-check → skip the group this week and say so |
| `nightlife` | after dark only: starts 7pm or later, or runs past 10pm, Fri and Sat nights first — concerts, DJ / club nights, late shows, night markets and festivals; ticket price on each; 5–8 items |
| `arts` | exhibitions, theatre, dance, film, talks and readings (the group's description since 2026-12-15 also names concerts and workshops; leave the marquee concerts to #1); a long-running exhibition is not in two posts in a row (the network: "once now, once about a month later (rewritten), and once in the week of the event"); 6–8 items |
| `fitness` | things to take part in, not watch: runs, rides, outdoor classes, guided walks and open sports sessions with public sign-up; no term-long onePA interest groups or gym passes |
| `food` | food events, not restaurants: food festivals, night markets, tastings, food tours and cooking classes; no venue's own promotion |

Theme audiences (`nightlife`, `arts`, `fitness`, `food`, since 2026-11-30): the pool's category
tags are noisy (onePA karaoke is tagged `music`, a gym pass `sports`), so pick
by what the event is, not by its tag. **Fewer than 4 real picks after the
fact-check → skip that group this week and say so**; a thin themed list reads
as filler. A theme group links to its category page (`link.landing`), and its list
must not lead with the item #1 leads with (`sharesMembersWith`). Groups 14–16
are the All About Singapore network, the same admins as #1: "the group name is
the rule", and a ban there is a ban in #1 too, so an arts post carries only
arts, a food post only food events.

**Week lists** (`week` groups): order the items by day, Monday first, and
use the weekdays where the pool has them — evening talks and shows, library
programmes, and in the school holidays (late Nov – Dec, June) daytime kids'
sessions. The weekend can still carry most of the list; a neighbourhood
group's weekday picks are often few. Drop a weekday item whose day is past by
the post time (a Tuesday post does not list Monday).

Rules of thumb that came from the reference weeks:

- **Drop** vendor-booth listings ("Booth Rental", "For Vendors Only"),
  residents-only programmes for another estate, programmes in another language
  or for one community where `englishOnly`, anything whose
  registration closes before the post date (compare a row's
  `(sign-up closes …)` tag with this group's own post date), and NLB rows whose audience tiers
  are adults only for a kids group.
- **Different lead per group.** Groups with `sharesMembersWith` get different
  order and wording. There are three kids groups and one Page posting into all
  of them, and Facebook flags a Page that pastes the same list around: each
  kids post follows its own `angle` (outdoors first, shows with prices,
  primary-school 7–12), and no two of them share a lead item or more than half
  their items.
- **Not last week's list.** A group's post must read as new against its last
  post; recurring programmes can return, but not as the lead.
  `repost-not-rewritten` fails > 0.6 similarity with the week before only. With a
  10-day gap the All About network's last post is older, so compare those yourself.
- Use a seasonal hook when there is one (Halloween, Deepavali, school
  holidays), from the events themselves.

Keep ~20% spare picks per group: the fact-check drops some.

## Step 3 — Fact-check every pick on the organiser's page

Dispatch **two or three `general-purpose` subagents in one message** (model
`sonnet`), split by source family — ticketed (SISTIC / Esplanade / Sentosa /
RWS / MBS) and community (NLB / NParks / onePA / National Gallery / GBTB). Write
each list to a scratch file (`#id | title | DB times | DB price | URL without
UTM`) and brief:

```
Fact-check Singapore events for Facebook group posts covering {FROM} – {TO}
(SGT; Mon–Sun for the week lists, Fri–Sun for the rest). Read-only. List: {file}. DB values are often wrong (SISTIC start
= run bound; a day without a time = none stored, find it; missing prices).
For EACH event open the organiser page (WebFetch, or curl with the SG Today user
agent of `apps/scraper/src/lib/fetch/fetch.ts`, never a browser's;
SISTIC: its event-detail data; Sentosa: the page's Sitecore JSON; RWS for HHN-type
events). Blocked → say so, never guess. Report per event: real sessions within
those dates (SGT), venue (+ room/level), price in SGD as shown, registration (walk-in /
required + seats left / closed / residents-only), audience or age rating, one
factual line from the page, and CONFIRMED / CORRECTED (what changed) /
UNVERIFIABLE (why). ≤ 900 words.
```

Then apply every correction. Drop anything closed, full, sold out or
UNVERIFIABLE on a fact the post would print; where `priceRequired`, drop items
with no confirmed price. Keep a list of what was corrected and dropped — it
goes in the README.

## Step 4 — Write the posts

One file per posting group: `fb-groups/{monday}/{n}-{slug}.md` (`n`, `slug`
from `FB_GROUPS`). Header (notes for the person posting), a `---` line, then
exactly the text to paste:

```markdown
# {group name}

- Group: {group url, exactly as in FB_GROUPS}
- Post on: **{Ddd D Mon}, {post time as fb-pool prints it}** {why, if the date moved}
- Image: `card-{n}-{short}.png`
- {rules applied / how this differs from the group it shares members with}

---

{post text}
```

`- Group:` and `- Post on: **Ddd D Mon**` are parsed (`parseFbPost`,
`postedOn`) — keep that shape.

Post text:

- First line is the hook: what + when (`Halloween weekend in Singapore, Sat 31 Oct
  – Sun 1 Nov 🎃`; a week list: `This week in Singapore, Mon 7 – Sun 13 Dec`). Where `capsAudienceLine`, the first line is the audience in
  CAPS (`FOR PARENTS OF KIDS AGED 4–12 · …`).
- Each item: emoji + name, then `day time · venue · price`, then one plain line
  on what it is or what to know (registration, age limit, bring ID). Times as
  `7.30pm`, prices as `$20–30` (SGD).
- Links: exactly the one `groupLink(g, FRIDAY)` prints (Step 1 lists them) —
  none where `link` is null, and then not even a bare `sgtoday.sg`. No
  hashtags where `hashtags` is false.
- **English only, in every group** (owner, 2026-11-03: not everyone in a
  group reads Chinese). No Chinese characters, even in groups where members
  post in Chinese; `fb-lint` fails them from the weekend of 6 Nov on.
- Close with "please check the official page before you go" (registration can
  fill up during the week).

## Step 5 — Cards

Write `fb-groups/{monday}/cards.json`: one `FbCard` per post (`fb-cards.ts`) —
`file` matching the post's `- Image:`, a palette (`bg` / `fg` / `accent`, hex)
different from last week's card for that group, a short kicker, a two-line
`title` (`<br>`, `<em>` for the accent line), and ≤ 8 `[when, what, where]`
rows **in chronological order**, short enough for one line each. Every card
carries the sgtoday.sg footer: since 2026-12-01 no registered group bans
commercial posts (`"unbranded": true` was for Punggol Coast, now dropped).

```bash
pnpm social:fb-cards -- output/social/fb-groups/{monday}
```

Fix every `✗` (a `when` wider than its column, a page taller than 1350px), then
**open every PNG** and read it.

## Step 5b — Event photos

Owner, 2026-11-03: a post reads better with real photos of its top picks than
with the card alone. Write `fb-groups/{monday}/photos.json` — `FbPhoto[]`
(`src/social/fb-photos.ts`): `file` = `photo-{n}-{k}.jpg`, `event` = the
`id` from `_pool.json` (week lists: `_pool-week.json`), `what`, and optionally `url` for a better image
— **at most 3 per post**, then add the post's `- Photos:` line under `- Image:`.

```bash
pnpm social:fb-photos -- output/social/fb-groups/{monday}
```

It takes each event's largest image (SISTIC og:image, NParks hero, …) and
fails one narrower than 600px. Then **open every photo**:

- No QR code, URL or other brand's call-to-action on any photo — the only
  call-to-action in a post is our link, and no check can see a photo's.
- Nothing that contradicts the post (a poster saying "ages 4–6" next to a post
  saying 3–8: drop the photo).
- Not the same photo in two groups that share members.
- Skip dark, blurry or logo-only images. onePA events carry no images, so
  neighbourhood posts often have only one or none — that is fine.

## Step 6 — Gate

```bash
pnpm social:fb-lint -- output/social/fb-groups/{monday}
for p in weekend weekend/family weekend/music weekend/arts weekend/sports weekend/food week week/family; do
  curl -s -o /dev/null -w "$p %{http_code}\n" https://sgtoday.sg/events/$p; done
```

`social:fb-lint` must be clean: known group, one exact UTM link (or none),
banned hashtags / Chinese / lowercase audience line, card on disk, one post per
group, `near-duplicate` between groups sharing members, `repost-not-rewritten`
against last week. Every landing page a post links to must return 200.

## Step 7 — README

`fb-groups/{monday}/README.md`, as in the reference weeks: the table (group,
post date + slot, file, image, UTM campaign), the `utm_content` tag, how to
post, **"Before posting: recheck these"** (anything that can change during the
week: seats, weather notices, registration deadlines), data notes (pool size,
what the fact-check corrected, what was dropped and why), and what to measure.

## Report (in Chinese)

Per group: post date + time, angle, item count, photos; the corrections the
fact-check made; what was dropped and why; the recheck list. Then: the files are
not committed and nothing is armed yet — ask whether to arm (Step 8).

## Step 8 — Arm the schedule (only on the owner's go-ahead)

Arming is the human gate: after it, posts go up unattended.

```bash
pnpm social:fb-publish -- --dry-run output/social/fb-groups/{monday} {n}   # any post; fills the composer, never clicks Post
pnpm social:fb-publish -- --arm     output/social/fb-groups/{monday}
pnpm social:fb-publish -- --status
```

`--arm` checks each post again (not against the other posts or last week: only
`social:fb-lint` does that), refuses a post that would go up inside its group's
repost gap or after its group's `postBy` day (`post-by: …`, the All About
network's Thursday), and writes `_schedule.json`: each post's time is its
`- Post on:` date at the group's post time plus a fixed 0–19-minute offset per
group (`src/social/fb-schedule.ts`). The post time is the slot's start moved
into `MAC_HOURS`, 10am–6pm SGT (owner, 2026-11-28: the Mac is open then): a
slot before 10am posts at 10am, one after 5pm at 5pm, so with the offset and
the 15-minute gap the last post of a day is up by about 5.30pm. On 2026-11-23's
week the 8–9am and 8–9pm slots all went up the next morning as catch-ups. The launchd job `sg.sgtoday.fb-publish`
(`apps/scraper/scripts/launchd/install-fb-publish.sh`) runs `--due` every 10
minutes (and on login / wake) and posts **at most one** post per run, at least
15 minutes after the last one:

- **Repost gap at arm time** (2026-12-01): for a group with `repostGapDays`
  (the All About network, #1 and #14–16), `--arm` counts the gap from when the
  group's last post actually went up (`_published.json`, else its armed time,
  else, in a hand-posted week with no `_schedule.json`, its `- Post on:` date;
  `--disarm` empties `_schedule.json` rather than deleting it, so a disarmed
  week's unsent posts do not count, #108; a post published by hand after a
  disarm must be recorded in that week's `_published.json` as `published`,
  or it does not count either) and fails with
  `repost-gap: … not before {day, time} SGT`. Move that post's `- Post on:`
  date or take it out of the week. On 2026-11-20 #1 was re-armed and went up
  9.5 days after its previous post; `postDate` only counts dates. When the gap
  ends after the slot on the post's own day, `--arm` moves the post to 5
  minutes after the gap (`publishAtAfterGap`, 2026-12-10), as long as that is
  still that day and before 5.45pm; otherwise it refuses as above. On
  2026-12-05 #1 and #14 were skipped because their Saturday slots fell 1 and
  8 minutes inside the gap (since 2026-12-15 a network post is never dated
  Saturday; the same-day move still applies on Wednesday or Thursday). Editing
  `_schedule.json` by hand skips this check — re-arm instead.
- A post edited after arming is skipped (re-arm). "FB post not sent" says so, at
  most hourly.
- A post whose group moved to `DROPPED_FB_GROUPS` (or out of `FB_GROUPS`)
  after arming is never posted: once due it is recorded `skipped` with the
  reason, shows that way in `--status`, notifies "FB post skipped" once, and
  the rest of the week still goes up (#109). Until 2026-12-20 such a post
  crashed every run and held back every post after it. If the group comes back
  (dropped by mistake, or its URL fixed in `FB_GROUPS`), re-run `--arm`: it
  clears the `skipped` results of the posts it arms, and `--due` sends them.
  A published, failed or missed result is never cleared.
- The Mac is not always on (owner, 2026-11-04): a late post catches up when the
  Mac, Chrome and the network are back, one every 15 minutes, until **Saturday
  12pm SGT** of its weekend (`catchUpUntil`; at least 3h after its slot; 10am
  until 2026-11-28, when the Mac's 10am opening left Friday's misses no
  window). A Monday or Tuesday week list catches up only until **12pm the next
  day** (owner, 2026-12-01), while most of the week is still ahead. After
  that it is recorded `missed`, never posted. A run with no browser or no
  network sends and records nothing, so the post stays due.
- **Held, not failed** (2026-11-20): when nothing can have gone up yet — Chrome
  or the proxy unreachable, a tab that will not open (`proxy /new` errors), or
  Facebook logged out (the group page shows a login form,
  `src/social/fb-page-state.ts`) — the post is *held*: nothing is recorded, it
  is retried every run, and a "FB post held" notification says why and how late
  it is (at most hourly per post, `HOLD_ALERT_EVERY_MINUTES`). Logging back in is
  enough; no result needs clearing. A run that crashes notifies "FB publisher
  crashed" (also hourly at most). 2026-11-19: a logout was recorded as "the Page
  is not a member" and #6 sat failed for a day, while #10 crashed three runs in
  silence and went up 21h44m late.
- A failure is never retried automatically; if Post was clicked, the result
  says the post MAY be up — look before re-posting. `_failed-{n}.png` is the
  screenshot.
- **A post goes up once** (#527, #529, #530). Just before each click on Post
  the run adds a line to `output/social/fb-groups/.fb-publish-clicks.txt`: the
  time, the post's hash and `{week}/{file}`. A post with a line there is never
  clicked again, even when `_published.json` has no result for it: the Mac went
  down at the click, an editor saved an old copy of the file over the result, or
  the week folder was copied. The next run records such a post as `failed`, "it
  MAY be up", also when it was disarmed or taken out of the week, and as
  `skipped` when the click came from another folder. Never delete the whole file.
- **To send a post again**, look in the group first. If the post is not there,
  edit two files, one after the other:
  1. Wait until `output/social/fb-groups/.fb-publish.lock` is gone. While it is
     there, a run may be posting.
  2. Open `.fb-publish-clicks.txt`, delete every line that names that post, and
     save at once.
  3. Only then open that week's `_published.json`, delete that post's entry, and
     save at once.

  The next run sends it if it is still armed and its catch-up has not ended.
  Never keep the two files open: when a run posts meanwhile, two old copies saved
  over its line and its result send that post twice.
- **Changes during a run** (#527): right before the click the run reads the week
  again. It does not click a post that was disarmed, moved, edited or armed with
  another text since the run began, or whose catch-up ended while the Mac slept.
  The log and "FB post not sent" say why, and the next run takes the post as it
  stands then.
- You can add a result to `_published.json` by hand at any time, also during a
  run:
  `"5-great-activities-for-kids.md": { "status": "published", "at": "2026-12-16T02:07:00Z" }`.
  The key is the post's full file name. `at` is UTC, Singapore time minus 8
  hours: 10.07am is `02:07:00Z`. A time in the future is reported once, "FB
  result in the future", and one more than 15 minutes ahead does not hold back
  the next post. A post you put up by hand is on record only there, so save the
  file with the results that are in it now.
- **Broken week** (#528, #529): when a week's `_schedule.json` or
  `_published.json` cannot be read, an entry of `_schedule.json` has no file,
  time or hash, or a folder with a due post is not named by a Monday (a copy,
  `2026-12-14 copy`), nothing of it goes up, the other weeks go on, and "FB week
  broken" notifies at most hourly. When you repair `_published.json`, keep the
  entry of every post that was put up by hand: a post without one goes up. Never
  delete the file or empty it. In a copy, delete the `_schedule.json`, and do
  not rename it.
- **"FB publisher stopped"**: `.fb-publish-clicks.txt` cannot be read, so no week
  goes up. Repair the file or its permissions, and keep every line.
- **"FB result not saved"**: `_published.json` could not be written, for
  example in a read-only week folder. The posts still go up, once each. Once the
  cause is fixed, a post that went up meanwhile is recorded as `failed`, "it MAY
  be up". When the click itself cannot be put on record (disk full), the post is
  held.
- Results go to `_published.json`, macOS notifications and
  `~/Library/Logs/sgtoday-fb-publish.log`.

Needs: Chrome open with the web-access debugging permission, the Page
identity active in Facebook, the Mac awake 10am–6pm on the post days.
**Several Chrome profiles are open in one Chrome** (owner, 2026-11-28), and the
proxy's `/new` opens its tab in the most recently used window — whichever
profile was last clicked. When you drive the browser by hand (dry runs,
checks), compare the new tab's `browserContextId` in `/targets` with the
context holding the owner's own Facebook tabs, and `/close` + ask the owner to
click an SG Today window if it differs. The launchd publisher cannot choose
either: a "FB post held … logged out" notice can mean the post's tab opened in
the other profile — check which window was last used before asking the owner
to log in again. Run the README's
"recheck these" list before the first slot — a full session must be edited
out (and the week re-armed) before its post goes up.

## Results review (when the user brings last week's numbers)

Append a `## Results` section to that week's README: reactions, comments,
shares per post, and GA4 sessions per `utm_campaign` / `utm_content`. After
three weeks a group with no clicks and no reactions is a candidate to replace —
propose it; changing `FB_GROUPS` (adding, retiring, or a rule re-read from the
group's About page) is a code change with its test (`fb-groups.test.ts`), and
the rules' date goes in the entry's comment.

## Does not

Arm or publish without the owner's go-ahead; post anything not armed; retry a
failed publish by itself; join groups (that is
`/sg-today-fb-group-scout`); write a Page post; reuse the
Instagram reel; push to R2 itself (that is `/sg-today-social-sync`,
`social:r2-push -- --date {monday} --platform fb-groups`, which backs up the
cards, photos and pool but never `_schedule.json` / `_published.json`); call
`pnpm generate:social`.
