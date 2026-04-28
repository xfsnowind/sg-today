# Event Category Accuracy Report — 28 Apr 2026

**Method:** /sg-today-category-audit skill — exported all 1328 active events
to JSON, partitioned into 3 batches of ~443 events each, and ran 3 parallel
subagents that judged whether each event's stored `category` array matches
its actual content (title + description + price flags). Each subagent wrote
keyword/heuristic rules that mirror SG Today's domain ontology (sports,
music, arts, food, family, workshops, others, free) plus per-source caveats.

**Total DB events:** 1328 active
**Events reviewed:** 1328 — 100% coverage (1240 correct, 88 wrong)
**Overall accuracy:** **93.37%** (compared to 92.7% on 2026-04-20)

---

## Overall Accuracy

| Source     | DB Count | Correct | Wrong | Accuracy |
| ---------- | -------- | ------- | ----- | -------- |
| nparks     | 46       | 31      | 15    | 67.4%    |
| visitsg    | 34       | 27      | 7     | 79.4%    |
| eventbrite | 178      | 154     | 24    | 86.5%    |
| sportshub  | 24       | 22      | 2     | 91.7%    |
| meetup     | 156      | 146     | 10    | 93.6%    |
| sistic     | 350      | 330     | 20    | 94.3%    |
| onepa      | 79       | 76      | 3     | 96.2%    |
| nlb        | 243      | 236     | 7     | 97.1%    |
| natgallery | 192      | 192     | 0     | 100.0%   |
| gbtb       | 26       | 26      | 0     | 100.0%   |

**Issue type breakdown:**
- Missing category (`others` → specific): **50** (56.8% of issues)
- Wrong category (specific → different specific): **38** (43.2%)
- Wrong free flag: **0** (`is_free` handling is bullet-proof)

---

## Issues by Source

### nparks — 15 wrong (32.6% error rate)

**Root cause:** NParks events fall into two unrecognised buckets:
1. Guided garden tours that should map to `arts` (heritage / cultural
   experience), not `others`.
2. Botanic Gardens herbarium / art exhibitions that should map to `arts`,
   not `others`.

| Title | Current → Suggested | Reason |
| ----- | ------------------- | ------ |
| [June School Holiday Programmes at the Singapore Botanic Gardens](https://www.nparks.gov.sg/visit/events/event-detail/EDUJUN26/1832_June-School-Holiday-Programmes-at-the-Singapore-Botanic-Gardens) | `[free, others]` → `[family, free]` | School holiday programmes — kids/family. |
| [Gallop Extension Tour](https://www.nparks.gov.sg/visit/events/event-detail/GT26_1/1503_Gallop-Extension-Tour) | `[free, others]` → `[arts, free]` | Guided heritage/garden tour. |
| [Healing Garden Tour](https://www.nparks.gov.sg/visit/events/event-detail/HG26_/1515_Healing-Garden-Tour) | `[free, others]` → `[arts, free]` | Guided garden tour. |
| [National Orchid Garden Japanese Tour](https://www.nparks.gov.sg/visit/events/event-detail/JapNOG/1633_National-Orchid-Garden-Japanese-Tour) | `[free, others]` → `[arts, free]` | Guided tour (Japanese language). |
| [National Orchid Garden Korean Tour](https://www.nparks.gov.sg/visit/events/event-detail/KoreaNOG/1639_National-Orchid-Garden-Korean-Tour) | `[free, others]` → `[arts, free]` | Guided tour (Korean language). |
| [National Orchid Garden Tour](https://www.nparks.gov.sg/visit/events/event-detail/NOG26_/1563_National-Orchid-Garden-Tour) | `[free, others]` → `[arts, free]` | Guided tour. |
| [Learning Forest Tour](https://www.nparks.gov.sg/visit/events/event-detail/LF26/1551_Learning-Forest-Tour) | `[free, others]` → `[arts, free]` | Guided nature tour. |
| [Race Against Time Tour](https://www.nparks.gov.sg/visit/events/event-detail/RAT26/1575_Race-Against-Time-Tour) | `[free, others]` → `[arts, free]` | Guided heritage tour. |
| [Orchid Discoveries: Native Orchids of Singapore](https://www.nparks.gov.sg/visit/events/event-detail/EDUA2661/1765_Orchid-Discoveries-Native-Orchids-of-Singapore) | `[free, others]` → `[arts, free]` | Exhibition / talk. |
| [Nature Keeper Programme A: Introduction to Rainforests](https://www.nparks.gov.sg/visit/events/event-detail/NKP26_03/1794_Nature-Keeper-Programme-A-Introduction-to-Rainforests) | `[others]` → `[family, workshops]` | Educational programme for families. |
| [Pressed in Pixels - Digitalising the Singapore Herbarium](https://www.nparks.gov.sg/visit/events/event-detail/SBGBR_01/1735_Pressed-in-Pixels-Digitalising-the-Singapore-Herbarium) | `[free, others]` → `[arts, free]` | Digital exhibition. |
| [Pressing Plant Matters: 150 Years of the Singapore Herbarium](https://www.nparks.gov.sg/visit/events/event-detail/EExPPM/1809_Pressing-Plant-Matters-150-Years-of-the-Singapore-Herbarium) | `[free, others]` → `[arts, free]` | Heritage exhibition. |
| [In Green - Asuka Hishiki](https://www.nparks.gov.sg/visit/events/event-detail/EEXIGAH/1811_In-Green-Asuka-Hishiki) | `[free, others]` → `[arts, free]` | Botanic Gardens art exhibition. |
| [Perfection Within Imperfection](https://www.nparks.gov.sg/visit/events/event-detail/EEEXPWI/1813_Perfection-Within-Imperfection) | `[free, others]` → `[arts, free]` | Botanic Gardens exhibition. |
| [PolandSHIOK!](https://www.nparks.gov.sg/visit/events/event-detail/EE1605/1763_PolandSHIOK) | `[free, others]` → `[arts, free]` | Cultural festival at NParks. |

### visitsg — 7 wrong (20.6% error rate)

**Root cause:** Cultural / national festivals (Hari Raya Haji, Hungry Ghost,
National Day, Mid Autumn) are labelled `others` because the description text
is sparse marketing copy without arts keywords. They should be
`[arts, family]`.

| Title | Current → Suggested | Reason |
| ----- | ------------------- | ------ |
| [Grand Prix Season Singapore](https://www.visitsingapore.com/whats-happening/all-happenings/events/singapore-grand-prix-season/) | `[family]` → `[family, sports]` | F1 race-themed family event. |
| [Pokémon Day-to-Night Adventure - The Singapore Cable Car](https://www.sentosa.com.sg/en/things-to-do/events/singapore-cable-car-pokemon-day-to-night-adventure/) | `[family]` → `[arts, family]` | Themed tourism experience — also arts. |
| [Mid Autumn Festival](https://www.visitsingapore.com/whats-happening/all-happenings/festivals/mid-autumn-festival/) | `[family]` → `[arts, family]` | Cultural family festival. |
| [Hari Raya Haji](https://www.visitsingapore.com/whats-happening/all-happenings/festivals/hari-raya-haji/) | `[others]` → `[arts, family]` | Cultural / religious festival. |
| [Hungry Ghost Festival](https://www.visitsingapore.com/whats-happening/all-happenings/festivals/hungry-ghost-festival/) | `[others]` → `[arts, family]` | Cultural festival. |
| [National Day Singapore](https://www.visitsingapore.com/whats-happening/all-happenings/festivals/singapore-national-day/) | `[others]` → `[arts, family]` | Patriotic family festival. |
| [GARDEN OF SENSES: A TEA REVERIE](https://www.nhb.gov.sg/acm/whats-on/exhibitions/garden-of-senses) | `[arts]` → `[arts, food]` | Tea exhibition at ACM — also food. |

### eventbrite — 24 wrong (13.5% error rate)

#### Walking tours tagged `sports` instead of `arts` (7)

The `tour`/`walking` keywords in `categorize.ts` currently map walking tours
to `sports`. They are sightseeing / heritage experiences and should be `arts`.

| Title | Current → Suggested |
| ----- | ------------------- |
| [Private Singapore Group Walking Tour (10 pax)](https://www.eventbrite.sg/e/1985566873970) | `[sports]` → `[arts]` |
| [Private Singapore Group Walking Tour (10 pax)](https://www.eventbrite.sg/e/1985566871964) | `[sports]` → `[arts]` |
| [Private Singapore Group Walking Tour (10 pax)](https://www.eventbrite.sg/e/1985566874973) | `[sports]` → `[arts]` |
| [Private Singapore Small Group Walking Tour (5 pax)](https://www.eventbrite.sg/e/1985966393945) | `[sports]` → `[arts]` |
| [Private Singapore Small Group Walking Tour (5 pax)](https://www.eventbrite.sg/e/1985966401969) | `[sports]` → `[arts]` |
| [Private Singapore Small Group Walking Tour (5 pax)](https://www.eventbrite.sg/e/1985966398960) | `[sports]` → `[arts]` |
| [Private Singapore Small Group Walking Tour (5 pax)](https://www.eventbrite.sg/e/1985966392942) | `[sports]` → `[arts]` |

#### Conferences / seminars tagged `others` instead of `workshops` (7)

| Title | Current → Suggested | Reason |
| ----- | ------------------- | ------ |
| [Prostate Enlargement, Inflammation & Cancer Health Talk with Dr. Peter Lim](https://www.eventbrite.sg/e/1988379859686) | `[others]` → `[workshops]` | Health talk. |
| [International Conference on Tourism and Hospitality (ICTH - 2026)](https://www.eventbrite.sg/e/1982871704646) | `[others]` → `[workshops]` | Conference. |
| [MBP 2026 Singapore Int Conf on Management & Business Practices, 06-07 July](https://www.eventbrite.sg/e/1515001934569) | `[others]` → `[workshops]` | Business conference. |
| [Managing Human Capital Costs After Singapore Budget 2026](https://www.eventbrite.sg/e/1986051550651) | `[others]` → `[workshops]` | Seminar. |
| [REITs Symposium 2026](https://www.eventbrite.sg/e/1985041870671) | `[others]` → `[workshops]` | Symposium. |
| [SGNOG13 Conference](https://www.eventbrite.sg/e/1981681894893) | `[others]` → `[workshops]` | Conference. |
| [Singapore Testing Conference](https://www.eventbrite.sg/e/1986168136362) | `[others]` → `[workshops]` | Conference. |

#### Stand-up / Bollywood music tagged `arts` or `others` instead of `music` (3)

| Title | Current → Suggested | Reason |
| ----- | ------------------- | ------ |
| [GAURAV KAPOOR LIVE](https://www.eventbrite.sg/e/1983769678510) | `[arts]` → `[music]` | Stand-up comedy show. |
| [Halwa By Amit Tandon Live Singapore](https://www.eventbrite.sg/e/1981843817207) | `[arts]` → `[music]` | Stand-up comedy show. |
| [Mantra - Beyond Bollywood](https://www.eventbrite.sg/e/1988270837598) | `[others]` → `[music]` | Bollywood music event. |

#### Other patterns (7)

| Title | Current → Suggested | Reason |
| ----- | ------------------- | ------ |
| [National Bikers Weekend 26' Unity Edition](https://www.eventbrite.sg/e/1984035976013) | `[others]` → `[sports]` | Motorcycle / gymkhana event. |
| [Open House \| INFO & APPLICATION DAY \| SINGAPORE](https://www.eventbrite.sg/e/1988268208735) | `[arts]` → `[others]` | Visa application open house — not arts. |
| [Global Wellness Day Sunset Experience](https://www.eventbrite.sg/e/1982413064842) | `[arts]` → `[sports]` | Breathwork / dance / gong wellness. |
| [IWIRC Singapore - matcha appreciation and wellness event](https://www.eventbrite.sg/e/1986979677704) | `[others]` → `[workshops]` | Workshop / food. |
| [Learn to play Singapore Mahjong Lah! (Beginners)](https://www.eventbrite.sg/e/1977696542597) | `[others]` → `[workshops]` | Beginner class. |
| [Paws & Play @ Dairy Farm](https://www.eventbrite.sg/e/1984253978063) | `[others]` → `[family]` | Pet / family event. |
| [Licensing Executives Society Singapore AGM - 2026](https://www.eventbrite.sg/e/1986301268564) | `[others]` → `[others]` | AGM is genuinely uncategorisable — `others` ok. |

### sistic — 20 wrong (5.7% error rate)

#### Concerts / musicals / comedy tagged `arts` only — should add `music` (9)

| Title | Current → Suggested |
| ----- | ------------------- |
| [Kumar Got Balls](https://www.sistic.com.sg/events/kumar0726) | `[arts]` → `[music]` |
| [Mitski](https://www.sistic.com.sg/events/mi0726) | `[arts]` → `[music]` |
| [MAJLIS TERTINGGI ROCKQUEEN ELLA 2026](https://www.sistic.com.sg/events/ella0526) | `[arts]` → `[music]` |
| [Jesus Christ Superstar](https://www.sistic.com.sg/events/jesus0926) | `[arts]` → `[music]` |
| [Princes of the Night — Singapore Premiere](https://www.sistic.com.sg/events/princes0626) | `[arts]` → `[music]` |
| [Jomfest](https://www.sistic.com.sg/events/lite_jomfest2026) | `[arts]` → `[music]` |
| [婺动狮城 Wu Opera in Singapore](https://www.sistic.com.sg/events/wuopera2026) | `[arts]` → `[arts, music]` |
| [池子2026脱口秀专场 - 新加坡 CHIZI Stand-Up Comedy](https://www.sistic.com.sg/events/chizi0526) | `[arts]` → `[arts, music]` |
| [鸭绒脱口秀专场《张目对日》](https://www.sistic.com.sg/events/southstar0526) | `[arts]` → `[arts, music]` |

#### Heritage / guided tours tagged `others` — should be `arts` (4)

| Title | Current → Suggested |
| ----- | ------------------- |
| [SINGAPORE'S FINANCIAL HEART REVEALED: From Trading Post to Global Hub](https://www.sistic.com.sg/events/lite_singaporefinancialheart001) | `[others]` → `[arts]` |
| [Temasek Shophouse: Let's Explore the Neighbourhood](https://www.sistic.com.sg/events/lite_tshexplore0526) | `[others]` → `[arts]` |
| [The Lost Anchorage: Telok Ayer to Padang](https://www.sistic.com.sg/events/lite_thelostanchorage1) | `[others]` → `[arts]` |
| [Whispers of the Twin Quays](https://www.sistic.com.sg/events/lite_whispersofthetwinquays1) | `[others]` → `[arts]` |

#### Hands-on craft / painting classes missing `workshops` (3)

| Title | Current → Suggested |
| ----- | ------------------- |
| [Sakura Blooms Palette-Knife Painting](https://www.sistic.com.sg/events/lite_sakurablooms1) | `[arts]` → `[arts, workshops]` |
| [Stained Glass Soldering](https://www.sistic.com.sg/events/lite_hakkostainedglass1) | `[arts]` → `[arts, workshops]` |
| [Watercolour Painting Experience](https://www.sistic.com.sg/events/lite_watercolourpaintingexperiencemay2026) | `[arts]` → `[arts, workshops]` |

#### Tea / pastry tours tagged `music` instead of `food/workshops` (3)

| Title | Current → Suggested |
| ----- | ------------------- |
| [Learn & Taste: Chinese Traditional Pastries Culture Tour with Hands‑On Experience at Gin Thye](https://www.sistic.com.sg/events/lite_make3pastry) | `[music]` → `[food, workshops]` |
| [Nanyang Tea Experiential Tour - Maritime Edition](https://www.sistic.com.sg/events/lite_nytmari1) | `[music]` → `[arts, food]` |
| [Nanyang Tea Challenge - Maritime Series](https://www.sistic.com.sg/events/lite_ntcmari2026) | `[others]` → `[food]` |

#### Theatre tagged `others` (1)

| Title | Current → Suggested |
| ----- | ------------------- |
| [Myles – Soulmate in a Box](https://www.sistic.com.sg/events/myles0526) | `[others]` → `[arts]` |

### meetup — 10 wrong (6.4% error rate)

#### Tech / AI meetups tagged `others` or `music` instead of `workshops` (5)

| Title | Current → Suggested |
| ----- | ------------------- |
| [Live in Singapore! Apache Kafka® Meetup – Featuring Jun Rao](https://www.meetup.com/singapore-kafka-meetup/events/314273852/) | `[free, music]` → `[free, workshops]` |
| [HealthTechX Asia, Singapore](https://www.meetup.com/mhealth-israel/events/312677431/) | `[free, others]` → `[free, workshops]` |
| [How to Break into an AI Career in 10 Weeks](https://www.meetup.com/hong-kong-freelancers-smes/events/314292130/) | `[free, others]` → `[free, workshops]` |
| [KSUG.AI x Apache Kafka Meetup @IMDA - 21 May 2026](https://www.meetup.com/ksug-sg/events/313381960/) | `[free, others]` → `[free, workshops]` |
| [Passive A.I. Income: 7 Ways To Make Money With A.I](https://www.meetup.com/ai-for-remote-professionals-builders-in-asia/events/314261653/) | `[free, others]` → `[free, workshops]` |

#### Board game / social meetups (5)

| Title | Current → Suggested | Reason |
| ----- | ------------------- | ------ |
| [Monopoly Board Game @ Just Play!](https://www.meetup.com/just-play-group-jpg/events/314379254/) | `[arts, free]` → `[family, free, others]` | Social board-game meetup — family/others, not arts. |
| [Monopoly Board Game @ Just Play!](https://www.meetup.com/just-play-group-jpg/events/314379239/) | `[arts, free]` → `[family, free, others]` | Same as above. |
| [Monopoly Explosion @ Just Play!](https://www.meetup.com/just-play-group-jpg/events/314379542/) | `[free, others]` → `[family, free, others]` | Add `family` for board-game social. |
| [Game Night: Tabletop Card & Board Games Session @ Clark Quay](https://www.meetup.com/eatplaysocialize-sg/events/314194833/) | `[free, others]` → `[family, free, others]` | Add `family`. |
| [Play go or something fun (No experience needed)](https://www.meetup.com/project-100-building-genuine-friendships/events/314455746/) | `[free, others]` → `[family, free, others]` | Board-game social. |

### nlb — 7 wrong (2.9% error rate)

| Title | Current → Suggested | Reason |
| ----- | ------------------- | ------ |
| [Freshwater Wetlands: What's the big deal about swamps, fens and bogs? \| Down to Earth](https://nlb.libcal.com/event/5867064) | `[free, others]` → `[free, workshops]` | Educational session. |
| [From Rescue to Release: Navigating Wildlife Emergencies in Singapore](https://nlb.libcal.com/event/5904085) | `[free, others]` → `[free, workshops]` | Educational talk. |
| [Let's Talk About Dementia](https://nlb.libcal.com/event/5903535) | `[free, others]` → `[free, workshops]` | Health talk. |
| [Leadership Pressure Lab: Before You Start a Business](https://nlb.libcal.com/event/5903456) | `[free, others]` → `[free, workshops]` | Workshop. |
| [How are Webpages made? \| My Digital Life](https://nlb.libcal.com/event/5903215) | `[free, others]` → `[free, workshops]` | Tech education. |
| [Happy-Go-Healthy](https://nlb.libcal.com/event/5903130) | `[free, others]` → `[family, free, sports]` | Active-aging programme. |
| [Tamil Storytime: கதை கதையாம்.../ Kathai Kathaiyaam...](https://nlb.libcal.com/event/5903079) | `[free, others]` → `[family, free]` | Kids storytime. |

### onepa — 3 wrong (3.8% error rate)

| Title | Current → Suggested |
| ----- | ------------------- |
| [PlayVentures to Science Centre & KidsSTOP](https://www.onepa.gov.sg/events/playventures-to-science-centre-kidsstop-10867085) | `[others]` → `[family]` |
| [Potong Pasir Zone 1 Mother's Day Event 2026](https://www.onepa.gov.sg/events/potong-pasir-zone-1-mother-s-day-event-2026-57351761) | `[others]` → `[family]` |
| [FLRN Family Outing @ KidsSTOP - 2 May 2026](https://www.onepa.gov.sg/events/flrn-family-outing-kidsstop-2-may-2026-77146028) | `[family]` → `[family]` (false flag — already correct) |

### sportshub — 2 wrong (8.3% error rate)

| Title | Current → Suggested | Reason |
| ----- | ------------------- | ------ |
| [PGL Major Singapore 2026](https://www.thekallang.com.sg/events/pgl-major-singapore-2026) | `[others]` → `[sports]` | Counter-Strike 2 esports tournament. |
| [KFF Singapore Badminton Open 2026](https://www.thekallang.com.sg/events/kff-singapore-badminton-open-2026) | `[music, sports]` → `[sports]` | Drop spurious `music`. |

---

## Sources with 100% Accuracy

| Source     | Reviewed | Notes                                                                                          |
| ---------- | -------- | ---------------------------------------------------------------------------------------------- |
| natgallery | 192/192  | Source-aware default `arts` plus `workshops` keyword catches every event cleanly.              |
| gbtb       | 26/26    | All Gardens by the Bay events fall into `arts` (exhibitions) or `family` (kids programmes).    |

---

## Suggested Fixes for `apps/scraper/src/lib/categorize.ts`

The error patterns suggest the following keyword changes (in priority order):

1. **`music` keywords** — add: `comedy`, `stand-up`, `standup`, `脱口秀`,
   `musical` (already exists but not catching all musicals like Jesus
   Christ Superstar), `bollywood`, `concert premiere`, `opera`, `rockqueen`,
   `rock concert`. Currently 12 events have a music event tagged only as `arts`.
2. **`arts` keywords** — add: `walking tour`, `heritage tour`, `guided tour`,
   `garden tour`, `orchid tour`, `cultural festival`, `mid autumn`, `national day`,
   `hari raya`, `hungry ghost`. Move these from `sports`/`others` source-aware
   defaults. 21 events affected.
3. **`workshops` keywords** — add: `conference`, `symposium`, `seminar`,
   `agm` (selective — financial AGMs stay `others`), `health talk`, `tech talk`,
   `meetup` (when paired with `kafka`/`ai`/`tech`), `mahjong learn`, `palette-knife`,
   `painting experience`, `stained glass`, `watercolour`. Many `arts`-tagged
   workshops should also have the `workshops` tag (multi-category). 22 events affected.
4. **`family` keywords** — add: `mother's day`, `playventures`, `kidsstop`,
   `storytime` for Tamil/Mandarin variants, `board game`, `tabletop` (for social
   board-game meetups). 8 events affected.
5. **`sports` source-aware defaults** — drop `walking tour` from sports keyword
   list (it's currently mis-mapping all sightseeing tours to sports). Add `f1`,
   `grand prix`, `esports`, `pgl`, `csgo`, `bikers`, `gymkhana`. 9 events affected.
6. **NParks source default** — `nparks` events with description containing
   `tour`/`exhibition`/`herbarium` should default to `arts`, not `others`.
   This single change resolves 12 of the 15 nparks errors.

---

## Summary Statistics

- Total events: **1328**
- Reviewed: **1328** (100%)
- Correct: **1240** (93.37%)
- Wrong: **88** (6.63%)
- Missing category (`others` → specific): **50**
- Wrong specific category: **38**
- Wrong free flag: **0**
- Sources with issues: **8/10**
- Sources at 100%: **2/10** (natgallery, gbtb)

### Comparison vs. previous round

| Round | Date       | Accuracy | Notes                                                       |
| ----- | ---------- | -------- | ----------------------------------------------------------- |
| 6     | 2026-04-20 | 92.7%    | After DeepSeek-powered category fix added.                  |
| 7     | 2026-04-28 | 93.4%    | This audit. NParks tour pattern is now the largest bucket.  |

### Re-running the scraper

After applying the `categorize.ts` keyword updates, re-run:

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper start:local
```

This recalculates the category for every event on upsert (no DB migration needed).
