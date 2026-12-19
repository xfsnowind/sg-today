# FB group posts: week of 14 Dec 2026

The second week of week lists: #3, #10, #11 and #13 list Mon 14 – Sun 20 Dec (or Tue–Sun) and link to `/events/week…`; #5, #7, #14, #15 and #16 list Fri 18 – Sun 20 Dec. Still the school holidays, so the week lists carry weekday daytime picks for kids. Hooks come from the events: The Story of Studio Ghibli opens at Gardens by the Bay on Sat 19 Dec, Numberblocks plays Sands Theatre from Wed, Christmas concerts run through the week, and BTS plays the National Stadium on Thu, Sat and Sun — sold out, so the posts point to the free Feel Alive Zone instead.

Written on Sat 12 Dec, two days before the first slot.

**Updated Tue 15 Dec.** The All About network (#1, #14–16) rewrote its group pages and rules (https://expatsg.com/rules), and three things changed this week:

- **#14 added for Wed 16 Dec.** This README had skipped it for a "last post Sat 12 Dec", but that post was `missed` (the Mac was asleep) and never went up; its last post was Wed 2 Dec. The pool had read last week's `- Post on:` line. It now counts from when a post actually went up (`lastPostedDate`), so a miss no longer holds a group back.
- **#15 (Fri) and #16 (Thu) moved to Wed 16 Dec.** The rules now say "For events, send it in days or weeks before, never hours before" and "On a Friday evening it waits behind a few hundred others"; their 3–4 Dec posts were still pending on 10 Dec, after their weekend. The network posts on Wednesday from now on, due by Thursday (`postBy`). Only the `- Post on:` lines changed.
- Checked in Chrome on 15 Dec: #1 has 8 posts published, #14, #15 and #16 one each (the 2–4 Dec posts), with nothing pending and nothing declined.

**Updated Thu 17 Dec.** Two posts failed and are re-armed for the same evening:

- **#10 failed on Mon 14 Dec at 12pm.** Facebook showed "Couldn't Upload Photos" for `photo-10-1.jpg` and `photo-10-2.jpg` (both plain 1089×720 JPEGs) and the composer sat at "Posting" (`_failed-10.png`). Checked in the group on 17 Dec: nothing published since the 7–13 Dec post, nothing pending, nothing declined, so it never went up. Reposted as a Thu 17 – Sun 20 Dec list: Unplugged (Wed 16 Dec) is over and Abyssal Art-venture is full (NLB shows a waiting list only), so both came out of the post and the card; Stay In Control now has 29 seats. `photo-10-2.jpg` is Monkey Goes West (copied from `photo-7-2.jpg`).
- **#5 failed on Thu 17 Dec at 5.20pm before anything was typed.** The publisher's own Chrome tab was gone 9s after `/new` ("No target with given id found"; the same happened to #4 on 20 Nov). Checked in the group: the newest published post is the 11–13 Dec one, nothing pending or declined. Its file is unchanged.
- Both failed results were taken out of `_published.json` (it said "it MAY be up" for #10, so `--due` would never retry) and the week was re-armed.

| # | Group | Post on | File | Image | Link / UTM campaign |
|---|---|---|---|---|---|
| 1 | All About Singapore - Events | **skipped this week** (repost gap; last post Sat 12 Dec) | — | — | — |
| 3 | Sengkang & Punggol Neighbours | Tue 15 Dec, 10am (group's best: 8–9am) | `3-sengkang-punggol-neighbours.md` | `card-3-ne.png` | `sk-pg-neighbours` → `/events/week` |
| 5 | Great Activities For Kids in Singapore | Thu 17 Dec, 5pm (group's best: 8–9pm); the 5.20pm try failed, re-armed for the evening | `5-great-activities-for-kids.md` | `card-5-kids-outdoor.png` | `kiddygreat` → `/events/weekend/family` |
| 7 | Kids & Family Events in SG | Fri 18 Dec, 12–1pm | `7-kids-family-events-sg.md` | `card-7-kids-shows.png` | `kids-family-events` → `/events/weekend/family` |
| 10 | SG Parents (With Primary School Children) | ~~Mon 14 Dec, 12–1pm~~ (failed) → Thu 17 Dec evening, Thu–Sun list | `10-sg-parents-primary.md` | `card-10-primary.png` | `sg-parents-primary` → `/events/week/family` |
| 11 | Our Tampines Hub SG | Tue 15 Dec, 10am (group's best: 8–9am) | `11-our-tampines-hub.md` | `card-11-east.png` | `tampines-hub` → `/events/week` |
| 13 | Singapore Events | Mon 14 Dec, 10am (group's best: 8–9am) | `13-singapore-events.md` | `card-13-events.png` | `sg-events` → `/events/week` |
| 14 | All About Singapore - Arts & Culture | Wed 16 Dec, 2–3pm (added 15 Dec) | `14-all-about-singapore-arts.md` | `card-14-arts.png` | `allabout-arts` → `/events/weekend/arts` |
| 15 | All About Singapore - Fitness, Sports & Recreation | Wed 16 Dec, 2–3pm (was Fri 18 Dec) | `15-all-about-singapore-fitness.md` | `card-15-active.png` | `allabout-fitness` → `/events/weekend/sports` |
| 16 | All About Singapore - Eat & Drink | Wed 16 Dec, 11am–12pm (was Thu 17 Dec) | `16-all-about-singapore-eat-drink.md` | `card-16-food.png` | `allabout-eat-drink` → `/events/weekend/food` |

Every link uses `utm_source=facebook&utm_medium=group&utm_content=2026-12-w3`. Earlier weeks were `2026-10-w4` … `2026-12-w2`.

## How to post

Not armed yet. On your go-ahead: `pnpm social:fb-publish -- --arm output/social/fb-groups/2026-12-14` (from `apps/scraper`). The first slot is #13 on **Mon 14 Dec at 10am**, so arm by Sunday night. The launchd job then posts each one at its slot as the Sgtoday Page, with its card and photos (`photos.json`; #11 has two, the rest three).

- **#15 and #16** post for the first time since 4 and 3 Dec. Those posts were still "pending approval" on 10 Dec. By 15 Dec both were published and nothing was declined (`/my_posted_content`, `/my_pending_content`, `/my_declined_content`).
- **Re-arm after the 15 Dec changes.** #14 is new, and editing #15 and #16 changed their hashes, so the armed schedule would skip all three. `--arm` keeps the posts already up (#3, #10, #11, #13) as they are.
- Editing a post after arming stops it from going up. Re-run `--arm` afterwards.

## Before posting: recheck these

- **#14 (checked 15 Dec):** The Story of Studio Ghibli opens to the public on Sat 19 Dec, 11am–7pm ("subject to change"; closed Fri for a private event). Pop after Pop is timed entry. Tubuh : Tanah shows "from $33" (standard $40 on SISTIC; the $33 tier's name did not load). Neither opera night shows a sold-out flag.

- **Tales @ Twilight (#11, #15):** online sales close Fri 18 Dec 11.59pm; on 12 Dec the 7pm paddle had **1** place left (7.45pm 26, 8.30pm 30). If 7pm fills, the posts still list the other two. Weather-dependent.
- **Seats (registration required), on 12 Dec:** Read, Imagine & Create! at Tampines **9** (#11), Abyssal Art-venture **12** (#10), Little Bookworms Club at Punggol 29 (#3), Silent Reading Book Club 26 (#11), Stay In Control 37 (#10), Preserving our heritage foods 42 (#16), Cerita Kita Sengkang 48 (#3), Community Fish Market Tour **9 of 10** (#16).
- **Sales that close before the weekend:** Léoville Barton tasting (Fri 12pm, #16 posts Thu), The Art of Japanese Tea (Sat 10.47am).
- **Meetup RSVP caps:** Brompton ride 40, Fort Canning lights walk 40, Jurong Lake Gardens walk 50 (#15). Auto-waitlist once full.
- **Studio Ghibli (#3, #5, #7, #10, #13):** public opening Sat 19 Dec 11am–7pm ("subject to change"; GBTB's own box says 10am). Prices are from the organiser's site, residents $39 / $29.
- **Ticketed shows** (SISTIC shows no per-tier sold-out flag): Numberblocks, Monkey Goes West, Crazy Christmas Jam, SSO Pops, Étoile, Evangelion, Tubuh : Tanah, Nam Hwa Blaze.
- **Outdoors / weather:** Earth in a Day (#5), Brompton ride, the three walks (#15), Escape from St John's Island, the kayaking trail (#5), the BTS Feel Alive Zone (#11, #13).

## Data notes

- Pools: 350 events overlapping Fri 18 – Sun 20 Dec (`_pool.txt`) and 455 overlapping Mon 14 – Sun 20 Dec (`_pool-week.txt`), after the availability checker dropped what it found full, gone or online.
- Four subagents checked 92 candidates on the organisers' own pages on 12 Dec (SISTIC event-detail API, Esplanade, Live Nation / The Kallang for BTS, Gardens by the Bay, NParks, Mandai, Sentosa's page data, nlb.libcal.com, onePA, Eventbrite JSON-LD, Meetup, Luma). **onePA was readable this week** (no Incapsula challenge).
- DB facts that were wrong and are corrected in these posts:
  - The Story of Studio Ghibli: closed Fri 18 Dec for a private event, public from Sat 19 Dec (the DB had Fri); West Lawn; residents $39 / $29.
  - BTS 'Arirang': Thu 17, Sat 19, Sun 20 and Tue 22 Dec at 7pm, all sold out (Live Nation).
  - Numberblocks: Wed–Fri 3pm & 7pm, Sat–Sun 11am, 2.30pm & 6pm, from $58 (the DB's top of $148 is not a tier); all ages, everyone ticketed.
  - Monkey Goes West: Tue–Thu $55–105, Fri–Sun $60–120; ages 5+.
  - Christmas Classics at Capitol: only It's a Wonderful Life (Tue 7pm) falls in the week; Home Alone is on 23 Dec.
  - SSO Pops: Thu **and** Fri 7.30pm (the DB had one night).
  - Crazy Christmas Jam: weekday $108–158, weekend $138–178; Singtel Waterfront Theatre (the DB had no venue).
  - Spark!Lab: weekdays 2–8.30pm, weekends 10am–8.30pm (the DB had 10am–8.30pm daily).
  - Digital Canvas of Yesteryears: not open on Sat 19 Dec; Tue–Thu 10am–5pm, Fri 10am–3pm.
  - The Monkey and the Turtle: moved on 9 Dec to Programme Zone 2 (Level 3), Harbourfront Library.
  - Cerita Kita, Sengkang: the poster says ages 4–8 (the tier tags say 4–12); the post follows the poster.
  - Tales @ Twilight: three 45-minute paddles at 7pm, 7.45pm and 8.30pm, $45 non-member, 12+ (the DB's 5.30–9.30pm is report-in to end).
  - Community Fish Market Tour: at Toa Payoh Vista Market, 74 Lorong 4 (not Toa Payoh Central CC).
  - Gardens-A-Glow: Earth in a Day is a continuous trail 7.30–10pm (last entry 9.30pm), not set show times.
  - Brompton Christmas Ride: free (the DB's $300 was a "$300 off a new bike" line; the Meetup price fix landed today, `ec60d8ba`).
  - Christmas Focaccia workshop: $120 only (the $60 tier is gone).
  - Eventbrite prices in the posts include booking fees where the page shows them (Japanese tea $95.92, BodyCombat $6.34, Afro Dancehall $43–51).
- Left out:
  - **Closed or residents-only:** RiverParc Movie Night (Punggol RiverParc residents, sales closed 9 Dec), the Tampines Changkat AAC Christmas lights tour (sales closed 11 Dec), Beary Fun Gymnastics (closed 8 Dec), the Pioneer drone workshop (sold out), the Park Crescent Big Bus lights tour (a residents' network tour; sales close 13 Dec).
  - **No session in the window:** Sentosa Intertidal Exploration, Sunset Yoga (first Sunday), Zumba at Sensoryscape (second Sunday).
  - **Unverifiable:** Pokémon Day-to-Night (times and prices load dynamically), Marina Bay "A Moment to Savour" (JS shell), CIC Morning in the Park (private Meetup group), Prehistoric Planet and Zoolympix (no public price), the Gin Thye pastry tour (no address on the page).
  - **Not fit for the group:** 3 Delinquents' chef pop-up (a bar's own promotion, for #16), Trail Chats (women only, approval required), Serapong Trail (booking closes two days before #15's post), the BTS concerts themselves (sold out).
- Overlap: the three kids posts lead differently (#10 Spark!Lab, #5 Earth in a Day, #7 Numberblocks). #7 and #10 share three items (Monkey Goes West, the Gardens fair, Studio Ghibli) of eight; #5 shares only Studio Ghibli with each. #3 also leads with Spark!Lab (a neighbourhood group with no shared members). No post leads with an item from its group's last post; Cerita Kita (#3), Read, Imagine & Create! (#11) and Monkey Goes West (#7) return from last week, not as leads.
- Photos: `photos.json`, 23 photos. Swapped after viewing: the Studio Ghibli banner says "Opens Dec 18" (the public opening is the 19th); the Étoile banner prints sistic.com.sg; the St John's Island photo is Sentosights-watermarked; the Digital Canvas poster lists Fri–Sun hours the page contradicts; the Silent Reading poster carries a "Sign up now" button; the Tabletop Roleplaying poster prints its own URL (dropped, so #11 has two photos).
- Lint: `social:fb-lint` clean (8 posts, 0 findings). All eight landing pages returned 200 on 12 Dec.
- Cards: `cards.json`, rendered with `pnpm social:fb-cards -- output/social/fb-groups/2026-12-14`; every palette differs from that group's last card.

- **#14, fact-checked 15 Dec** on the organisers' pages (two subagents; More than Human through a browser):
  - Corrected: Studio Ghibli opens Sat 19 Dec, not Fri, with visitor prices $49 / $43; Monkey Goes West's Fri–Sun tier is $60–120 (the DB's $50 is a weekday tier); Nam Hwa Blaze is young performers in five Chinese opera genres, not Teochew opera alone; Fort Canning Centre's exhibition is in the Atrium and Studio@L3; A School of Fireworks is Wu Yanrong's goldfish paintings, not a fireworks show.
  - Left out: The People's Tokusatsu at MINT (ticketing page 403, no price), Diamond Creations by Van Cleef & Arpels (slot times for the weekend not readable), More than Human (spare; listed in the missed 12 Dec post), and the 2 Dec post's long runs (Fan Chang Tien, Light Forms, Flesh and Bones, the Albatross File tour).
  - Photos: the Pop after Pop banner prints nationalgallery.sg/PopAfterPop, so the first photo is Suspension's kites instead; the Tubuh : Tanah photo is the one #13 uses (no shared members).

## What to measure

- GA4 → Traffic acquisition, filtered on `facebook / group`, split by `campaign` and `content` (2026-12-w3 against w2): the second week of `/events/week…` landings for #3, #10, #11 and #13.
- #14, #15 and #16, all posted Wednesday this time: how soon each is approved (the 3–4 Dec posts took more than six days).
