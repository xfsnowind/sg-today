# FB group posts: week of 26 Oct 2026 (second test)

These are the same five groups as week 1 (`../2026-10-19/README.md`). The posts cover the Halloween weekend, Fri 30 Oct – Sun 1 Nov.

| # | Group | Post on | File | Image | Link / UTM campaign |
|---|---|---|---|---|---|
| 1 | All About Singapore - Events | **Sat 31 Oct, 8–9am** (10-day repost rule) | `1-all-about-singapore-events.md` | `card-1-events.png` | `allabout-events` |
| 2 | Singapore children's activities, programs, enrichment | Thu 29 Oct | `2-sg-childrens-activities.md` | `card-2-kids.png` | none (rules ban links) |
| 3 | Sengkang & Punggol Neighbours | Fri 30 Oct, 8–9am | `3-sengkang-punggol-neighbours.md` | `card-3-ne.png` | `sk-pg-neighbours` |
| 4 | Group Punggol Sengkang Hougang Kovan | Fri 30 Oct, 7–8pm | `4-punggol-sengkang-hougang-kovan.md` | `card-4-ne-bilingual.png` | `pg-sk-hg-kovan` |
| 5 | Great Activities For Kids in Singapore | Thu 29 Oct, 8–9pm | `5-great-activities-for-kids.md` | `card-5-kids-outdoor.png` | `kiddygreat` |

Every link uses `utm_source=facebook&utm_medium=group&utm_content=2026-10-w5`. Week 1 was `2026-10-w4`, so GA4 can compare the two weeks.

## How to post

1. Copy only the text below the `---` line. The header lines are notes for you.
2. Attach the matching card image.
3. Post as the Sgtoday Page. If a group does not allow Pages, post from a personal profile.
4. Reply to comments on the same day.

## Before posting: recheck these

- **Movies by the Beach (post #1):** the Sentosa page has an undated "cancelled due to inclement weather" notice, probably left over from 24/25 Oct. Check it again on Saturday.
- **Workshop seats (posts #3 and #4):** the NLB Marvel workshops had seats on 25 Oct (origami 38, superhero design 27, comic covers 32). They can fill up during the week.
- **Spark!Lab (posts #2, #3, #4):** it ends on 31 Oct. It does not run on Sunday.
- **The Tiger's World (posts #2 and #5):** registration is required. Check that it is still open on Thursday.

## Data notes

- Pool: 361 DB events overlapping 30 Oct – 1 Nov, plus the social availability checker (`availablePool`).
- Two subagents checked every included event against the organiser's own page or data on 25 Oct (SISTIC detail API, Sentosa Sitecore JSON, libcal, NParks, onePA, National Gallery, istana.gov.sg, and the RWS guide for HHN).
- DB facts that were wrong and are corrected in these posts:
  - JJK has no Friday show; the shows are Sat 3pm & 8pm.
  - La Traviata plays Fri/Sat 7.30pm and Sun 3pm.
  - CATS plays Sat 2/8pm and Sun 1/6.30pm.
  - Trick-or-Treat at the National Gallery runs Sat–Sun only, at $68 per parent+child pair.
  - Yoga with Dogs is $20 per pair.
  - Spark!Lab closes on 31 Oct.
  - The GBTB Sustainability Fair was last weekend.
- Left out:
  - Full: the Botanic Gardens mushroom walk and oil painting, Move like Myles, Punggol MakeIT (both sessions), and Improv Comedy.
  - Registration closed: the Big Sister's Island walk, and the Fernvale matcha workshop (closes 29 Oct, before post #3 goes up).
  - Vendors only: the Waterway RN Halloween flea market.
  - Sengkang West residents only: the Mammobus.
  - Adult or other-language programmes, for the kids groups.
- Price not confirmed (onePA hides it behind login): the Punggol CC Star Wars party. It is in posts #3 and #4 with "check the fee on onePA", and left out of #2, whose rules require a visible price.
- Cards: `render-cards.mjs` + `cards.json` (`PW_PATH=<@playwright/test path> node render-cards.mjs <out> <logo.jpg> cards.json`).

## What to measure

- GA4 → Traffic acquisition, filtered on `facebook / group`, split by `campaign` and `content` (w4 vs w5).
- Reactions and comments on each post, for both weeks.
