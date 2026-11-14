# FB group posts: week of 16 Nov 2026

The posts cover Fri 20 – Sun 22 Nov. Hooks come from the events themselves: CATS' final weekend at Marina Bay Sands, the Christmas Train Show opening in the Flower Dome on Fri 20 Nov, the Esplanade's Kalaa Utsavam, the Singapore Writers Festival's last weekend, and the Early READ Fiesta at Punggol Library on Saturday.

Written on Fri 13 Nov, a week ahead of the weekend, so the recheck list below matters more than usual.

| # | Group | Post on | File | Image | Link / UTM campaign |
|---|---|---|---|---|---|
| 1 | All About Singapore - Events | **Sat 21 Nov, 8–9am** (10-day repost gap since Wed 11 Nov) | `1-all-about-singapore-events.md` | `card-1-events.png` | `allabout-events` |
| 2 | Singapore children's activities, programs, enrichment | Thu 19 Nov (admin approval) | `2-sg-childrens-activities.md` | `card-2-kids.png` | none (rules ban links) |
| 3 | Sengkang & Punggol Neighbours | Fri 20 Nov, 8–9am | `3-sengkang-punggol-neighbours.md` | `card-3-ne.png` | `sk-pg-neighbours` |
| 4 | Group Punggol Sengkang Hougang Kovan | Fri 20 Nov, 7–8pm | `4-punggol-sengkang-hougang-kovan.md` | `card-4-ne.png` | `pg-sk-hg-kovan` |
| 5 | Great Activities For Kids in Singapore | Thu 19 Nov, 8–9pm | `5-great-activities-for-kids.md` | `card-5-kids-outdoor.png` | `kiddygreat` |
| 6 | Fun for kids in Singapore - by Kidlander.com | Wed 18 Nov, 8–9pm | `6-kidlander-fun-for-kids.md` | `card-6-kids-free.png` | `kidlander` |
| 7 | Kids & Family Events in SG | Fri 20 Nov, 12–1pm | `7-kids-family-events-sg.md` | `card-7-kids-shows.png` | `kids-family-events` |
| 8 | Singapore Kid's Activities | Fri 20 Nov, 8–9pm | `8-sg-kids-activities.md` | `card-8-kids-indoor.png` | `sg-kids-activities` |
| 9 | Weekend Activities for Kids Singapore | **skipped**: the join request still waits on 3 membership questions only you can answer | — | — | `weekend-kids-sg` |
| 10 | SG Parents (With Primary School Children) | Thu 19 Nov, 12–1pm | `10-sg-parents-primary.md` | `card-10-primary.png` | `sg-parents-primary` |
| 11 | Our Tampines Hub SG | Fri 20 Nov, 8–9am | `11-our-tampines-hub.md` | `card-11-east.png` | `tampines-hub` |
| 12 | Punggol Coast Neighborhood | Sat 21 Nov, 8–9am | `12-punggol-coast.md` | `card-12-punggol.png` (unbranded) | none (no commercial posts) |
| 13 | Singapore Events | Thu 19 Nov, 8–9am | `13-singapore-events.md` | `card-13-events.png` | `sg-events` |

Every link uses `utm_source=facebook&utm_medium=group&utm_content=2026-11-w3`. Earlier weeks were `2026-10-w4`, `2026-10-w5`, `2026-11-w1` and `2026-11-w2`.

## How to post

Not armed yet. On your go-ahead: `pnpm social:fb-publish -- --arm output/social/fb-groups/2026-11-16` (from `apps/scraper`). The launchd job then posts each one at its slot as the Sgtoday Page, with its card and photos (`photos.json`, at most 3 per post).

- **#2 goes up by hand on Thu 19 Nov.** The group gives the Page no composer, so post from a personal profile: copy the text below `---`, then attach `card-2-kids.png` and `photo-2-1..3.jpg`.
- **#1 moves to Saturday** this week because of its 10-day rule; it lists only Saturday and Sunday.
- **#4 and #12 are back** after sitting out last week: the Early READ Fiesta gives the Northeast enough on Saturday.
- Last week #1, #6, #8 and #13 went to "pending approval" at their groups. Check whether they appeared before arming; these may wait again.
- Editing a post after arming stops it from going up. Re-run `--arm` afterwards.
- Reply to comments on the same day.

## Before posting: recheck these

- **Library seats on 13 Nov** (registration required): Sensory Storytime at Sengkang 30 (#3, #4), D&D at Serangoon 14 (#3, #4), the Khai author storytime at Punggol 51 (#3, #4, #6, #12), the French Film Festival at Punggol 41 (#3, #4, #12), Another heist! at Woodlands 27 (#7), Scrabble at Geylang East 13 (#10), Comics Diary at AMK 16 (#10), Clicks & Consequences at Harbourfront 48 (#10), SG60 Voices at Pasir Ris 93 (#11). Drop any that fill before the post date and delete its card row.
- **Junior and the Holiday Magic (#2, #7):** Saturday 21 Nov is its last day (11am, 2pm); there is no Sunday show. Check seats before #2 (Thu) and #7 (Fri).
- **CATS (#1, #7, #10, #13):** dynamic pricing; "from $68" is the lowest category before booking fee. Sunday 22 Nov is the final day.
- **Hungry Soil Microbes (#2):** pre-registration with limited places; the page shows no seat count.
- **Outdoor items** (Samba Botanica, ArtsEverywhere at HortPark, the Learning Forest and Trees of the Fort tours, Movies by the Beach, the Fort Siloso day tour): check for a weather notice on Saturday. The Learning Forest tour signs up in person 15 minutes before; Trees of the Fort registers online.
- **Get Crafty! diffuser stone (#5):** on-site registration while stocks last; Flower Dome admission extra.
- **Wave To Earth (Fri 20 Nov, Indoor Stadium)** is not in any post: its price sits on Ticketmaster, which the check could not read.

## Data notes

- Pool: 310 DB events overlapping 20–22 Nov (`_pool.txt`), after the availability checker dropped what it found full, gone or online.
- Three subagents checked 87 candidates on the organisers' own pages on 13 Nov: the SISTIC event-detail API, esplanade.com, Gardens by the Bay, Sentosa, Mandai, National Gallery, NParks and NLB libcal. onePA (Incapsula) and Ticketmaster blocked the check.
- DB facts that were wrong and are corrected in these posts:
  - Junior and the Holiday Magic: Sat 21 Nov only, 11am and 2pm. No Sunday show; the run ends that Saturday.
  - CATS: Fri 8pm; Sat 2pm & 8pm; Sun 1pm & 6.30pm (final day).
  - SSO Dvořák and Beethoven 7: Fri **and** Sat 7.30pm (the DB had Friday only).
  - Paati's Spice Kitchen: Sat & Sun at 11am and 4pm; sold only as packages, $40 for one adult and one child, $60 for three.
  - Rafta Rafta: Fri 8pm, Sat & Sun 3pm and 8pm; Eureka Day: Fri & Sat 8pm, Sun 2pm & 6pm, $58–78 at the weekend (the $28 youth tickets are Tue–Thu only).
  - Monkey Goes West weekend prices are $60–120 (the DB's $50 is a preview); it is in no post this week.
  - Gateway Kids Club: Sat 10–10.30am only.
  - Chinese penjing workshop: Sat & Sun, 10am–12.30pm or 3–5.30pm.
  - Movies by the Beach: no Friday screening. Sat 6pm The Ancient Forest, 7.30pm The Call of the Wild (PG); Sun 6pm Fragile Alps and Muskox, 7.30pm The Good Dinosaur (PG).
  - Fort Siloso day tour: Sat & Sun 11am and 3pm only, not daily.
  - Christmas Train Show: Flower Dome admission is the only charge (the DB had no price).
  - Into the Ocean (ArtScience): $27 adult at Fri–Sun peak, $22 for locals.
  - Horizon of Khufu runs to 2 Apr 2027 (the DB said 30 Nov); $35 adult, $29 ages 8–17.
  - Digital Canvas of Yesteryears at Punggol Library is closed on 21 and 22 Nov: #3 lists it for Friday only.
- Left out:
  - **Not a public event:** Tree Decoration for Gardens-A-Glow (registered groups only; closed 8 Nov). The display opens 5 Dec.
  - **Wrong weekend:** Adam's Adventure at Tampines Library is on Sat 28 Nov.
  - **Unverifiable:** both onePA listings (Sengkang Deepavali Sangamam, the Boon Lay getai), Joji: Solaris, Botero (price not shown), the Pokémon cable-car cabins, Escape from St John's Island and Sentosa Intertidal Exploration (no prices or dates on the pages).
  - **Nearly full on 13 Nov:** the AMAZINE! zine workshop at Serangoon (1 seat), Animate Your Ideas at Punggol MakeIT (2), the Sunflower Preschool play at AMK (4).
  - **Language or audience:** the Tinkering Book Club at Jurong is in Chinese; the Tamil, Chinese/English and trilingual library sessions are only in #3, #4, #11 and #12; Biswa Kalyan Rath (Hindi, 18+) and Dialled In (18+) only in #13.
  - Group #2 only, under rule 3 and its price rule: the Tamil sessions, the English/Chinese Bedok storytime, the trilingual Opera Estate stories, Paati's Spice Kitchen, and anything priced only as "Flower Dome admission".
- Overlap: every kids post has its own lead (#2 Junior and the Holiday Magic, #5 Gardens Day Out at HortPark, #6 Early READ Fiesta, #7 Paati's Spice Kitchen, #8 Christmas Train Show, #10 Game Club), and no two share more than three items (#8 and #10). None leads with an item from its own last post. #3, #4 and #12 carry the same Northeast library sessions (there is nothing else near home this weekend), so they differ in order, wording and the outing at the end, and `fb-lint` finds no near-duplicate.
- Photos: `photos.json`, 28 photos. Group #2's three (Junior and the Holiday Magic, Samba Botanica, Hungry Soil Microbes) and #12's one (the Khai author storytime) carry no URL or QR code. The Metaphor and Simple Plan posters print sistic.com.sg; both are in #1, which allows links.
- Lint: `social:fb-lint` clean (12 posts, 0 findings). Both landing pages returned 200 on 13 Nov.
- Cards: `cards.json`, rendered with `pnpm --filter @sg-today/scraper social:fb-cards -- output/social/fb-groups/2026-11-16`.

## What to measure

- GA4 → Traffic acquisition, filtered on `facebook / group`, split by `campaign` and `content` (2026-11-w3 against w2).
- Reactions and comments on each post. Groups 6–13 are now past three weeks: a group with no clicks and no reactions over that time is a candidate to replace.
