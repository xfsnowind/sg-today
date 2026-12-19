# FB group posts: week of 21 Dec 2026

Christmas week. #10 and #13 list Mon 21 – Sun 27 Dec and #11 lists Tue 22 – Sun 27 Dec, all linking to `/events/week…`; #1, #5 and #7 list Fri 25 – Sun 27 Dec. Fri 25 Dec is a public holiday, so several venues change their hours that day (Spark!Lab is closed, PAssion Wave has no slots), and the posts say so where it matters. Hooks come from the events: Handel's Messiah by Bach Collegium Japan, the Thousand-Hand Guanyin dance drama and Chyi Chin at the Sands Ballroom on the weekend, Orchard Road's Christmas Eve street party, free orchids on Christmas Day and Monkey Goes West's last week.

Written on Sat 19 Dec, two days before the first slot.

| # | Group | Post on | File | Image | Link / UTM campaign |
|---|---|---|---|---|---|
| 1 | All About Singapore - Events | Wed 23 Dec, 10am (group's best: 8–9am) | `1-all-about-singapore-events.md` | `card-1-events.png` | `allabout-events` → `/events/weekend` |
| 3 | Sengkang & Punggol Neighbours | **skipped this week**: only 3 Northeast picks survived the fact-check (fewer than 4) | — | — | — |
| 5 | Great Activities For Kids in Singapore | Thu 24 Dec, 5pm (group's best: 8–9pm) | `5-great-activities-for-kids.md` | `card-5-kids-outdoor.png` | `kiddygreat` → `/events/weekend/family` |
| 7 | Kids & Family Events in SG | Fri 25 Dec, 12–1pm (Christmas Day) | `7-kids-family-events-sg.md` | `card-7-kids-shows.png` | `kids-family-events` → `/events/weekend/family` |
| 10 | SG Parents (With Primary School Children) | Mon 21 Dec, 12–1pm | `10-sg-parents-primary.md` | `card-10-primary.png` | `sg-parents-primary` → `/events/week/family` |
| 11 | Our Tampines Hub SG | Tue 22 Dec, 10am (group's best: 8–9am) | `11-our-tampines-hub.md` | `card-11-east.png` | `tampines-hub` → `/events/week` |
| 13 | Singapore Events | Mon 21 Dec, 10am (group's best: 8–9am) | `13-singapore-events.md` | `card-13-events.png` | `sg-events` → `/events/week` |
| 14 | All About Singapore - Arts & Culture | **skipped this week** (repost gap runs past Thursday; last post Wed 16 Dec) | — | — | — |
| 15 | All About Singapore - Fitness, Sports & Recreation | **skipped this week** (repost gap; last post Wed 16 Dec) | — | — | — |
| 16 | All About Singapore - Eat & Drink | **skipped this week** (repost gap; last post Wed 16 Dec) | — | — | — |

Every link uses `utm_source=facebook&utm_medium=group&utm_content=2026-12-w4`. Earlier weeks were `2026-10-w4` … `2026-12-w3`.

## How to post

Not armed yet. On your go-ahead: `pnpm social:fb-publish -- --arm output/social/fb-groups/2026-12-21` (from `apps/scraper`). The first slot is #13 on **Mon 21 Dec at 10am**, so arm by Sunday night. The launchd job then posts each one at its slot as the Sgtoday Page, with its card and photos (`photos.json`: #13 and #11 have two, the rest three).

- **#7 posts on Christmas Day** at 12pm. The Mac has to be awake then; a miss catches up until Sat 26 Dec 12pm.
- **#1** is the All About network's only post this week. Its 12 Dec post was the last one up, so the 10-day gap is clear for Wed 23 Dec. Never resend it if it sits pending.
- Editing a post after arming stops it from going up. Re-run `--arm` afterwards.

## Before posting: recheck these

- **Seats and registration (on 19 Dec):** Festival Sukan Melayu chair yoga 13 of 60, silat 22 of 30 (#11; closes Sat 1pm); Woodlands ukulele concert 190 seats (#7); What's in my water? 15 places, register on site (#5, #10).
- **PAssion Wave two-for-one kayak (#11):** sales for 26–27 Dec open on Mon 21 Dec; 6 slots a session; no slot on Fri 25 Dec.
- **Sentosa Intertidal Exploration (#10):** the page's dated list (Tue 2.30pm … Sun 5pm) disagrees with its sample itinerary (7.30pm). The post says "confirm your start time".
- **Lee Kong Chian Natural History Museum (#10):** the museum's own site was blocked, so Christmas Day opening is unverified (the post says to check). Closed Mondays.
- **Christmas Day hours not stated on the page:** Trapped (not used), Sentosa 4D AdventureLand (#7), Zoolympix (#10), Ranger Buddies Christmas (#7). Christmas Wonderland and Gardens-A-Glow list no closure.
- **Weather:** Borealis is called off in rain (#1, #5); the Christmas Eve street party (#11, #13), Gardens-A-Glow (#1, #5) and the Sungei Buloh walk (#5, #10) are outdoors.
- **Ticketed shows** (SISTIC shows no per-tier sold-out flag): Handel's Messiah, Thousand-Hand Guanyin, Chyi Chin, Monkey Goes West, Twelfth Night, Festival Winds, WBAS, Home Alone, Sharul Channa.
- **Gardens-A-Glow, Borealis, Christmas Wonderland** end on 3 Jan; the National Orchid Garden's free entry is Christmas Day only.

## Data notes

- Pools: 271 events for Fri 25 – Sun 27 Dec (`_pool.txt`) and 314 for Mon 21 – Sun 27 Dec (`_pool-week.txt`), after the availability checker dropped what it found full, gone or online. 15 / 16 Northeast and 9 east events.
- Three subagents checked 75 candidates on the organisers' own pages on 19 Dec (SISTIC event-detail API, Esplanade, Eventbrite JSON-LD, Sentosa's page data, Gardens by the Bay, Mandai, NParks, nlb.libcal.com, onePA, National Gallery, Luma). onePA was readable (no Incapsula challenge); lkcnhm.nus.edu.sg was blocked.
- DB facts that were wrong and are corrected in these posts:
  - Christmas Classics at Capitol: only Home Alone (Wed 23 Dec 7pm) is in the week; the DB ran Mon–Wed.
  - Monkey Goes West: no Monday show; Sun 27 Dec is a single 1.30pm show; Tue–Thu $55–105, Fri–Sun $60–120.
  - Handel's Messiah: two shows, Sat 7.30pm and Sun 4pm (the DB had one run to midnight).
  - Thousand-Hand Guanyin: Sat 8pm, Sun 2.30pm and 8pm.
  - Esplanade's free Come Together shows: real slot times (e.g. Thomson Swing Band 7.15pm & 8.30pm; New Stream Brass Band 10-minute sets at 6.55, 8 and 9.15pm; Craft Together hourly 3–6pm).
  - Shahqil Shah: The Lemon Stand, 12 Queen Street, $37.78 with fees, 18+.
  - 3D Printing Bootcamp: The Young Maker, 35 Lowland Road, $189.70 (DB $180); ages 7–14, parents do not stay.
  - Sentosa Intertidal Exploration: one 90-minute session a day Tue–Sun, from $96.39 (the DB had 00:00 placeholders, no price).
  - Borealis: Mon, Sat and Sun only, 9.05–9.20pm (the DB had 8–8.30pm daily).
  - Christmas on A Great Street: lights 6.30pm–midnight Sun–Thu, to 2am Fri–Sat; Great Christmas Village 10am–6.59pm; Christmas Eve Street Party 8pm–12.15am (the DB had 08:00 times).
  - Zoolympix: 11.30am–8.30pm daily on the Mandai Wildlife East Lawn, $20.
  - Sentosa 4D AdventureLand: 12–7pm (the DB ended at 8am); combo $44.90 / $35.
  - Fantastical Tales, Bukit Panjang: Sat **and** Sun 2pm.
  - Festival Sukan Melayu: $0–10 (DB $0–12); chair yoga free, silat $10, ages 5–35.
  - Chinese Penjing: Crafted Identity, City Sprouts @ Bedok, Sat & Sun only in December, three slots.
  - PAssion Wave family kayak: Wed–Sun only, $5 covers two, 12+ with SCF 1-star.
- Left out:
  - **No session in the window:** Baby Beat, the Sentosa Kayaking Trail, the Siloso Headland Intertidal Programme (ballot, Oct–Nov only).
  - **Closed, residents-only or invited:** the BRP Crest crochet workshop (sales ended 5 Dec), Anchorvale CC Christmas of Care (Sengkang West residents; closing 19 Dec), the Tampines Changkat takraw competition (invited teams), Everyone Can Take Wow Pictures at SAFRA Punggol (its only session is Christmas Day; the page does not say it runs).
  - **Would be closed by the post:** Sentosa Naturalist Night Adventure and Introduction to Birdwatching (sales close two days before; #5 posts Thu 24 Dec), Lakeside Garden (North) Guided Tour (registration closes three days before).
  - **Not fit:** Spark!Lab (closed on Christmas Day and last week's lead for #3 and #10), the FRIENDMAS BBQ (an AI and tech networking event), River Vault (a Mandarin concert listed under its Chinese name).
- **#3 skipped.** After the fact-check, the Northeast had three picks: Spark!Lab at Punggol, Storytime at Serangoon and Make Inclusive Tech Sunday at Punggol (5 seats left). The skill's rule is four.
- Overlap: the three kids posts lead differently (#10 the 3D Printing Bootcamp, #5 the Orchid Garden's free Christmas Day, #7 the Ranger Buddies Christmas). #5 and #10 share two Saturday walks (What's in my water?, Race Against Time) of nine and eight; #7 and #10 share only Monkey Goes West; #5 and #7 share nothing. No post leads with an item from its group's last post; Monkey Goes West (#7, #10), Craft Together (#7), Gardens-A-Glow (#5), the penjing workshop and Tampines storytime (#11) return, not as leads.
- Photos: `photos.json`, 16 photos. Swapped after viewing: the Thousand-Hand Guanyin banner carries a QR code and sistic.com.sg; the Sentosa Intertidal photo is Sentosights-watermarked; the Fantastical Tales image is a title card only; the Chyi Chin banner is all Chinese text; the Home Alone poster also shows It's a Wonderful Life, which screened on 15 Dec (dropped, so #13 has two). Twelfth Night and Festival Winds had no image; Gardens-A-Glow and the Orchid Garden were under 600px.
- Lint: `social:fb-lint` clean (6 posts, 0 findings). `/events/weekend`, `/events/weekend/family`, `/events/week` and `/events/week/family` returned 200 on 19 Dec.
- Cards: `cards.json`, rendered with `pnpm social:fb-cards -- output/social/fb-groups/2026-12-21`; every palette differs from that group's last card.

## What to measure

- GA4 → Traffic acquisition, filtered on `facebook / group`, split by `campaign` and `content` (2026-12-w4 against w3). Christmas week is a holiday week: expect fewer weekday clicks on the week lists.
- #7's Christmas Day midday post against its usual Friday reach.
- #1: how soon the network approves a Wednesday post (the second Wednesday after the rule change).
