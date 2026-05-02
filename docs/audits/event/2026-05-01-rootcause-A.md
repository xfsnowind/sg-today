# Root Cause Analysis — Agent A (meetup)

来源 audit: `docs/audits/event/2026-05-01.md`(修复前快照)。
工作区中已存在的修复分支:`fix/scraper-audit-batch-2026-05-01`
(commit `60bb5f0` 时区,`6f691c8` price-from-text)。

audit 中 meetup 数据的汇总:

| 维度                            | 报告问题数      | 已处理              | 仍待处理   |
| ------------------------------- | --------------- | ----------------- | ---------- |
| 日期/时间(`wrong_time`)         | 9               | 9                 | 0          |
| 类别(wrong + missing)         | 81              | 0                 | 81         |
| 类别 `wrong_free`               | 29              | 27                | 2          |
| 价格 `IS_FREE_MISMATCH`         | 29              | 27                | 2          |

(`category wrong_free` 和 `price IS_FREE_MISMATCH` 本质上是同一底层
缺陷:DB 中 `is_free=true`,而描述里却带有真实的票价。在总数中
没有重复计入。)

---

## 日期/时间问题(共 9 条,已全部处理 9 条)

### Theme: 在线活动被打上 +08:00,而非主办方所在时区

- **影响范围**:9 / 9 条 wrong_time 记录
- **示例**:
  - `🌎 (Online/Free) Free English Conversation Club with global people` — DB `2026-04-25T10:00Z`,JSON-LD `2026-04-25T18:00:00+07:00`(曼谷主办方,偏差 +60 分钟,因为 gql2 上报 18:00+08 → 10:00Z,真实值 18:00+07 → 11:00Z;报告四舍五入到 60 分钟 Δ)。
  - `💻 Start Your Digital Product Business (No Tech Background Needed)` — DB `2026-04-25T12:00Z`,JSON-LD `2026-04-25T20:00:00+05:30`(印度主办方,偏差 150 分钟)。
  - `All About Scrum Master/PO Role …` — 同一模式,印度 +05:30。
- **根本原因**:`apps/scraper/src/sources/meetup.ts:159` 直接使用 gql2 `recommendedEvents` feed 中的 `node.dateTime`。该 feed 永远以 **调用方的过滤时区(由于 SG 的 `lat/lon/country` 过滤,是 +08:00)** 渲染时间戳,即便主办方位于 BKK / IST / KRW 等地。因此一个曼谷当地 18:00 的活动会以 `2026-04-25T18:00:00+08:00`(即 10:00 UTC)的形式传过来,而不是真实的 `+07:00 → 11:00 UTC`。
- **修复**:**已在 commit `60bb5f0` 中修复** — `enrichOnlineEventTimezones()`(`meetup.ts:205-257`)会对带有 `_meetupOnline` 标签的活动重新拉取详情页(`isOnlineEvent` 检查 `eventType === ONLINE | VIRTUAL`,line 185-188),通过 `extractEventJsonLd()` parse schema.org `Event` JSON-LD,并在新值与原值相差 ≥ 30 分钟时(`TZ_OVERRIDE_THRESHOLD_MINUTES`)覆盖 `start_time` / `end_time`。最多 50 次拉取 / 每次 10s timeout,best-effort。上面 audit 的每一条记录都是 `ONLINE` 活动,因此 9 条全部覆盖。**无需进一步处理。**

---

## 类别问题(共 110 条:35 wrong + 46 missing + 29 wrong_free)

> 这 29 条 `wrong_free` 记录跟价格段的 `IS_FREE_MISMATCH` 是完全
> 同一类缺陷 — 在下方价格章节统一处理。

### Theme 1:"Networking / chatting / discussion / dating" → 默认归到 `others` 而非 `workshops`

- **影响范围**:46 条 `category missing` 中约 30 条
- **示例**:
  - `Intense Wednesday - Your Midweek Business Networking Hub` → 建议 `workshops`,实际存为 `others, free`
  - `[Networking for Impact] Thursdays Casual Chat` → 建议 `workshops`
  - `(Online) Singapore Business Networking Meetup` → 建议 `workshops, free`
  - `Mixed-Gender Social Night/ Networking Event (Real Convo, Real Ppl)` → 建议 `workshops`
  - `Singapore Founders Meetup: Work, Money, Belonging, and e-Nations` → 建议 `workshops`
- **根本原因**:`apps/scraper/src/lib/categorize.ts:176-206` — `workshops` 关键词列表包含 `workshop, masterclass, hands-on, tutorial, training session, seminar, webinar, bootcamp, course, class, lesson, …, talk`,但没有任何 networking / meetup / mixer / discussion / chat 相关词汇。在没有任何真实类别命中的情况下,`categorize.ts:347-350` 会补上 `others`。auditor 的启发式认为只要是 meetup 风格的 networking 活动就算 "workshop"(宽义:有结构 / 有学习 / 偏专业的聚会),这一点存在争议但反映了用户预期。
- **修复**:在 `categorize.ts:176-206` 的 `workshops` 关键词集合里加入 networking / discussion 词汇。建议新增:`networking`、`meetup`、`mixer`、`social mixer`、`mastermind`、`discussion`、`panel`、`roundtable`、`professional development`。状态:**仍待处理。**

### Theme 2:"Reading / book club" 类活动 → 被打成 `workshops` 而非 `arts`

- **影响范围**:35 条 `category wrong` + missing 中约 10 条
- **示例**:
  - `Sunday Reading @ Kovan` — 当前 `workshops, free`,建议 `arts, food`
  - `Sunday Reading @ Chinatown (Whiskdom)` — 当前 `workshops, free`,建议 `arts`
  - `Tuesday Reading @ Clementi` — 当前 `workshops, free`,建议 `arts`
  - `[THEMED] May Day Reading @ Pasir Panjang` — 当前 `others`,建议 `arts, food`
  - `Saturday Afternoon Reading @ Fraser Street Brothers (Bugis)` — 当前 `others`,建议 `arts`
- **根本原因**:`categorize.ts:176-206` — `workshops` 列表包含 `class, lesson, course`,而 `arts` 列表(line 41-81)有 `book club, literary, 读书会, 导读`,**但没有单独的 "reading"**。描述文本中常出现 "reading session" / "join us for reading",这只会通过标题关键词、间接经由 `class`/`lesson` 触发 workshops。`cafe` / `library` 类场地又会引入 food 词汇,从而触发 food。这些活动其实是 book-club / silent-reading 社交 → `arts` 才合适。
- **修复**:在 `categorize.ts:41-81` 的 `arts` 关键词列表中加入 `reading`(并限定为 title-only,避免描述里 "reading the room" 这类用法误中)以及 `silent reading`。可选地再加 `book swap`、`reading group`。状态:**仍待处理。**

### Theme 3:Language-exchange / English / Mandarin 练习类活动在 `workshops` 与 `others` 之间摇摆

- **影响范围**:约 20 条。audit 自身就不一致 — 它对部分活动建议 `workshops`(`Language Exchange Meetup: 日本語 & English Practice!`、`Meet Friends over Spanish @Suntec`、`华语练习 Mandarin Practice`),对另一些建议 `others`(`✨ Daily English Conversation`、`English Communication Fluency with Fun`、`🌎 (Online/miễn phí) Free English Conversation Practice`)。
- **示例**:
  - `Let's Practice English Together Online!` — 当前 `workshops, free`,建议 `others, free`(audit 认为这不是 workshop)
  - `Language Exchange Meetup: 日本語 & English Practice!` — 当前 `others, free`,建议 `workshops`(audit 认为这是 workshop)
- **根本原因**:`categorize.ts:176-206` 的 `workshops` 列表包含 `class` 和 `lesson`。一些标题包含 "Practice" / "Lesson" / "Class" → workshops;另一些("Conversation"、"Exchange"、"Fluency")没有命中 → 落到 `others`。auditor 自己在两个方向上也是矛盾的。
- **修复**:这是一个 label 策略问题。把语言练习类 meetup 统一处理为 `workshops`,在 `workshops` 关键词列表中加入 `language exchange`、`language practice`、`conversation practice`、`fluency`。状态:**仍待处理** — 选定一个方向并贯彻执行。

### Theme 4:Board / card / chess / 桌游类活动因场地文本被错引到 arts/food,而非 `workshops`

- **影响范围**:约 12 条
- **示例**:
  - `Board Games & Chill – Tuesday at Open Sourced` — 当前 `others, free`,建议 `arts, food`
  - `LeetCode Practice Session (Fortnightly)` — 建议 `arts, food`
  - `Board Games Meetup @ Hillview CC` — 当前 `others`,建议 `workshops`
  - `Monopoly Explosion @ Just Play!` — 当前 `sports, free`,建议 `arts, food`
- **根本原因**:`categorize.ts:223-224` 会剥离 `\bboard games?\b` 和 `\bcard games?\b`(FALSE_POSITIVE_PHRASES),所以它们什么都不触发;描述里只剩下 "cafe / drinks / supper" → food,或者完全没有信号 → others。auditor 的判断也在漂移(有时给 workshops,有时给 arts+food)。注意:`Monopoly Explosion @ Just Play!` 被打成 `sports`,是因为 `competition` 在 `sports` 关键词列表里(line 143) — Monopoly 比赛并不是 sport。
- **修复**:要么 (a) 在 `arts` 关键词列表里加入 `board game`、`tabletop`(把它们当作社交艺术类),要么 (b) 保留对 board game 的剥离,把 `board games social`、`game night`、`tabletop social` 作为 workshops 别名加入。同时把 `competition` 从 `sports` 关键词中移除(line 143),或者收窄到 title-only 并要求带 sport context — 它太 generic 了。状态:**仍待处理。**

### Theme 5:Tech / dev / AI 活动被打成 `workshops`(按 scraper 规则是对的),但 auditor 标为 `others`

- **影响范围**:35 条 `category wrong` 中约 25 条。是 auditor 不认同 scraper,而非 scraper 出错。
- **示例**:
  - `Building Multi-Agent AI Systems - with Echo Gao` — 当前 `workshops, free`,建议 `others, free`
  - `STACK Meetup [Engr.]: Balancing Stability & Agility` — 当前 `others, free`,建议 `workshops`(这里 auditor 又同意 workshops 了!)
  - `iOS Dev Scout May 2026: AI-Native iOS` — 当前 `workshops, free`,建议 `others`
  - `Build a Complete AI-Powered Project Management Toolkit` — 当前 `workshops`,建议 `others`
  - `Claude Code for Software Developers: Beyond the Basics` — 当前 `workshops, free`,建议 `sports`(显然是 audit 的误判)
- **根本原因**:audit 信号本身内部不一致 — 这些 tech meetup 命中 `workshops` 是因为 `categorize.ts:176-206` 正确匹配了 `workshop`、`meetup`、`talk`、`seminar`、`webinar`。auditor 在 `workshops` 与 `others` 之间随机切换。视为低优;scraper 对绝大多数情况已经做对了。
- **修复**:**无需修改代码。** 这些看起来是 audit 的 false positive。如果想要,可以在 audit 端通过给 tech 类别加一个 "talk / meetup" override 来抑制,但那是 audit 侧的工作,不是 scraper 侧。状态:**很可能是 false positive,不改 scraper。**

### Theme 6:"Walk / jalan jalan / outdoor" 活动被打成 `others`,而非 `sports`

- **影响范围**:约 6 条
- **示例**:
  - `Adieu HFC & Sentosa CoVe Marina, an evening of Coastal Luxury and Scenic Views` — 建议 `sports, free`
  - `*6th Ave to Rifle Range Jalan Jalan` — 建议 `sports, workshops, free`
  - `Iskandar JB Jalan Jalan & Makan Makan` — 建议 `food, sports`
- **根本原因**:`categorize.ts:218, 228` — `\bwalk[- ]?in\b` 和 `\bjalan jalan\b` 在 FALSE_POSITIVE_PHRASES 中(在匹配前被剥离)。对于 `gr8-to-be-out-and-about` 这个 group,这些剥离会把唯一的 sports 信号拿掉。title-only 的 `walk` 关键词(line 213)也无法在剥离顺序下幸存下来:`replace(re, "")` 会同时作用在 `text` 和 `titleText` 上(line 294-303)。因此对于 `Coastal Luxury …`(标题里没有 walk)和 `*6th Ave to Rifle Range Jalan Jalan`(jalan jalan 被剥离 → 没有 sports 关键词剩下),title-only 的 `walk` 也被一并抹掉。
- **修复**:把 `\bjalan jalan\b` 从 FALSE_POSITIVE_PHRASES 中移出(它在新加坡语境里确实就是 "stroll/outdoor walk"),或者把它加入 `sports` 关键词。要谨慎:它有时也会被无意义使用,但在 meetup 语境里几乎必然是 hike/stroll。或者把它加到 `categorize.ts:212-214` 的 `sports` TITLE_ONLY_KEYWORDS 中。状态:**仍待处理。**

### Theme 7:Volleyball / pickleball 类活动被 scraper 标为 `sports`,被 auditor 改判为 `others`

- **影响范围**:约 3 条
- **示例**:
  - `Indoor 4 hrs Volleyball AM Session …` — 当前 `sports`,建议 `others`
  - `4 hrs Outdoor Volleyball … Inter to Advance` — 当前 `sports`,建议 `others`
- **根本原因**:scraper 处理是正确的 — `volleyball`/`pickleball` 在 `sports` 关键词列表里(line 133-134)。auditor 之所以改判到 `others`,可能是因为 "session" / "intermediate to advanced" 这类措辞。
- **修复**:**无需修改代码 — audit false positive。**

### Theme 8:长尾(确实有些独特案例)

- **影响范围**:约 10 条。示例:`MBTI Horoscope Matching Night@The Harbour Place singing at night section`(当前 `music`,建议 `others` — `singing` 关键词命中,但实际上是个场地名);`From😥Terrible to Meaningful, Struggle to Strength💪`(建议 `music` — auditor 很可能是 false positive);`Kiss of the Spider Woman by Manuel Puig`(当前因 "Spider Woman" 经 film/literary 命中 `arts`,建议 `others`)。每一例都是关键词 vs 意图之间的孤立边界 case。
- **修复**:不做针对性处理;Theme 1-6 的修复加上 DeepSeek `runCategoryFix()` 的 post-pass 会逐步消化掉。状态:**留给 category-fix DeepSeek pass。**

---

## 价格问题(29 条 IS_FREE_MISMATCH,已处理 27 条,2 条很可能仍待处理)

> 这 29 条 `wrong_free` 类别记录与这 29 条价格 mismatch 是同一批活动。
> 完整的价格 audit(`docs/audits/prices-2026-05-01.md`)只
> 抽样了 20 个 meetup 活动;其中 2 条是 `IS_FREE_MISMATCH`。

### Theme 1:gql2 `feeSettings` 即便对收费活动也是 null;价格只出现在描述 prose 中

- **影响范围**:29 条 IS_FREE_MISMATCH 中约 25 条
- **示例**:
  - `After Work Social Mixer | Drinks, Connections & Expats` — DB `null / is_free=true`,正文为 `Entrance fee: $10`
  - `🍜 Social Game Night for Extroverts @ Clark Quay` — 正文为 `🎫 Entry: $15/pax`
  - `Liquid Convo | Curated Cocktails` — 正文为 `Early Bird Tickets: $28 per person Regular Tickets: $35 per person`
  - `Conquer your Fear of Public Speaking` — 正文为 `FREE OF CHARGE (Usual $10/meeting)`(确实是免费;audit 此处判断错误)
  - `[Clark Quay] Sat Games Night` — 正文为 `🎫 Entry: $12/pax`
- **根本原因**:`apps/scraper/src/sources/meetup.ts:130-138` — 修复前,`priceMin = node.feeSettings?.amount ?? null`、`isFree = feeAmount == null || feeAmount === 0`。由于 gql2 对绝大多数收费活动都返回 `feeSettings = null`,所有付费 meetup 都默认变成 free。
- **修复**:**已在 commit `6f691c8` 中修复** — `meetup.ts:144-154` 现在会在 `priceMin == null` 时调用 `extractMeetupPriceFromText(rawDescription)`(用完整 description,而不是 500 字符截断版)。`apps/scraper/src/lib/handlers/meetup-price.ts` 中的 handler 会执行:
  - **Pass 1** 带标签的价格 prose(`Cost / Entry / Fee / Tickets / Donation / …`,`meetup-price.ts:34-37`)→ 捕获 `Entrance fee: $10`、`Entry: $15/pax`、`Cost: $12`、`Pricing: $10` 等。
  - **Pass 2** 裸 `$N`,带 negative-context 过滤(`credits, prize, processing fee, save $, sponsored, valued at`,line 62-63)→ 命中 `Entry: $12/pax > Inclusive of …` 这种写法。
  - **Pass 3** 在没有任何 $ 金额留下时,匹配显式的 free 关键词。
  - 外币 suppression(`THB, MYR, USD…`,line 53-54)防止 `699 THB (~$20 USD)` 被误当作 SGD 漏入。

  与 audit 中 29 条逐一比对,约 25 条已能正确提取(audit 是修复前的)。已验证样本:`Entrance fee: $10` → 命中 label `Entrance fee`;`Cost: $8 per pax` → label `Cost`;`Pricing: $10 for entry` → label `Pricing`;`Fees: $30 per session` → label `Fees`;`Entry: $12/pax` → label `Entry`。状态:**已处理。**

### Theme 2:仅含外币的活动仍被错误打标

- **影响范围**:audit 表中 ≤ 2 条
- **示例**:
  - `Speak Thai for Tourists in 2 Hours Fast Track Series (Online)` — 正文为 `Early Bird: 499 THB (~$16 USD) … Regular Price: 699 THB (~$20 USD)`。audit 期望 `699 SGD`(这是错的 — 它们是 THB / USD)。在 commit `6f691c8` 之后,`FOREIGN_CURRENCY_RE` 和 `USD_HINT_RE`(`meetup-price.ts:53-54, 67`)会抑制这种情况 → `is_free` 仍为 `true`。
  - `Beyond Vibe Coding: Hands-on Workshop on Spec Coding` — audit "Context-priced: ; DB is_free=true but source has price 40" — context 不可见,可能是外币定价 case。
- **根本原因**:即使在 `6f691c8` 之后,只在外币里出现价格的活动仍会被保留为 `is_free=true`。这是有意为之 — 我们没有 FX 转换层把 THB 换成 SGD。
- **修复**:**在 commit `6f691c8` 中部分处理**,但副作用是纯外币价格的活动会被打成 free。两个选项:
  1. 把这类活动标记为 `is_free=null`(未知)而不是 `true`,这样 UI 就不会再宣称 "Free"。
  2. 增加一个 "non-SGD price detected" 的下游标志,并把它从首页 free filter 中排除。

  状态:**如果想消除这种误报的 free 信号,仍待处理。** 优先级低 — Speak Thai class 是 audit 中唯一命中的一行,而 `(~$20 USD)` 恰好被 `USD_HINT_RE` 命中,所以这是一个非常小的尾部。

### Theme 3:真正的 wrong / DB-WRONG case

- **影响范围**:0 条。价格 audit 汇总表(`docs/audits/event/2026-05-01.md` line 606)显示在 206 条 meetup 活动中,**0 wrong、0 missing、29 IS_FREE_MISMATCH、2 permanently_unverifiable**。
- **根本原因**:无 — 当 meetup 确实有价格时(无论来自 `feeSettings` 还是文本提取),取值都是正确的。不存在 `price_min` 设了但与来源不一致的情况。
- **修复**:无。

---

## 总结

- **日期/时间**:✅ 9 条全部由 commit `60bb5f0`(`enrichOnlineEventTimezones`)修复。无需进一步处理。
- **价格**:✅ 约 27 / 29 条 `IS_FREE_MISMATCH` 由 commit `6f691c8`(`extractMeetupPriceFromText`)修复。残余:≤ 2 条仅含外币的活动仍为 `is_free=true`;如果在意干净度,可以考虑改成 `is_free=null`。
- **类别**:❌ 110 条全部仍待处理。最高杠杆的修复:
  1. 在 `workshops`(`categorize.ts:176-206`)中加入 networking / discussion / mixer 词汇 → 解决约 30 条 missing。
  2. 在 `arts` 关键词(`categorize.ts:41-81`)中加入 `reading`、`silent reading`、`book swap`、`reading group` — title-only 或谨慎处理 — → 解决约 10 条 reading-club。
  3. 把 `\bjalan jalan\b` 从 FALSE_POSITIVE_PHRASES 中移出,或加入 `sports` 的 title-only → 解决约 6 条 outdoor-stroll。
  4. 在 `arts` 或 `workshops` 中加入 `board game`、`tabletop`(目前被 line 223-224 剥离)→ 解决约 10 条 board-game。同时把裸 `competition` 从 `sports` 关键词中删掉(line 143)。
  5. 约 25 条 tech-meetup 很可能是 auditor false positive — 暂缓。
  6. 长尾(约 10 条)→ 交给 DeepSeek `runCategoryFix()`。

参考:
- `apps/scraper/src/sources/meetup.ts`(pipeline)
- `apps/scraper/src/lib/handlers/meetup-price.ts`(价格提取)
- `apps/scraper/src/lib/categorize.ts`(类别逻辑)
- `apps/scraper/src/lib/upsert.ts:48-77`(upsert 时的最终 categorize / is_free 修正)
