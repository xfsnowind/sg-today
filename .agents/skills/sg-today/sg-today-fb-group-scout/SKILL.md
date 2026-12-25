---
name: sg-today-fb-group-scout
description: Find more Singapore Facebook groups for SG Today's weekly group posts, read each candidate's About page and rules, join the ones the owner approves (as the Sgtoday Page, public groups only), and register every joined group in `FB_GROUPS` (`apps/scraper/src/social/fb-groups.ts`) with a test, so `/sg-today-fb-groups` starts writing for it. Use for "find more FB groups", "more local community groups", "join some Facebook groups for us", "找更多新加坡的 Facebook 群", "加几个 FB 群", "add this group to FB_GROUPS", or when a results review retires a group and a replacement is needed. Drives the owner's logged-in Chrome through the web-access CDP proxy, in tabs it opens itself. Never posts, never joins a private group, never answers a group's membership questions.
---

# SG Today — Facebook group scout

`/sg-today-fb-groups` writes one post per group in `FB_GROUPS`. This skill grows
that list: **search → read rules → owner approves → join → register in code**.
The first run was 2026-11-02 (two rounds, 65 terms, ~700 groups, 8 joined); its
findings are in `docs/marketing/strategy/overview.md` → Facebook Plan. Read that
first so you don't re-search the same dead ends.

## Hard rules (owner, 2026-11-02)

- **Public groups only.** Never join a private group, even a promising one.
- **Never answer membership questions or agree to rules on the owner's
  behalf.** `fb_join.py` stops at any dialog.
- **Only register a group the Page can post in now** (owner, 2026-12-01). A
  join that ends at questions, a participant review or a click that does not
  register is not waited on: leave the group out of `FB_GROUPS`, add it to
  `DROPPED_FB_GROUPS` with the reason, and never propose it again.
- **The posts exist to bring readers to sgtoday.sg** (owner, 2026-12-01), not
  to promote events. A group whose rules ban links is skipped; one whose rules
  ration posts per event serves the goal poorly — say so in the shortlist.
  Buy/sell groups are skipped even when the name says "neighbours" (#4 had
  become one).
- **Join only the list the owner approved this run.** Searching and reading
  About pages is read-only and needs no approval; joining does.
- **Tabs:** only tabs this skill opened via the proxy (`/new`); record the
  owner's `/targets` first and never touch them; `/close` yours at the end.
- **Never post, comment, react or message.** Never log in.
- A Join click that does not register after the script's three rounds is not
  tried again: hammering looks like a bot. The group is dropped (above).

## Step 0 — Browser

Load the `web-access` skill, run its `check-deps.mjs --browser chrome`, and show
its 温馨提示 verbatim. Facebook must already be logged in as the identity that
posts (the Sgtoday Page); if a page shows a login wall, ask the owner to log in.

**Find the right Chrome profile first** (owner, 2026-11-28). The owner runs
several Chrome windows with different profiles in one Chrome process, and
`/new` opens its tab in the most recently used window — whichever profile was
last clicked. `/targets` gives each tab's `browserContextId` (one per profile):
the SG Today profile is the context holding the owner's own Facebook /
`creator.xiaohongshu.com` tabs. After `/new`, re-read `/targets`; if the new
tab's `browserContextId` differs, `/close` it, ask the owner to click a window
of the SG Today profile, and retry. A login wall in the wrong profile is not a
logged-out Facebook.

Open one background tab, patch `requestAnimationFrame` (Chrome freezes it in
background tabs and Facebook's buttons then no-op), and save its id:

```bash
W=/tmp/fb-scout; mkdir -p $W
curl -s -X POST --data-raw 'https://www.facebook.com/groups/feed/' http://localhost:3456/new \
  | python3 -c 'import sys,json;print(json.load(sys.stdin)["targetId"])' > $W/tab.txt
```

## Step 1 — Search (read-only)

Write terms, one per line, to `$W/terms.txt`. Use estate names plus a
qualifier ("tampines residents", "yishun community", "sengkang parents") and
topics ("singapore kids activities", "singapore weekend events"). Skip what
the Facebook Plan already says is dead: west and central estates (Clementi,
Jurong, Bukit Batok, Bishan, AMK, Toa Payoh, Queenstown, Bukit Merah) have no
usable residents' group, and tech has no active group. Skip every group in
`DROPPED_FB_GROUPS` (`apps/scraper/src/social/fb-groups.ts`).

```bash
S=.claude/skills/sg-today-fb-group-scout/scripts
python3 $S/fb_search.py $W/tab.txt $W/terms.txt $W/search.jsonl
```

Dedupe by URL, then shortlist: **public**, ≥ ~2K members, ≥ ~2 posts a day,
and actually in Singapore. Look-alikes are common and must go: "Bukit Indah"
is Johor, "Queenstown Community" is NZ, "Fernvale Community Association" is
Queensland, "SENGKANG INFO" is Sulawesi, some "Woodlands" groups are Texas.
Drop rental, buy/sell, BTO-renovation and group-buy groups.

## Step 2 — Read the About page and rules (read-only)

```bash
python3 $S/fb_about.py $W/tab.txt $W/ids.txt $W/about.jsonl
```

Per candidate, note: location, members, posts last month, admins' purpose
line, every rule, and the pinned/"Note" text (Punggol Coast's "voted No to
commercial post" was in the description, not the rules). Classify:

| Verdict | When |
|---|---|
| **Fits** | purpose covers events / activities / what's on; no rule against our post |
| **Skip — no link** | promotion, commercial posts or links banned: the post would bring no one to sgtoday.sg (owner, 2026-12-01; #2 and #12 were dropped for it) |
| **Ask admins first** | "contact the admins for permission" → do not join until the owner has asked |
| **Skip** | private, no self-promotion and off-topic for a list, one estate's residents only, a business network, or not Singapore |

## Step 3 — Owner approves

Report the shortlist in Chinese as a table: group, members, posts/month, the
rules that matter, verdict, and which existing group it overlaps (same estate
or same audience). Ask which to join. Stop here until they answer.

## Step 4 — Join

```bash
python3 $S/fb_join.py $W/tab.txt <id> <id> ...
```

`JOINED`, `DIALOG` (questions or rules) or `NOT JOINED`. Read the printed
`btn` too: until #883 item 7 is fixed a request that waits for approval also prints
`JOINED`. Only a group whose `btn` says `Joined` is registered; every other one goes
to `DROPPED_FB_GROUPS` (`fb-groups.ts`) with the reason. The run stops at the first `DIALOG`: run it again for the ids after it.
`SKIP` means the page has no Join button (already joined or requested): read the
printed state. Then `/close` the tab.

## Step 5 — Register in `FB_GROUPS` (TDD)

For each joined group, ADD an entry to `apps/scraper/src/social/fb-groups.ts`.
The fields are documented on `FbGroup`; the existing entries are the examples.

- `n` = the next number; `slug` short and unique; `url` exactly as the group's
  page (`https://www.facebook.com/groups/{id or vanity}/`).
- Rules → flags (a group that bans links is not registered — see Step 2):
  no hashtags; English only; CAPS audience line; price required; repost gap
  (`repostGapDays`, always with `postBy: "thu"`; a test pairs them).
  Quote the rule in a comment above the flag, and put the date the rules were
  read in the comment above the group (`// … rules read 2026-MM-DD`).
- `audience`: `events` / `kids` / `neighbourhood`, or a theme — `nightlife` /
  `arts` / `fitness` / `food` — whose `link.landing` is that category's
  weekend page (`weekend/music`, `weekend/arts`, `weekend/sports`,
  `weekend/food`); a new theme needs an `FbAudience` value and a row in
  `/sg-today-fb-groups`' pick table. A neighbourhood group needs
  an `area`; if its estates are not covered by `areaOf`, ADD an area (a new
  `FbArea` value, its regex, and its `{tag}` in `fb-pool.ts` `AREA_TAG`), with
  tests for venues in and out of it.
- `slot`: spread posts over Mon–Fri so one day does not carry most of them.
  The day decides the list (`scopeOf`). A group that posts at once and has no
  repost gap can take a week list (Monday or Tuesday, `landing: "week…"`); a
  group with admin approval or a repost gap takes the weekend list (Wednesday
  to Friday, `landing: "weekend…"`), and with approval posts early (Wednesday).
- `sharesMembersWith` both ways for groups over the same estate.
- `angle`: a lead no other group of the same audience already has.

Write the failing test first in `tests/social/fb-groups.test.ts`
(the slug list test, plus one per rule that changed a flag), watch it fail,
then add the entry:

```bash
cd apps/scraper && pnpm vitest run tests/social/fb- && pnpm lint && pnpm tsc --noEmit -p .
```

Then update the Facebook Plan in `docs/marketing/strategy/overview.md` (groups
joined, groups skipped and why, the dead-end searches), and the project memory
note on FB groups.

## Report (in Chinese)

Joined (registered in `FB_GROUPS`) / stopped at questions or not joined (added
to `DROPPED_FB_GROUPS`, not waited on) / skipped and why; the search terms that
turned up nothing. Changes are not committed unless the owner asks.

## Does not

Post, comment or message; join a private group; answer join questions; write
the week's posts (that is `/sg-today-fb-groups`); push.
