---
name: sg-today-fb-groups
description: Write the week's SG Today Facebook GROUP posts — one post per joined group (expat events, kids/parents, Punggol–Sengkang neighbours, a bilingual Northeast group), each in that group's own audience, language, area and rules, with a 1080×1350 list card and a per-group UTM link. Pulls the weekend pool (`social:fb-pool`), picks per group, fact-checks every pick on the organiser's page with parallel subagents, writes `output/social/fb-groups/{monday}/{n}-{slug}.md` + `cards.json`, renders the cards (`social:fb-cards`) and gates the posts (`social:fb-lint`). Use for "generate the facebook posts", "FB group posts for next week", "写下周的 Facebook 小组帖", "facebook for this weekend", or a results review of last week's groups. Stops at files ready to paste — Meta closed group posting to apps, so a person posts them. This replaces the old per-theme Facebook Page/Group captions that reused the Instagram reel.
---

# SG Today — Facebook group posts

Facebook is **groups, not the Page** (since 2026-10-17): the Page reached no one,
and a weekend list posted into the right group is read as help, not an ad. The
group posting API is closed, so the deliverable is text + an image a person
pastes in — this skill never opens Facebook.

Each joined group has an entry in **`apps/scraper/src/social/fb-groups.ts`
(`FB_GROUPS`)**: URL, audience, area, language, which rules apply (links,
hashtags, English only, CAPS audience line, price on every item, repost gap),
slot, UTM campaign, landing page, and which groups share members. That file is
the authority — read it first; never restate a rule from memory.

The reference weeks are `apps/scraper/output/social/fb-groups/2026-10-19/` and
`2026-10-26/`: read the latest week's posts and README before writing, both for
the format and so this week does not repeat it.

## When

Run Sunday to Wednesday for the coming weekend (Fri–Sun). The earliest slot is
Wednesday (group 1), so a run after Wednesday morning loses it — say so.
`FRIDAY` = the coming Friday (`YYYY-MM-DD`); the week folder is its Monday
(`weekDir`), e.g. Fri 2026-10-30 → `fb-groups/2026-10-26/`.

If the folder already has posts, list them and ask: overwrite / cancel
(default cancel). A post may already be up.

## Step 1 — Pool and dates

```bash
cd apps/scraper && pnpm social:fb-pool -- --weekend {FRIDAY}
```

It writes `_pool.json` + `_pool.txt` (one line per event, `{NE}` marks
Northeast venues, `<…>` NLB audience tiers, `RUNNING` = started before the
weekend) after dropping what the source page shows as full / gone / online, and
prints each group's **post date** — the slot weekday, pushed later by the repost
gap read from last week's `- Post on:` lines, or `SKIP this week`. Use those
dates; a skipped group gets no post this week.

The pool is a pointer, not facts. Stored times are often run bounds (SISTIC),
00:00 placeholders (Sentosa) or stale; prices are often missing.

## Step 2 — Pick per group

Read `_pool.txt` and pick for each group from its `audience`, `area` and
`angle`:

| Audience | Picks |
|---|---|
| `events` | island-wide, marquee shows first (with prices), then free/outdoor; 8–10 items |
| `kids` | ages ~4–12 with a parent; free first; a named time and place for each |
| `neighbourhood` | only `{NE}` venues (plus at most one island-wide big day, e.g. an Istana open house); kids / teens & adults groups |

Rules of thumb that came from the reference weeks:

- **Drop** vendor-booth listings ("Booth Rental", "For Vendors Only"),
  residents-only programmes for another estate, programmes in another language
  or for one community where `englishOnly` (rule 3 of group 2), anything whose
  registration closes before the post date, and NLB rows whose audience tiers
  are adults only for a kids group.
- **Different lead per group.** Groups with `sharesMembersWith` get different
  order and wording; two kids groups lead with different things (e.g. indoor
  day-by-day vs outdoors first).
- **Not last week's list.** A group's post must read as new against its last
  post (`repost-not-rewritten` fails > 0.6 similarity); recurring programmes
  can return, but not as the lead.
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
Fact-check Singapore events for Facebook group posts covering Fri {FRIDAY} – Sun
{SUNDAY} (SGT). Read-only. List: {file}. DB values are often wrong (SISTIC start
= run bound; Sentosa 00:00 placeholders; missing prices).
For EACH event open the organiser page (curl with a desktop UA or WebFetch;
SISTIC: its event-detail data; Sentosa: the page's Sitecore JSON; RWS for HHN-type
events). Blocked → say so, never guess. Report per event: real sessions within the
weekend (SGT), venue (+ room/level), price in SGD as shown, registration (walk-in /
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
- Post on: **{Ddd D Mon}, {slot time}** {why, if the date moved}
- Image: `card-{n}-{short}.png`
- {rules applied / how this differs from the group it shares members with}

---

{post text}
```

`- Group:` and `- Post on: **Ddd D Mon**` are parsed (`parseFbPost`,
`postedOn`) — keep that shape.

Post text:

- First line is the hook: what + when (`Halloween weekend in Singapore, Sat 31 Oct
  – Sun 1 Nov 🎃`). Where `capsAudienceLine`, the first line is the audience in
  CAPS (`FOR PARENTS OF KIDS AGED 4–12 · …`).
- Each item: emoji + name, then `day time · venue · price`, then one plain line
  on what it is or what to know (registration, age limit, bring ID). Times as
  `7.30pm`, prices as `$20–30` (SGD).
- Links: exactly the one `groupLink(g, FRIDAY)` prints (Step 1 lists them) —
  none where `links` is false, and then not even a bare `sgtoday.sg`. No
  hashtags where `hashtags` is false.
- `en+zh`: each line in 中文 and English.
- Close with "please check the official page before you go" (registration can
  fill up during the week).

## Step 5 — Cards

Write `fb-groups/{monday}/cards.json`: one `FbCard` per post (`fb-cards.ts`) —
`file` matching the post's `- Image:`, a palette (`bg` / `fg` / `accent`, hex)
different from last week's card for that group, a short kicker, a two-line
`title` (`<br>`, `<em>` for the accent line), and ≤ 8 `[when, what, where]`
rows **in chronological order**, short enough for one line each.

```bash
pnpm social:fb-cards -- output/social/fb-groups/{monday}
```

Fix every `✗` (a `when` wider than its column, a page taller than 1350px), then
**open every PNG** and read it.

## Step 6 — Gate

```bash
pnpm social:fb-lint -- output/social/fb-groups/{monday}
curl -s -o /dev/null -w "%{http_code}\n" https://sgtoday.sg/events/weekend
curl -s -o /dev/null -w "%{http_code}\n" https://sgtoday.sg/events/weekend/family
```

`social:fb-lint` must be clean: known group, one exact UTM link (or none),
banned hashtags / Chinese / lowercase audience line, card on disk, one post per
group, `near-duplicate` between groups sharing members, `repost-not-rewritten`
against last week. Both landing pages must return 200.

## Step 7 — README

`fb-groups/{monday}/README.md`, as in the reference weeks: the table (group,
post date + slot, file, image, UTM campaign), the `utm_content` tag, how to
post, **"Before posting: recheck these"** (anything that can change during the
week: seats, weather notices, registration deadlines), data notes (pool size,
what the fact-check corrected, what was dropped and why), and what to measure.

## Report (in Chinese)

Per group: post date + time, angle, item count; the corrections the fact-check
made; what was dropped and why; the recheck list. Then: the files are not
committed and nothing is posted.

## Results review (when the user brings last week's numbers)

Append a `## Results` section to that week's README: reactions, comments,
shares per post, and GA4 sessions per `utm_campaign` / `utm_content`. After
three weeks a group with no clicks and no reactions is a candidate to replace —
propose it; changing `FB_GROUPS` (adding, retiring, or a rule re-read from the
group's About page) is a code change with its test (`fb-groups.test.ts`), and
the rules' date goes in the entry's comment.

## Does not

Post, schedule or open Facebook; join groups; write a Page post; reuse the
Instagram reel; push to R2 (cards are rebuilt from `cards.json`); call
`pnpm generate:social`.
