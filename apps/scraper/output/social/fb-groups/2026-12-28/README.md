# FB group posts: week of 28 Dec 2026

New Year week. #10 and #13 list Mon 28 Dec – Sun 3 Jan, #3 and #11 list Tue 29 Dec – Sun 3 Jan, all linking to `/events/week…`; #5, #7, #14, #15 and #16 list Fri 1 – Sun 3 Jan. Fri 1 Jan is a public holiday. Hooks come from the events: the New Year's Eve countdowns near each group, the last week of the school holidays, Louvre loans at the Asian Civilisations Museum, and the last three days of the Christmas light shows.

Written on Fri 25 Dec, three days before the first slot, with the code and the skill of `refactor/integration`.

| # | Group | Post on | File | Image | Link / UTM campaign |
|---|---|---|---|---|---|
| 1 | All About Singapore - Events | **skipped this week** (repost gap; last post Wed 23 Dec) | — | — | — |
| 3 | Sengkang & Punggol Neighbours | Tue 29 Dec, 10am (group's best: 8–9am) | `3-sengkang-punggol-neighbours.md` | `card-3-ne.png` | `sk-pg-neighbours` → `/events/week` |
| 5 | Great Activities For Kids in Singapore | Thu 31 Dec, 5pm (group's best: 8–9pm) | `5-great-activities-for-kids.md` | `card-5-kids-outdoor.png` | `kiddygreat` → `/events/weekend/family` |
| 7 | Kids & Family Events in SG | Fri 1 Jan, 12–1pm (New Year's Day) | `7-kids-family-events-sg.md` | `card-7-kids-shows.png` | `kids-family-events` → `/events/weekend/family` |
| 10 | SG Parents (With Primary School Children) | Mon 28 Dec, 12–1pm | `10-sg-parents-primary.md` | `card-10-primary.png` | `sg-parents-primary` → `/events/week/family` |
| 11 | Our Tampines Hub SG | Tue 29 Dec, 10am (group's best: 8–9am) | `11-our-tampines-hub.md` | `card-11-east.png` | `tampines-hub` → `/events/week` |
| 13 | Singapore Events | Mon 28 Dec, 10am (group's best: 8–9am) | `13-singapore-events.md` | `card-13-events.png` | `sg-events` → `/events/week` |
| 14 | All About Singapore - Arts & Culture | Wed 30 Dec, 2–3pm | `14-all-about-singapore-arts.md` | `card-14-arts.png` | `allabout-arts` → `/events/weekend/arts` |
| 15 | All About Singapore - Fitness, Sports & Recreation | Wed 30 Dec, 2–3pm | `15-all-about-singapore-fitness.md` | `card-15-active.png` | `allabout-fitness` → `/events/weekend/sports` |
| 16 | All About Singapore - Eat & Drink | Wed 30 Dec, 11am–12pm | `16-all-about-singapore-eat-drink.md` | `card-16-food.png` | `allabout-eat-drink` → `/events/weekend/food` |

Every link uses `utm_source=facebook&utm_medium=group&utm_content=2027-01-w1`. Earlier weeks were `2026-10-w4` … `2026-12-w4`.

## How to post

Not armed yet. On your go-ahead: `pnpm social:fb-publish -- --arm output/social/fb-groups/2026-12-28` (from `apps/scraper`). The first slot is #13 on **Mon 28 Dec at 10am**, so arm by Sunday night. The launchd job then posts each one at its slot as the Sgtoday Page, with its card and photos (`photos.json`).

- **#7 posts on New Year's Day** at 12pm. The Mac has to be awake then.
- **#14, #15 and #16** go to the All About network, where every post is reviewed by hand. Never resend one that sits pending.
- Editing a post after arming stops it from going up. Re-run `--arm` afterwards.

## Before posting: recheck these

- **Places left on 25 Dec (onePA):** Beyblade 10 of 12 junior and Science Game Primary 4–6 18 of 50 (#10); The Cell Biologist 5 of 12, sales end Thu 05:30, and Back To School Carnival 56 of 150 (#3); Youth Network countdown 74 of 150 (#11); dragon-boat try-outs 15 of 21 (#11, #15). The other carnivals showed no low number.
- **Meetup and Luma:** Gillman walk 16 places left, Jurong run 20 places, Sembawang walk 104 of 120 taken (#15).
- **Woodlands Waterfront Countdown (#10):** the People's Association page gives 9pm–12.15am; GoWhere (14 Dec) gives 10pm–12.30am and says registration is needed. The post says to check.
- **Let's Celebrate at Siloso Beach (#13):** the poster and two articles give gates at 4pm; GoWhere (14 Dec) said 7pm. Sentosa's own page states no time.
- **Our Tampines Hub (#11):** concert tickets were all taken on 25 Dec; the rest of the day needs none.
- **New Year's Day hours not stated on the page:** Light Forms (#5, #14), Fungi (#5), Zoolympix (#7), Gin Thye and Jixiang (#16), Diamond Creations (#14; its slots are seen only when booking).
- **Minimum numbers (#16):** Gin Thye's baking session needs 4 people, the Raffles Marina tour needs 10.
- **Weather:** Borealis and Gardens-A-Glow (#5), Sunset Yoga (#15), the Wisma Atria light show (#7), every outdoor countdown.
- **Ticketed shows** (SISTIC and BookMyShow show no sold-out flag): Lo Ta-Yu, Raymond Lam, Michael Wong, Twelfth Night, the Philharmonic gala, the Kallang concert.

## Data notes

- Pools: 324 events for Fri 1 – Sun 3 Jan (`_pool.txt`) and 748 for Mon 28 Dec – Sun 3 Jan (`_pool-week.txt`), read from the local copy of the data, not from production.
- Three subagents checked 137 candidates on the organisers' own pages on 25 Dec.
- DB facts that were wrong and are corrected in these posts:
  - Borealis: 9.05–9.20pm, Mon and Thu–Sun.
  - Twelfth Night: one show on Fri 1 Jan, 7.30pm.
  - Raymond Lam (Wed, Thu) and Lo Ta-Yu (Tue, Wed): two nights each. $98 at the Sands Ballroom is a restricted-view seat; ordinary seats start at $148.
  - The Kumar Show: 8pm, doors 6.30pm, $47.02 with fees. Jazz Ukulele: $29.53 with fees. Boxing: $37.78 with fees.
  - The Kallang concert: entry 7.30pm, from 8pm.
  - Spark!Lab: Thu 31 Dec 2–5pm, closed on Fri 1 Jan.
  - Sunset Yoga: first Sunday of the month only, from $15.
  - Pedal boat at Bayfront: no session on Fri 1 Jan.
  - New Year Paw-ty: 1–3 and 9–10 Jan only.
  - Bedok Reservoir events of the "Bedok Reservoir-Punggol" division came out as Northeast. They are in #11, by hand.
- Left out:
  - **Full or sold out:** the Bedok Reservoir drone show, Tampines Changkat Zone 4 party, Rivervale Shores ceremony, Woodlands New Year Run, 2 Forests hike, Floor is Lava, Family Portrait workshop, DewFoliage matcha workshop, the PLKCC dinner.
  - **No session in the window:** Zumba at Sensoryscape, Digital Canvas at Punggol, Baby Beat, Movies by the Beach (Fri–Sun), Gallery Sketch Chapter, the Royal Albatross party, dragon-boat rental, and the weekly jazz shows at Lobby Lounge, Cool Cats and Capitol Jazz Club (SISTIC lists no show on 1 Jan).
  - **Closed or residents-only:** Glow with Confidence.
  - **Not fit:** Parkour (ages 50–70), GalleryToddlers, the CDC trail, volunteering at Willing Hearts (49 of 50), Yuhua 3D printing (starts two hours after #10 posts).
  - **Could not be verified:** River of Luck, MINT Tokusatsu's price, A Moment to Savour, Curious Forms, the SAFRA photo class on 1 Jan, Breakfast With Love.
- Overlap: the three kids posts (#5, #7, #10) share nothing. #3 and #10 share Spark!Lab; #3 and #7 share the three Saturday carnivals; #11 and #15 share the Zumba and the dragon-boat try-outs; #13 and #14 share Twelfth Night and the free Esplanade sets; #5 and #14 share Light Forms. No post leads with an item from its group's last post.
- #16 has four food events, the least a post needs.
- Photos: `photos.json`, 20 photos; #11 has none. Rejected after viewing: the Kallang poster ("GET YOUR TICKETS"), Let's Celebrate (a sponsor's URL), Lo Ta-Yu and Michael Wong (mostly Chinese text), the ArtScience poster (URL), HIIT the Beach (an ice-cream advert), Canopy Changi (a beer sponsor), the boxing photo (photographer's watermark), Fort Canning (under 600px).
- Lint: `social:fb-lint` clean (9 posts, 0 findings). All landing pages used returned 200 on 25 Dec.
- Cards: `cards.json`, rendered with `pnpm social:fb-cards -- output/social/fb-groups/2026-12-28`.

## What to measure

- GA4 → Traffic acquisition, filtered on `facebook / group`, split by `campaign` and `content` (2027-01-w1 against 2026-12-w4). It is a holiday week: expect fewer weekday clicks.
- #3 returns after a skipped week; #14–#16 post for the first time since 16 Dec: how soon the network approves a Wednesday post.
- #7's New Year's Day midday post against its usual Friday reach.
