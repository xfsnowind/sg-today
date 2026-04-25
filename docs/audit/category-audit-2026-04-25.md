# Category Audit Issues — Round 3 (Post-Fix)

**Total: 108 issues across 1062 events (90% accuracy)**

---

## Paid Events Incorrectly Tagged "free" (21)

| # | Title | Source | Current | Suggested | Reason |
|---|-------|--------|---------|-----------|--------|
| 1 | [Paid Event] GopherCon Singapore 2026 | meetup | ["workshops","free"] | ["workshops"] | Title explicitly says '[Paid Event]' but categorized as free |
| 2 | Delicious Hunger: Walk with Hai Fan | sistic | ["sports","free"] | ["sports"] | Marked 'free' but is_free=false and has price (pm=25, px=42) |
| 3 | Function Room Rental Singapore (KOKOMO Beach Club & Sentosa) | eventbrite | ["others","free"] | ["others"] | function room rental has 'free' but f=false |
| 4 | Isles in Aria | sistic | ["music","free"] | ["music"] | has 'free' category but f=false and price exists (pm=50, px=None); has 'free' ca |
| 5 | Kahchun Wong’s Pictures at an Exhibition | sistic | ["music","arts","free"] | ["music","arts"] | has 'free' category but f=false and price exists (pm=15, px=100); has 'free' cat |
| 6 | Lotus in Chinese Ink | gbtb | ["others","free"] | ["others"] | has 'free' category but f=false |
| 7 | Open House / INFO & APPLICATION DAY / SINGAPORE | eventbrite | ["arts","free"] | ["arts"] | has 'free' but f=false |
| 8 | Orchids & Our Heritage: A Singapore Story | sistic | ["workshops","free"] | ["workshops"] | has 'free' category but f=false and price exists (pm=94, px=None); has 'free' ca |
| 9 | Private Singapore Group Walking Tour (10 pax) | eventbrite | ["sports","free"] | ["sports"] | private walking tour has 'free' but f=false |
| 10 | Private Singapore Small Group Walking Tour (5 pax) | eventbrite | ["sports","free"] | ["sports"] | private walking tour has 'free' but f=false |
| 11 | PWJLG - Project Blue Wave Ambassador Training for kids (25 A | onepa | ["family","free"] | ["family"] | has 'free' but f=false |
| 12 | REBOOST: COACHING WALKSHOP IN THE PARK | meetup | ["sports","free"] | ["sports"] | has 'free' category but f=false and price exists (pm=25, px=25); has 'free' cate |
| 13 | Singapore Biggest Joint Renovation Fair | eventbrite | ["others","free"] | ["others"] | Has free category but f=false |
| 14 | Singapore Private Kayaking Tour(Kids & Pets Friendly) | eventbrite | ["family","free"] | ["family"] | Has free category but f=false |
| 15 | Singapore Pub Crawl | eventbrite | ["others","free"] | ["others"] | Has free category but f=false |
| 16 | Urban Sketching - Singapore Shophouse w. Watercolour Paintin | eventbrite | ["arts","workshops","free"] | ["arts","workshops"] | Has free category but f=false |
| 17 | Urban Sketching - Singapore Shophouse w. Watercolour Paintin | eventbrite | ["arts","workshops","free"] | ["arts","workshops"] | Has free category but f=false |
| 18 | Urban Sketching - Singapore Shophouse with Watercolour Paint | eventbrite | ["arts","workshops","free"] | ["arts","workshops"] | Has free category but f=false |
| 19 | W Residences Singapore - Marina View Showflat Appointment | eventbrite | ["others","free"] | ["others"] | Has free category but f=false |
| 20 | Waterfront Living Singapore Sentosa Cove Showflat Appointmen | eventbrite | ["others","free"] | ["others"] | Has free category but f=false |
| 21 | Woodgrove Zone 6 RN Fitness & Wellness Day 2026 | onepa | ["sports","free"] | ["sports"] | Has free category but f=false |

## Music Events Missing "music" Category (23)

| # | Title | Source | Current | Suggested | Reason |
|---|-------|--------|---------|-----------|--------|
| 1 | [Cancelled] London's West End Rising Stars | sistic | ["others"] | ["music","arts"] | London's West End Rising Stars is a musical theatre show, should be music/arts |
| 2 | 2025-26 TREASURE TOUR [PULSE ON] IN SINGAPORE | sportshub | ["others"] | ["music"] | TREASURE is a K-pop group; this is a music concert tour |
| 3 | AKU AWIE - EL DIVO | sistic | ["arts"] | ["music"] | AWIE is a music artist; this is a music concert, not arts |
| 4 | Björn Again - The ABBA Forever Tour [G] | sistic | ["arts"] | ["music"] | ABBA tribute band concert is music, not arts |
| 5 | Chloe Chua & Hannu Lintu – Jewel and Titan | sistic | ["arts"] | ["music"] | Chloe Chua is a violinist; this is a classical music concert |
| 6 | Daniel Caesar - Son of Spergy Tour in Singapore | sportshub | ["others"] | ["music"] | Daniel Caesar is a music artist; this is a concert tour |
| 7 | Earth, Wind & Fire Experience by Al McKay: Live in Singapore | eventbrite | ["others"] | ["music"] | Earth, Wind & Fire is a music group; this is a live music concert |
| 8 | Happy Sing-Along 欢喜来唱歌 2026 | sistic | ["arts"] | ["arts","music"] | sing-along event should be music |
| 9 | Harmonies for Hope | gbtb | ["others"] | ["music"] | Harmonies for Hope is music |
| 10 | LAMC Presents Daft Funk Live in Singapore | sistic | ["others"] | ["music"] | Daft Funk Live is music, not others |
| 11 | Mozart’s Sinfonia Concertante and Mahler’s Titan | sistic | ["arts"] | ["arts","music"] | orchestral concert should include music |
| 12 | PASSIONARTS CACC - I.AM.LIVE - GOLDEN MELODIES  2026 [The Au | onepa | ["others"] | ["others","music"] | golden melodies audition is music |
| 13 | Shaggy Live in Singapore | sistic | ["arts"] | ["music"] | Shaggy is a music artist; live concert should be music |
| 14 | Simple Plan “The Bigger Than You Think!” Tour | sportshub | ["arts"] | ["music"] | Simple Plan is a rock band; should be music |
| 15 | SM Classics Live in Singapore 2026 | sistic | ["arts"] | ["music"] | SM Classics Live is a music concert |
| 16 | The Neighbourhood - THE WOURLD TOUR | sistic | ["arts"] | ["music"] | The Neighbourhood is a music band; tour should be music |
| 17 | The Unstoppable Tour Shreya Ghoshal 2026 | sistic | ["arts"] | ["music"] | Shreya Ghoshal is a music singer; should be music |
| 18 | Thee Sacred Souls Live in Singapore | sistic | ["arts"] | ["music"] | Thee Sacred Souls is a music band |
| 19 | TINC Presents 'After Rain' : INTO THE LIGHT Tour - Live in S | eventbrite | ["others"] | ["music"] | TINC INTO THE LIGHT Tour is a music concert |
| 20 | TPCC Presents: Tintinnabuli! | sistic | ["others"] | ["music"] | TPCC choir performing Tintinnabuli is a music concert |
| 21 | Vidura Bandara Rajapaksa - The Paradise Gothic Tour | sistic | ["arts"] | ["music"] | Vidura Bandara Rajapaksa is a music artist |
| 22 | WALI x UNGU : Satu Cinta, Seribu Doa | sistic | ["arts"] | ["music"] | WALI and UNGU are Indonesian music bands |
| 23 | 爱的天地-刘家昌新加坡纪念音乐会2 | sistic | ["arts"] | ["music"] | Liu Jiachang is a famous music composer; should be music |

## Non-Sports Events Tagged "sports" (16)

| # | Title | Source | Current | Suggested | Reason |
|---|-------|--------|---------|-----------|--------|
| 1 | [Tech Talk] First Responder: A system-aware AI agent for roo | meetup | ["sports","free"] | ["others","free"] | Tech talk about AI, not sports |
| 2 | Adieu HFC & Sentosa CoVe Marina, an evening of Coastal Luxur | meetup | ["sports","free"] | ["others","free"] | Social/scenic evening event, not sports |
| 3 | BOOK RANGERS CLUB! / புத்தகப் படையினர் | nlb | ["sports","family","free"] | ["family","free"] | Book club for children, not sports |
| 4 | Heritage Stories At The Singapore Botanic Gardens | eventbrite | ["arts","sports"] | ["arts"] | heritage stories tour is not sports |
| 5 | Iskandar JB Jalan Jalan & Makan Makan ⛴️🤩🌄🍢🚶‍♀️ | meetup | ["sports","free"] | ["free","others"] | JB trip is not sports |
| 6 | Mentor Walks Singapore: Get guidance and grow your network | eventbrite | ["sports"] | ["others"] | mentor walks is networking, not sports |
| 7 | Mentor Walks Singapore: Get guidance and grow your network | eventbrite | ["sports"] | ["others"] | mentor walks is networking, not sports |
| 8 | Mentor Walks Singapore: Get guidance and grow your network | eventbrite | ["sports"] | ["others"] | mentor walks is networking, not sports |
| 9 | Mentor Walks Singapore: Get guidance and grow your network | eventbrite | ["sports"] | ["others"] | mentor walks is networking, not sports |
| 10 | Once Upon a Care Journey: Healthcare Stories Brought to Life | nlb | ["sports","family","free"] | ["family","free"] | healthcare storytelling is not sports |
| 11 | Perfume Making Workshop By Scentopia | sistic | ["sports","workshops"] | ["workshops"] | perfume making workshop is not sports |
| 12 | Princes of the Night – Live in Singapore | visitsg | ["arts","sports","workshops"] | ["arts"] | theatre show is not sports; theatre show is not workshops |
| 13 | Storytime at Queenstown Library | nlb | ["sports","family","free"] | ["family","free"] | Storytime is not a sports event |
| 14 | Storytime at Yishun Library | nlb | ["sports","family","free"] | ["family","free"] | Storytime is not a sports event |
| 15 | Storytime with Wellington Primary School Teachers at Sembawa | nlb | ["sports","family","free"] | ["family","free"] | Storytime is not a sports event |
| 16 | SWP #175: Photo Walk - Keong Saik | meetup | ["arts","sports","free"] | ["arts","free"] | Photo walk is arts, not sports |

## Non-Food Events Tagged "food" (5)

| # | Title | Source | Current | Suggested | Reason |
|---|-------|--------|---------|-----------|--------|
| 1 | [Clark Quay 🏙️] Weekend Card & Board Games Session | meetup | ["food","free"] | ["others","free"] | Board games session, not food-related |
| 2 | Charity work at Shan You! | meetup | ["food","free"] | ["others","free"] | Charity/volunteer work, not food |
| 3 | Learning Day (May 2026) | nlb | ["food","free"] | ["free","others"] | NLB learning day is not food |
| 4 | Party Singapore - Bespoke Pub Crawl | eventbrite | ["food"] | ["others"] | pub crawl is nightlife/social, not food |
| 5 | Upcycling Waste into a Mini Desktop Garden / Down to Earth | nlb | ["food","workshops","free"] | ["workshops","free"] | Desktop garden workshop is not food-related |

## Events Incorrectly Tagged "workshops" (15)

| # | Title | Source | Current | Suggested | Reason |
|---|-------|--------|---------|-----------|--------|
| 1 | ASIA PROPHETIC & REVIVAL CONFERENCE - SINGAPORE 2026 | eventbrite | ["workshops"] | ["others"] | Religious conference, not a workshop |
| 2 | Fantasia: Yan Huichang and SCO 八音乐宴: 阎惠昌与新加坡华乐团 | sistic | ["music","workshops"] | ["music"] | SCO (Singapore Chinese Orchestra) concert, not a workshop |
| 3 | Finance Magnates Singapore | eventbrite | ["workshops"] | ["others"] | Finance conference/summit, not a workshop |
| 4 | Finance Magnates Singapore Summit 2026 | eventbrite | ["workshops"] | ["others"] | Finance conference/summit, not a workshop |
| 5 | Games Sunday! #171 @Toa.Payoh.Central | meetup | ["workshops","free"] | ["free","others"] | board games social is others, not workshops |
| 6 | International Conference on Tourism and Hospitality (ICTH -  | eventbrite | ["workshops"] | ["others"] | conference/symposium is others, not workshops |
| 7 | Mother's Day Concert 2026: Encounter II - Liang Wern Fook's  | sistic | ["music","workshops"] | ["music"] | concert is not workshops |
| 8 | Movie Screening @ Queenstown Library | nlb | ["arts","workshops","free"] | ["arts","free"] | movie screening is arts, not workshops |
| 9 | REITs Symposium 2026 | eventbrite | ["workshops"] | ["others"] | conference/symposium is others, not workshops; financial symposium is others, no |
| 10 | SGNOG13 Conference | eventbrite | ["workshops"] | ["others"] | Tech conference, not a workshop |
| 11 | Singapore 2027 Venture Capital World Summit | eventbrite | ["workshops"] | ["others"] | VC summit/conference, not a workshop |
| 12 | Singapore Testing Conference | eventbrite | ["workshops"] | ["others"] | Tech conference, not a workshop |
| 13 | The Music of China's Magnificent Mountains: Darrell Ang and  | sistic | ["music","workshops"] | ["music"] | SCO concert, not a workshop |
| 14 | Titan Sculptors 家园·魂塑 | sistic | ["music","workshops"] | ["music"] | SCO concert performance, not a workshop |
| 15 | Young Children's Concert 2026 DiSCOver the Magic of Music wi | sistic | ["music","family","workshops"] | ["music","family"] | This is a music concert, not a workshop |

## Events Missing "arts" Category (11)

| # | Title | Source | Current | Suggested | Reason |
|---|-------|--------|---------|-----------|--------|
| 1 | [Limbang CACC & Fei Yue AAC Limbang] Creative Canvas Pouch A | onepa | ["others"] | ["arts","workshops"] | Arts jamming / creative canvas is arts & workshops, not others |
| 2 | Botero: A Life in Fullness | gbtb | ["others"] | ["arts"] | Botero is an artist; this is an art exhibition |
| 3 | Botero: Garden Grandeur | gbtb | ["others"] | ["arts"] | Botero is an artist; this is an art exhibition |
| 4 | David Hockney: Bigger & Closer (not smaller & further away) | gbtb | ["others"] | ["arts"] | David Hockney is an artist; this is an art exhibition |
| 5 | Esplanade Presents / Tapestry Talk: Introduction to Kurokawa | sistic | ["others"] | ["arts"] | Talk about Kurokawa Noh (traditional performing art) is arts, not others |
| 6 | Esplanade Presents / Tapestry Talk: Masquerade Ceremonies of | sistic | ["music"] | ["arts"] | Talk about masquerade ceremonies is arts/cultural, not music |
| 7 | Myles – Soulmate in a Box | sistic | ["others"] | ["arts"] | performance show should be arts |
| 8 | Odissi Festival 2026 | sistic | ["others"] | ["arts"] | Odissi is a dance festival, should be arts |
| 9 | Stained Glass Soldering | sistic | ["others"] | ["arts","workshops"] | Stained glass soldering is an arts/craft workshop |
| 10 | SWRN PASSIONART 13 JUN 26 | onepa | ["others"] | ["arts"] | PassionArt is an arts event |
| 11 | Toa Payoh East Zone 7 RN Nagomi Arts (For age 50 years old a | onepa | ["others"] | ["arts","workshops"] | Nagomi Arts is an art workshop |

## Events Missing "family" Category (1)

| # | Title | Source | Current | Suggested | Reason |
|---|-------|--------|---------|-----------|--------|
| 1 | K!DZ Pop Con Asia 2026 | sistic | ["others"] | ["others","family"] | K!DZ Pop Con is a kids event, should include family |

## Events Missing "workshops" Category (1)

| # | Title | Source | Current | Suggested | Reason |
|---|-------|--------|---------|-----------|--------|
| 1 | Everyone Can Take Wow Pictures (One Punggol) | sistic | ["others"] | ["workshops"] | Photography class/workshop, not others |

## Other Miscategorizations (15)

| # | Title | Source | Current | Suggested | Reason |
|---|-------|--------|---------|-----------|--------|
| 1 | [Limbang - CSN] North West FitnessX Club - Limbang CSN (APR  | onepa | ["others"] | ["sports"] | Fitness club is sports, not others |
| 2 | 🌏 Multilingual Singles Night @ Harbour Place for our first  | meetup | ["music","free"] | ["others","free"] | Singles night / language exchange, not a music event |
| 3 | 🔥 Fun Run Vibes — Move, Mingle & Make It Count! 🏃‍♀️🏃‍♂️ | meetup | ["arts","sports","free"] | ["sports","free"] | Fun run is sports, not arts |
| 4 | Barista Workshop | meetup | ["arts","workshops","free"] | ["food","workshops","free"] | Barista workshop is food-related, not arts |
| 5 | BGRN - Cardio Dance Health & Fitness 11 April 2026  | onepa | ["arts","sports"] | ["sports"] | Cardio dance fitness is sports, not arts |
| 6 | BGRN - Cardio Dance Health & Fitness 25 April 2026   | onepa | ["arts","sports"] | ["sports"] | Cardio dance fitness is sports, not arts |
| 7 | Cosmopolitan Polo 2026 | sistic | ["others"] | ["sports"] | Polo is a sport |
| 8 | Esplanade Presents / Tapestry Talk: Unveiling Heritage – The | sistic | ["music","arts"] | ["arts"] | Talk about carpet weaving heritage is arts, not music |
| 9 | Founders Running Club :: Singapore | eventbrite | ["others"] | ["sports"] | running club should be sports |
| 10 | Global Wellness Day Sunset Experience | eventbrite | ["arts"] | ["others"] | wellness event is not arts |
| 11 | Grand Prix Season Singapore | visitsg | ["family"] | ["family","sports"] | Grand Prix is a sports event |
| 12 | KFF Singapore Badminton Open 2026 | sportshub | ["music","sports"] | ["sports"] | badminton is sports, not music |
| 13 | Monopoly Board Game @ Just Play! | meetup | ["arts","free"] | ["free","others"] | board game meetup is others, not arts |
| 14 | Professor Brian Cox Emergence World Tour | sistic | ["music","arts"] | ["arts"] | science show is not music |
| 15 | ​​​​​​​德云社三十周年世界巡演 新加坡站 Deyunshe World Tour 2026 Singapore | sistic | ["music","arts"] | ["arts"] | Deyunshe is a comedy/crosstalk troupe, not music |

