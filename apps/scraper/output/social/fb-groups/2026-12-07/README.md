# FB group posts: week of 7 Dec 2026

The first week of week lists (`WEEK_LISTS_FROM`): #3, #10, #11 and #13 list Mon 7 – Sun 13 Dec (or Tue–Sun) and link to `/events/week…`; #5, #7 and #17 list Fri 11 – Sun 13 Dec. It is the school holidays, so the week lists carry weekday daytime picks for kids. Hooks come from the events: The Nutcracker's run (Wed–Sun), the PGL CS2 Major finals at the Indoor Stadium, Wolf Alice and Slowdive at Fort Canning, two ASEAN Club Championship nights (Tampines Rovers on Wed), and BTS THE CITY's Supertrees light show from Sat 12 Dec, the week before the BTS concerts.

Written on Sat 5 Dec, two days before the first slot.

| # | Group | Post on | File | Image | Link / UTM campaign |
|---|---|---|---|---|---|
| 1 | All About Singapore - Events | **Sat 12 Dec, 10.13am** (added Thu 10 Dec; slot Wed 8–9am): its last post went up Wed 2 Dec 10.07am, and `--arm` now moves a Saturday slot that falls inside the 10-day gap to 5 minutes after it | `1-all-about-singapore-events.md` | `card-1-events.png` | `allabout-events` → `/events/weekend` |
| 3 | Sengkang & Punggol Neighbours | Tue 8 Dec, 10am (group's best: 8–9am) | `3-sengkang-punggol-neighbours.md` | `card-3-ne.png` | `sk-pg-neighbours` → `/events/week` |
| 5 | Great Activities For Kids in Singapore | Thu 10 Dec, 5pm (group's best: 8–9pm) | `5-great-activities-for-kids.md` | `card-5-kids-outdoor.png` | `kiddygreat` → `/events/weekend/family` |
| 7 | Kids & Family Events in SG | Fri 11 Dec, 12–1pm | `7-kids-family-events-sg.md` | `card-7-kids-shows.png` | `kids-family-events` → `/events/weekend/family` |
| 9 | Weekend Activities for Kids Singapore | **dropped 2026-12-05**: its 2 Dec post stopped at a "Participation review" (membership questions); moved to `DROPPED_FB_GROUPS` | — | — | — |
| 10 | SG Parents (With Primary School Children) | Mon 7 Dec, 12–1pm | `10-sg-parents-primary.md` | `card-10-primary.png` | `sg-parents-primary` → `/events/week/family` |
| 11 | Our Tampines Hub SG | Tue 8 Dec, 10am (group's best: 8–9am) | `11-our-tampines-hub.md` | `card-11-east.png` | `tampines-hub` → `/events/week` |
| 13 | Singapore Events | Mon 7 Dec, 10am (group's best: 8–9am) | `13-singapore-events.md` | `card-13-events.png` | `sg-events` → `/events/week` |
| 14 | All About Singapore - Arts & Culture | **Sat 12 Dec, 2.27pm** (added Thu 10 Dec; slot Wed 2–3pm): last post Wed 2 Dec 2.21pm, moved the same way | `14-all-about-singapore-arts.md` | `card-14-arts.png` | `allabout-arts` → `/events/weekend/arts` |
| 15 | All About Singapore - Fitness, Sports & Recreation | **skipped this week** (repost gap; last post Fri 4 Dec 2.26pm, so not before Mon 14 Dec). Its 4 Dec post was still pending approval on 10 Dec | — | — | — |
| 16 | All About Singapore - Eat & Drink | **skipped this week** (repost gap; last post Thu 3 Dec 11.18am, so not before Sun 13 Dec, after the weekend's catch-up window). Its 3 Dec post was still pending approval on 10 Dec | — | — | — |
| 17 | Singapore Party & Nightlife Guide | Thu 10 Dec 8.57pm, **declined** by the admins (as was last week's post); **dropped 2026-12-10** (`DROPPED_FB_GROUPS`). The post, card and photos are in `_dropped/` | `_dropped/17-sg-party-nightlife-guide.md` | `_dropped/card-17-nights.png` | `sg-party-nightlife` → `/events/weekend/music` |

Every link uses `utm_source=facebook&utm_medium=group&utm_content=2026-12-w2`. Earlier weeks were `2026-10-w4` … `2026-12-w1`.

## How to post

Not armed yet. On your go-ahead: `pnpm social:fb-publish -- --arm output/social/fb-groups/2026-12-07` (from `apps/scraper`). The first slot is #13 on **Mon 7 Dec at 10am**, so arm by Sunday night. The launchd job then posts each one at its slot as the Sgtoday Page, with its card and photos (`photos.json`; #17 has two, the rest three).

- **#1 and #14 were added on Thu 10 Dec** for Saturday (owner's go-ahead to post them after all): `--arm` gives them 10.13am and 2.27pm, 5 minutes after each group's 10-day gap. They list Sat 12 – Sun 13 Dec only. Re-run `--arm` for the week to schedule them; the seven posts already armed keep their times (and #13, #10, #11, #3, #17, #5 are already done). The Mac must be on Saturday 10am–3pm.
- **#9 is dropped** (participation review), following the 2026-12-01 rule that a group the Page cannot post in is dropped, not waited on.
- Last week #1, #13, #14, #15, #16 and #17 went to "pending approval". Check whether they appeared before arming; #13 and #17 may wait again.
- Editing a post after arming stops it from going up. Re-run `--arm` afterwards.

## Before posting: recheck these

- **Seats (registration required), on 5 Dec:** Read, Imagine & Create! at Tampines **6** (#11), Make Inclusive Tech Sunday at Punggol **7** (#3), Asirvatham at Serangoon 28 (#3), Cerita Kita at Sengkang 46 (#3), the two Tampines Chinese reading clubs (no count shown, #11). Drop any that fill before its post date, with its card row; #11 has six East items, so it stays above the floor of four.
- **Comedy Masala (#13):** only the $30 stools were left; online sales end Tue 8pm.
- **The Moon Cats (#7, #13):** the $28 tier sold out; Stall $58 and Circle 1 $48 remained.
- **Club nights (#17):** online sales for POST-TRANCE and Rewind 2016 end Fri 10.30pm, HARDTHROB Fri 11.30pm, GIFT-WRAPPD! Fri 11.59pm, EXIT REALITY Sat 10.30pm. HARDTHROB's $40 tier is gone.
- **Weather:** Latin Party under the Stars (#17) is called off in bad weather; the Evolution Garden Hunt (#5, #10) and the BTS light show (#3, #5) are outdoors.
- **Ticketed shows** (SISTIC shows no sold-out flag): The Nutcracker, Wolf Alice, Slowdive, SSO Christmas, Monkey Goes West, Dancing Tru Adventures, the ASEAN matches, the PGL Major (per-day tickets: Thu $144, Fri $169, Sat $294, Sun $369).
- **Christmas Wonderland (#5, #7, #13):** advance prices step up on Fri 11 Dec (adult $9 → $13); same-day costs more.

## Results so far (checked in Chrome on Thu 10 Dec, read only)

- Last week's six "pending approval" posts: **#1, #13 and #14 were approved** and are live. **#15 and #16 are still pending** after 6 and 7 days (the All About network reviews by hand, "no fixed waiting time").
- **#17 declined both posts**: last week's and this week's (submitted Thu 10 Dec 8.57pm) are under "Your content → Declined" (`/groups/327614342839/my_declined_content`), with no admin feedback shown. The publisher records them as `pending-approval`; only the group's Declined tab shows the result.
- Facebook was logged out in Chrome from about 5.56pm to 8.45pm on Thu 10 Dec, so #17 went up 4h38m late and #5 at 9.21pm.

## Before posting #1 and #14 (Sat 12 Dec)

- **Weather:** Latin Party under the Stars (#1) may be called off in bad weather; the BTS Supertrees show (#1) is outdoors.
- **Beautiful Sunday (#1):** free tickets by Esplanade&Me registration; seat status could not be read on 10 Dec.
- **Sentient, Sentimental's Sunday artists' circle (#14):** 5 places left on 10 Dec.
- **Moon Cats price (#14):** $48–58 is the 5 Dec reading (the $28 tier had sold out); Eventbrite did not show tiers on 10 Dec.

## Data notes

- **#1 and #14 (written Thu 10 Dec):** a fresh pool (`_pool-1210.txt`, 641 events Fri 11 – Sun 13 Dec; `_pool.txt` keeps the 5 Dec one the other posts used). Two subagents checked 42 candidates on the organisers' pages on 10 Dec. Corrections: SSO Christmas Concert also plays Sat 7.30pm (the DB has Friday only); the PGL Major is $294 on Sat and $369 on Sun (semifinals Sat 5pm & 8pm, Grand Final Sun 6pm); the BTS Supertrees show runs Sat 12 – Tue 22 Dec at 9.35pm and is free from World of Plants (the DB had Fri and no price); Latin Party is free, Sat 7–10pm at Sensoryscape (the DB had 00:00); Beautiful Sunday is free only by Esplanade&Me registration; Saturday goes Pop! is free (the DB's $25 is the BTS art trail and the mask workshop); More than Human opened 28 Nov at ArtScience Museum B2, from $19.50 for residents; Van Cleef & Arpels is at Raffles Arcade, 12–8pm. Dropped: Into the Ocean (ended 1 Nov, though SISTIC still sells it), Fuchuan & Singapore (no Sunday session; Tuas), Christmas with Singapore Specials (sales closed Fri noon; not arts), the Sentosa Naturalist Night Adventure (sales close two days before), the BTS ARIRANG Run (race packs were collected 9–11 Dec), the Fan Swap Zone (BTS dates are 17–22 Dec), the Curatorial Roundtable (Sat 2pm, before #14's post), Van Cleef & Arpels (no price shown), Monkey Goes West and Gardens-A-Glow (in #1's 2 Dec post). Photos: the Pop after Pop banner prints a nationalgallery.sg URL and the Slowdive banner a ticket URL, so Suspension and the James Dekleva recital are used instead.

- Pools: 338 events overlapping Fri 11 – Sun 13 Dec (`_pool.txt`) and 451 overlapping Mon 7 – Sun 13 Dec (`_pool-week.txt`), after the availability checker dropped what it found full, gone or online.
- Three subagents checked 78 candidates on the organisers' own pages on 5 Dec (SISTIC event-detail API, Eventbrite JSON-LD and ticket data, nlb.libcal.com, NParks, National Gallery, Gardens by the Bay, Mandai, Sentosa's Sitecore JSON, The Kallang); the two Tampines reading clubs and the Bedok penjing workshop were checked by hand.
- **onePA was unreadable**: every onePA page returned an Incapsula bot challenge (curl, Playwright and WebFetch), so no onePA item is used — that is why the neighbourhood lists are library-heavy.
- DB facts that were wrong and are corrected in these posts:
  - The Nutcracker: Wed–Fri 8pm, Sat 2pm & 8pm, Sun 1pm & 7pm (the DB had Wed 2pm); ages 4+.
  - SSO Christmas Concert: Fri **and** Sat 7.30pm (the DB had one show ending Sat midnight).
  - Slowdive: $158 standing only (the DB's $138 is not a current tier).
  - PGL Major: priced per day, $144–369 (not one range); doors 3.30pm Thu–Sat, 12.30pm Sun.
  - Monkey Goes West: Tue–Thu $55–105, Fri–Sun $60–120; Sat 2.30pm & 7.30pm, Sun 1.30pm.
  - Borealis: Mon, Sat and Sun only, 9.05–9.20pm (the DB had 8pm daily) — not used this week.
  - BTS THE CITY Supertrees show: Sat & Sun 9.35pm, 15 minutes, free from World of Plants.
  - Christmas Wonderland: advance adult $9 (7–10 Dec) / $13 (11–13 Dec), child $7.
  - Pop after Pop (National Gallery): opens Fri 11 Dec, from $15, open to 10pm on Sat 12 Dec — not used (#14 skipped).
  - Saturday goes Pop!: the DB's $25 is the BTS art trail; the day's MILO van, mascot and live music are free, the exhibition from $15.
  - Lee Kong Chian Natural History Museum: closed Mondays; entry slots 10am, 1pm, 4pm; Mammal Zone closed.
  - Sentosa Naturalist Night Adventure: Fri & Sat 7.30–9pm, from $86.76, up to 30 people.
  - Every Eventbrite row lacked a venue (added). Prices: GIFT-WRAPPD! now $10 (presale over), Rewind 2016 $28 general admission (the DB's $24–99 mixed in a 4-pack and table deposits), HARDTHROB $45–50 ($40 sold out), Comedy Masala $30 (all table tiers sold out), Moon Cats $48–58, Tosca adds a $15 concession.
- Left out:
  - **Closed before the post:** both Finding Joy In The Small Things workshops (Brahm Centre; online sales end Mon 7 Dec 8am and 12pm), the Botanic Gardens Evolution Garden Tours (registration closes 10 days before), Tasca d'Almerita wine dinner (sales ended 9 Dec).
  - **No session this week:** Siloso Headland Intertidal Programme.
  - **Unverifiable:** all onePA items (Merry Mahjong, the HMGICS tour, the Sengkang push-bike race, the Punggol Riviera flea market — whose $20 may be a booth fee — the Tampines Wonderland Lights tour, the Tampines table-tennis challenge, the PAssion Wave kayak deal), Kanan Gill (Ticketmaster 401), Pokémon Day-to-Night (no price or hours), Zoolympix (public price not stated), the Bedok penjing workshop (no session dates), Toploader Jam (no description on the page), CV26 World of Wizardry (no description).
  - **Too early or at the post time:** the Curatorial Roundtable (Sat 2pm), Gateway Kids Club storytelling (free tickets opened two weeks ahead).
- Overlap: the three kids posts have their own leads (#5 Ranger Buddies Christmas, #7 The Nutcracker, #10 the Evolution Garden Hunt) and share at most two items pairwise (#7 and #10: Dancing Tru Adventures, the puppet show). No post leads with an item from its own last post, and none repeats a last-week event except Cerita Kita in #3 (recurring, not the lead).
- Photos: `photos.json`, 20 photos. Swapped after viewing: Wolf Alice and Slowdive posters print LAMC ticket URLs; the Read, Imagine & Create! poster carries a QR code; the Sentosa night-walk image is Sentosights-watermarked; the Rewind 2016 poster is celebrity likenesses with hashtags (dropped, so #17 has two photos).
- Lint: `social:fb-lint` clean (7 posts, 0 findings). The four landing pages returned 200 on 5 Dec.
- Cards: `cards.json`, rendered with `pnpm social:fb-cards -- output/social/fb-groups/2026-12-07`; every palette differs from that group's last card.

## What to measure

- GA4 → Traffic acquisition, filtered on `facebook / group`, split by `campaign` and `content` (2026-12-w2 against w1). This is the first week the four week-list groups land on `/events/week…` instead of the weekend page: compare their sessions per post with last week's.
