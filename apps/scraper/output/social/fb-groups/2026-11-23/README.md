# FB group posts: week of 23 Nov 2026

The posts cover Fri 27 – Sun 29 Nov. Hooks come from the events themselves: Christmas Wonderland's opening weekend at the Supertrees, the one-weekend Christmas Together village at Marina Bay Sands, the SJ60 Musubi Singapore-Japan festival, The Nutcracker's and Movies by the Beach's final weekends, Anime Festival Asia, and the last of the Esplanade's Kalaa Utsavam.

Written on Fri 20 Nov, a week ahead of the weekend, so the recheck list below matters more than usual.

| # | Group | Post on | File | Image | Link / UTM campaign |
|---|---|---|---|---|---|
| 1 | All About Singapore - Events | **skipped**: 10-day repost gap since Sat 21 Nov | — | — | `allabout-events` |
| 2 | Singapore children's activities, programs, enrichment | Thu 26 Nov (admin approval) | `2-sg-childrens-activities.md` | `card-2-kids.png` | none (rules ban links) |
| 3 | Sengkang & Punggol Neighbours | Fri 27 Nov, 8–9am | `3-sengkang-punggol-neighbours.md` | `card-3-ne.png` | `sk-pg-neighbours` |
| 4 | Group Punggol Sengkang Hougang Kovan | Fri 27 Nov, 7–8pm | `4-punggol-sengkang-hougang-kovan.md` | `card-4-ne.png` | `pg-sk-hg-kovan` |
| 5 | Great Activities For Kids in Singapore | Thu 26 Nov, 8–9pm | `5-great-activities-for-kids.md` | `card-5-kids-outdoor.png` | `kiddygreat` |
| 6 | Fun for kids in Singapore - by Kidlander.com | Wed 25 Nov, 8–9pm | `6-kidlander-fun-for-kids.md` | `card-6-kids-free.png` | `kidlander` |
| 7 | Kids & Family Events in SG | Fri 27 Nov, 12–1pm | `7-kids-family-events-sg.md` | `card-7-kids-shows.png` | `kids-family-events` |
| 8 | Singapore Kid's Activities | Fri 27 Nov, 8–9pm | `8-sg-kids-activities.md` | `card-8-kids-indoor.png` | `sg-kids-activities` |
| 9 | Weekend Activities for Kids Singapore | **skipped**: the join request still waits on 3 membership questions only you can answer | — | — | `weekend-kids-sg` |
| 10 | SG Parents (With Primary School Children) | Thu 26 Nov, 12–1pm | `10-sg-parents-primary.md` | `card-10-primary.png` | `sg-parents-primary` |
| 11 | Our Tampines Hub SG | Fri 27 Nov, 8–9am | `11-our-tampines-hub.md` | `card-11-east.png` | `tampines-hub` |
| 12 | Punggol Coast Neighborhood | **skipped**: only three Punggol sessions survived the fact-check (the floor is four) | — | — | none (no commercial posts) |
| 13 | Singapore Events | Thu 26 Nov, 8–9am | `13-singapore-events.md` | `card-13-events.png` | `sg-events` |

Every link uses `utm_source=facebook&utm_medium=group&utm_content=2026-11-w4`. Earlier weeks were `2026-10-w4`, `2026-10-w5`, `2026-11-w1`, `2026-11-w2` and `2026-11-w3`.

## How to post

Not armed yet. On your go-ahead: `pnpm social:fb-publish -- --arm output/social/fb-groups/2026-11-23` (from `apps/scraper`). The launchd job then posts each one at its slot as the Sgtoday Page, with its card and photos (`photos.json`, at most 3 per post).

- **#2 goes up by hand on Thu 26 Nov.** The group gives the Page no composer, so post from a personal profile: copy the text below `---`, then attach `card-2-kids.png` and `photo-2-1..2.jpg`.
- **#1 and #12 sit out.** #1's 10-day rule runs to 1 Dec; #12 had only three Punggol sessions (two library sessions on Saturday and the MOLLY bus at Fernvale on Sunday), under the floor of four.
- **#4 is right at the floor:** four Northeast items for Saturday and Sunday. If one of them drops out before Friday evening, take #4 out of the week and re-arm.
- Last week #1, #6, #8 and #13 went to "pending approval" at their groups. Check whether they appeared before arming; these may wait again.
- Editing a post after arming stops it from going up. Re-run `--arm` afterwards.
- Reply to comments on the same day.

## Before posting: recheck these

- **Library seats on 20 Nov** (registration required): Cerita Kita at Sengkang 69 (#3), Children Write at Bedok 20 (#2, #10, #11), The Mystery of Christmas Village at Central 23 (#2), Mari Membaca at Punggol 27 (#3, #4), Asirvatham at Bedok 30 (#11). Drop any that fill before the post date and delete its card row. The Taco the Goofy Dog author session (#2) shows no registration line either way.
- **Christmas Together (#3, #6, #7, #11):** free entry with a Village Pass registration; the page does not say walk-ins are turned away, but it recommends registering.
- **Fort Siloso day tour (#5):** free e-ticket, max 20 a session, sales close 2 days before. By Thursday evening only Sunday's slots can still be booked — the post says so.
- **Outdoor items** (Movies by the Beach, the Fort Siloso tour, Garden Rhapsody, Christmas Wonderland): check for a weather notice on Saturday. Movies by the Beach is called off in bad weather; the fort tour in a lightning warning.
- **Chinese penjing workshop (#11):** Sat & Sun slots at 10am and 3pm; limited places, and the check could not see whether 28–29 Nov are open.
- **Anchorvale CC head spa (#3, #4):** for Sengkang West residents; the price sits behind the onePA login, so the posts print none.
- **The Nutcracker (#7, #13):** dynamic pricing; "from $48" is the lowest category before booking fee. The Four Great Classics (#13) closes online sales at 10am on the day.
- **BABYMONSTER (#13)** sells on Ticketmaster; the check could not see sold-out status. Same for the Nations Cup netball.

## Data notes

- Pool: 292 DB events overlapping 27–29 Nov (`_pool.txt`), after the availability checker dropped what it found full, gone or online.
- Three subagents checked 63 candidates on the organisers' own pages on 20 Nov: the SISTIC event-detail API, esplanade.com, The Kallang, Gardens by the Bay, Sentosa, Mandai, sustainablemarkets.sg, animefestival.asia, NParks and NLB libcal. onePA loaded but hides prices behind its login.
- DB facts that were wrong and are corrected in these posts:
  - The Nutcracker: Fri 7.30pm; Sat 2pm & 7.30pm; Sun 1pm & 5.30pm; from $48 (dynamic) to $208.
  - Attack on Titan Symphony: Fri and Sat 7.30pm only in the window; rated NC16.
  - SSO John Adams Violin Concerto: Fri **and** Sat 7.30pm (the DB had Friday only).
  - BABYMONSTER: Sat 6pm, doors 4.30pm; $168–358, the lowest tiers restricted-view.
  - Monkey Goes West: Fri 7.30pm, Sat 2.30pm & 7.30pm, Sun 1.30pm; $60–120 at the weekend (the DB's $50 low end is not on sale Fri–Sun).
  - Bedok to Bollywood: Fri 8pm, Sat 3pm & 8pm; ages 16 and up.
  - Parent-Child Bharatanatyam: $40 is for one adult and one child, $60 for three; ages 6–12.
  - Singlife Nations Cup: Sun 29 Nov is its first day; day tickets $12–18 (the DB's $12–94 includes the season pass).
  - Affordable Art Fair: Sunday closes at 7pm, not 10pm; $28 in fair week, under-16s free.
  - Christmas Together: 10am–9pm (not 8am), free entry with registration.
  - Anime Festival Asia: 10am–8pm at Suntec (not 8am); $28 on the day.
  - Christmas Wonderland: nightly 6.30–11pm; sold only as combos with the Supertree Observatory or the Flower Dome.
  - Garden Rhapsody: three shows a night (7.45, 8.45, 9.35pm), not one.
  - Get Crafty! coaster: Sat & Sun 10am–5pm, $15 plus Flower Dome admission.
  - Hidden World guided tour: Sat 10–11.30am (the DB had a midnight placeholder).
  - Sentosa 4D AdventureLand: 4-in-1 combo $36.90 child / $49.90 adult (the DB had $35–45).
  - Horizon of Khufu runs to 2 Apr 2027 (the DB said 30 Nov); it is in no post this week.
  - The "I Can Be…" storytime is at Punggol Library (the title names a Bedok preschool) and is in Malay and English.
- Left out:
  - **Not running:** Stories by the Beach is under maintenance until 11 Dec.
  - **Unverifiable:** the Pokémon cable-car cabins (no price or hours on the page).
  - **Nearly full on 20 Nov:** What's Brewing at Bishan (5 seats), Make Inclusive Tech Sunday at Punggol (7).
  - **Residents of other estates only:** the Punggol Sapphirald pottery class.
  - **Not a public weekend event:** Everyone Can Take Wow Pictures at SAFRA Punggol (a Friday-morning course).
  - **Promotional:** the Mandarin memory programme at Sengkang Library is a tuition school's promotional session.
  - **Language or audience:** the Malay sessions (Cerita Kita, Mari Membaca, the bilingual Punggol storytime) are only in #3 and #4; the Kalaa Utsavam Bharatanatyam sessions only in #7 and #10; Sachin-Jigar (Hindi) and Bedok to Bollywood (16+) only in #13. Group #2 leaves all of them out under rule 3.
  - **Lee Kong Chian Natural History Museum:** its Mammal Zone is closed for renovation from 24 Nov; it is in no post.
- Overlap: every kids post has its own lead (#2 The Mystery of Christmas Village, #5 Christmas Wonderland, #6 Christmas Together, #7 The Nutcracker, #8 SJ60 Musubi, #10 Children Write), and no two share more than two items. None leads with an item from its own last post. #3 and #4 carry the same four Northeast sessions to many of the same people, so #4 goes by day, leaves out Friday, uses different wording and ends with a different outing; `fb-lint` finds no near-duplicate.
- Photos: `photos.json`, 19 photos. Group #2's two (The Mystery of Christmas Village, Monkey Goes West) carry no URL or QR code. The AFA poster prints animefestival.asia; it is only in #8, which allows links.
- Lint: `social:fb-lint` clean (10 posts, 0 findings). Both landing pages returned 200 on 20 Nov.
- Cards: `cards.json`, rendered with `pnpm --filter @sg-today/scraper social:fb-cards -- output/social/fb-groups/2026-11-23`.

## What to measure

- GA4 → Traffic acquisition, filtered on `facebook / group`, split by `campaign` and `content` (2026-11-w4 against w3).
- Reactions and comments on each post. Groups 6–13 are now past three weeks: a group with no clicks and no reactions over that time is a candidate to replace.
