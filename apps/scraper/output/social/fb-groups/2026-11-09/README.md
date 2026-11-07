# FB group posts: week of 9 Nov 2026

The posts cover Fri 13 – Sun 15 Nov. Hooks come from the events themselves: two international football friendlies at the National Stadium, the Singapore Writers Festival's opening weekend, the first Christmas crafts, and several free exhibitions in their last weekend (they close Sun 15 Nov).

| # | Group | Post on | File | Image | Link / UTM campaign |
|---|---|---|---|---|---|
| 1 | All About Singapore - Events | Wed 11 Nov, 8–9am | `1-all-about-singapore-events.md` | `card-1-events.png` | `allabout-events` |
| 2 | Singapore children's activities, programs, enrichment | Thu 12 Nov (admin approval) | `2-sg-childrens-activities.md` | `card-2-kids.png` | none (rules ban links) |
| 3 | Sengkang & Punggol Neighbours | Fri 13 Nov, 8–9am | `3-sengkang-punggol-neighbours.md` | `card-3-ne.png` | `sk-pg-neighbours` |
| 4 | Group Punggol Sengkang Hougang Kovan | **skipped**: too few Northeast events for a Fri-evening post (see Data notes) | — | — | `pg-sk-hg-kovan` |
| 5 | Great Activities For Kids in Singapore | Thu 12 Nov, 8–9pm | `5-great-activities-for-kids.md` | `card-5-kids-outdoor.png` | `kiddygreat` |
| 6 | Fun for kids in Singapore - by Kidlander.com | Wed 11 Nov, 8–9pm | `6-kidlander-fun-for-kids.md` | `card-6-kids-free.png` | `kidlander` |
| 7 | Kids & Family Events in SG | Fri 13 Nov, 12–1pm | `7-kids-family-events-sg.md` | `card-7-kids-shows.png` | `kids-family-events` |
| 8 | Singapore Kid's Activities | Fri 13 Nov, 8–9pm | `8-sg-kids-activities.md` | `card-8-kids-indoor.png` | `sg-kids-activities` |
| 9 | Weekend Activities for Kids Singapore | **skipped**: the join request still waits on 3 membership questions only you can answer | — | — | `weekend-kids-sg` |
| 10 | SG Parents (With Primary School Children) | Thu 12 Nov, 12–1pm | `10-sg-parents-primary.md` | `card-10-primary.png` | `sg-parents-primary` |
| 11 | Our Tampines Hub SG | Fri 13 Nov, 8–9am | `11-our-tampines-hub.md` | `card-11-east.png` | `tampines-hub` |
| 12 | Punggol Coast Neighborhood | **skipped**: too few Northeast events left by Sat 8am (see Data notes) | — | — | none |
| 13 | Singapore Events | Thu 12 Nov, 8–9am | `13-singapore-events.md` | `card-13-events.png` | `sg-events` |

Every link uses `utm_source=facebook&utm_medium=group&utm_content=2026-11-w2`. Earlier weeks were `2026-10-w4`, `2026-10-w5` and `2026-11-w1`.

## How to post

Not armed yet. On your go-ahead: `pnpm social:fb-publish -- --arm output/social/fb-groups/2026-11-09` (from `apps/scraper`). The launchd job then posts each one at its slot as the Sgtoday Page, with its card and photos (`photos.json`, at most 3).

- **#2 goes up by hand on Thu 12 Nov.** The group gives the Page no composer, so post from a personal profile: copy the text below `---`, then attach `card-2-kids.png` and `photo-2-1..3.jpg`.
- **#5: last week's post failed** ("the Page is not a member of this group", 5 Nov). Check the Page's membership of Great Activities For Kids before arming. If it is not a member, leave #5 out or re-join first.
- **#6 and #8** were still "pending approval" at those groups last week. Check whether they ever appeared; these may wait for approval too.
- Editing a post after arming stops it from going up. Re-run `--arm` afterwards.
- Reply to comments on the same day.

## Before posting: recheck these

- **AI Lab: Classify Your Toys (lead of #10):** 6 seats were left on Fri 6 Nov. If it is full by Thu 12 Nov, move the football item to the top and delete the AI Lab item and its card row (`photo-10-1.jpg` too).
- **Library seats on 6 Nov** (all need registration): Kuku and Mwewe 39 (#2), Melissa Candrasaputra storytime 59 (#6), Kelab Baca Ria 17 and Mari Membaca 30 (#11), Raising the Scrolling Generation 29 (#10, #11), Sweet Balance 41 (#11). Drop any that fill before the post date.
- **Gallery StoryMakers (#2, #7):** the price ($15) is confirmed, but sold-out status is in a ticket widget the check could not read. Check the National Gallery page before #2 (Thu) and #7 (Fri).
- **Heritage on the Hill (#2, #6, #10):** registration is online; the page does not show places left.
- **30 km walk (#3):** 5 of 30 places were left on 6 Nov.
- **Morgan Jay (#1):** the Fri 7pm show was sold out on 6 Nov. The post lists only Fri 10pm and Sat 7pm. **Amitav Ghosh keynote (#1)** was "selling fast".
- **Mizuho Blue Challenge (#1, #3, #10, #13):** per match, Fri Singapore vs Paraguay $28–188 (8pm, doors 6pm) and Sat Japan vs Brazil $98–888 (6.15pm, doors 4.15pm). The DB still has the series-wide $28–888 until tonight's scrape. Saturday's kick-off is 6.15pm, not 8pm.
- **Mangrove walk (#5, #6, #10):** capped at 15, sign-up on site; called off in bad weather or haze. **Music Oasis** (#1, #2, #5, #6, #11) is outdoors: check for a weather notice on Saturday.
- **Fort Siloso Sunday tour (#5):** the free e-tickets close two days before, so by Fri 13 Nov for Sunday.
- **ONE Ocean (#8, #10):** closed to the public Sat 14 Nov 10am–1.30pm for a private event. The posts give Saturday hours from 1.30pm.
- **Regatta Waterfest (#5, #6, #7):** race times are not published. The Neon Night Paddle needs at least 12 sign-ups to run.
- **Monkey Goes West (#5, #7):** Saturday is a preview ($50–95); Sunday is a regular show ($60–120).
- **Get Crafty! ornament (#5, #7, #8):** on-site registration while stocks last; Flower Dome admission extra.

## Data notes

- Pool: 303 DB events overlapping 13–15 Nov (`_pool.txt`), after the availability checker dropped what it found full, gone or online.
- Four subagents checked 81 candidates on the organisers' own pages on 6 Nov: the SISTIC event-detail API, esplanade.com, The Kallang, Sentosa's Sitecore JSON, NLB libcal, NParks, National Gallery, Gardens by the Bay, Science Centre, onePA `__NEXT_DATA__` and Meetup.
- DB facts that were wrong and are corrected in these posts:
  - Mizuho Blue Challenge: Sat Japan vs Brazil kicks off 6.15pm (doors 4.15pm), and the prices are per match (see above).
  - Ilaiyaraaja starts at $78 (Cat 9), not $88. Doors 5.30pm.
  - Morgan Jay also plays Sat 7pm; Fri 7pm is sold out. 18 and over only.
  - Fate of a Cockroach is in the Esplanade Theatre Studio, Fri 8pm and Sat 3pm & 8pm.
  - Considering Matthew Shepard is Sun 5pm in the Recital Studio, not 7pm.
  - SSO Concerts for Children also plays at 2pm, Sat and Sun.
  - How To Be A Kid: Sat & Sun 2pm and 5pm, final weekend; the parent-child workshop is Sun 3.15pm.
  - Monkey Goes West: Sat 2.30pm (preview, $50–95), Sun 1.30pm ($60–120); no admission under 5.
  - The Grass That Flowers: Fri and Sat 11am and 2pm only; it ends Sat 14 Nov.
  - Singapore Writers Festival opens Fri 13 Nov. The DB's $20 is one Gallery screening, not the pass: the Festival Pass is $30.
  - Flesh and Bones (ArtScience) at Fri–Sun peak: residents $22 adult, $18 child.
  - ONE Ocean costs from $10 (the DB said free) and is closed Sat morning.
  - Regatta Waterfest is free to visit; the $45 is only the Neon Night Paddle (12+).
  - Movies by the Beach: both weekend features are PG13 Planet of the Apes films, so the kids posts list only the 6pm nature documentaries.
  - Fort Siloso tours run Sat and Sun only and need a free e-ticket.
  - The NParks rows gained venues: Music Oasis at the Shaw Foundation Symphony Stage, the mangrove walk at Sungei Buloh, Heritage on the Hill at Fort Canning Park.
- Left out:
  - **Northeast onePA rows**: the Ang Mo Kio-Hougang flea market is a vendor booth listing (sold out); Buangkok 5s soccer is a team entry at Sengkang Grand Mall with sales closed 7 Nov; CFL Life Training registration closed 2 Nov; the Grandparents' Day lunch is for Sengkang Central residents aged 60+ only. The "Deepavali at Paya Lebar Kovan CC" row is really at Kaki Bukit CC (Bedok North), and its sales close 7 Nov.
  - **#4 and #12 skipped**: after those drops, the Northeast has five programmes all weekend (Punggol storytime Fri, Tamil storytelling at Sengkang Fri, Fantastical Tales at Punggol Sat & Sun, Tamil storytelling at Serangoon Sun, the 30 km walk Sat 8am). By #4's Friday 7pm slot only three are still ahead; by #12's Saturday 8am slot the walk has started and two are left. Both are under the skill's four-pick floor, and #3 already carries them all.
  - Not this weekend for visitors: Gardens-A-Glow (14–29 Nov is the decorating period; the display opens 5 Dec), the Joe Hisaishi concert (Thu 12 Nov), SAFRA Punggol's photography class (Fridays only).
  - Closed: the Tampines Changkat mammogram screening (applications closed 18 Oct), the Jurong Lake Gardens Japanese Garden tour (registration closes three days before, so before most post dates).
  - Not for kids: the S.U.R.E. Mystery pop-up (15+), the tabletop roleplaying day (teens and adults, kept in #11 only), Horizon of Khufu (8+, and last week's).
  - Unverifiable: the Pokémon cable-car cabins (no hours or price readable).
  - Group #2 only, under rule 3: the bilingual English/Malay author storytime, the bilingual 11am Gateway story, the Tamil and Malay library sessions and the Malay-taught Esplanade dance workshops. Under its price rule: the ornament craft (Flower Dome admission not priced on the page).
- Overlap: every kids post has its own lead (#2 Early READ Fiesta, #5 Regatta Waterfest, #6 mangrove walk, #7 SSO children's concert, #8 ONE Ocean, #10 AI Lab), and no two share more than three items. Against last week, the highest word overlap is #8 at 0.33 (the lint fails above 0.6). #1's last post (31 Oct, folder `2026-10-26`) scores 0.16.
- Photos: `photos.json`, 26 photos. Group #2's three (Early READ Fiesta, Gallery StoryMakers, Kuku and Mwewe) carry no URL or QR code. The Fantastical Tales title graphic and an undersized Fort Canning image were swapped out.
- Lint: `social:fb-lint` clean (10 posts, 0 findings). Both landing pages returned 200 on 6 Nov.
- Cards: `cards.json`, rendered with `pnpm --filter @sg-today/scraper social:fb-cards -- output/social/fb-groups/2026-11-09`.

## What to measure

- GA4 → Traffic acquisition, filtered on `facebook / group`, split by `campaign` and `content` (2026-11-w2 against w1).
- Reactions and comments on each post. This is week 3 for groups 6–13: a group with no clicks and no reactions over the three weeks is a candidate to replace.
