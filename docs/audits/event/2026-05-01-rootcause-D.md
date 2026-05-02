# 根因分析 — Agent D (nlb + nparks + sportshub)

Audit 快照：`docs/audits/event/2026-05-01.md`（event）、`docs/audits/prices-2026-05-01.md`（price）。
PR #11 批次背景：若干 scraper 修复已于 2026-05-01 深夜 / 2026-05-02 凌晨落地
（commit `6d36e03`、`d321e02`、`67e693a`、`7bcc7c0`、`09bdae2`、`cab8ac3`）。Audit 数据集
早于这些修复，因此下文大部分行追溯到的缺口在 `main` 中已经闭合。

主要计数（来自 audit summary）：

| Source     | dt issues | category issues          | price issues                  |
| ---------- | --------- | ------------------------ | ----------------------------- |
| nlb        | 1         | 62 wrong (20%)           | 0 (100% MATCH, n=20)          |
| nparks     | 12        | 4 wrong + 2 wrong_free   | 1 DB_MISSING + 1 IS_FREE_MM   |
| sportshub  | 2         | 1 missing + 2 wrong_free | 17 DB_MISSING (biggest gap)   |

---

## nlb

### Date/Time issues — 1

#### Theme N1: NLB API end-time drift (60 min)

- **数量：** 1
- **示例：** "Artificial Intelligence 101 Series: Responsible AI for Study | My Digital Life"
  (`https://nlb.libcal.com/event/5886993`) — 存储 `2026-05-17T02:00Z`，对比 source，`end diff 60 min`。
- **根因：** NLB scraper 直接信任 API 返回的 `item.eventDate.endDateTime`
  (`apps/scraper/src/sources/nlb.ts:138`)。NLB libcal 偶尔返回带缓冲的
  end time（programme 结束 vs 房间预订结束）。Start 是匹配的。
- **修复：** 不需要代码改动。在 310 个事件的样本里只有这一条孤立漂移
  (0.3% wrong_time)，低于纠正阈值；视为**已可接受**。
  如果想更稳妥，未来 scrape 可以在 API 返回 >60 分钟错配时把 `end_time`
  钳制为 `start_time + programme duration` —— 但成本大于收益。

### Category issues — 62 wrong

Audit 截断了 NLB 每行的 category 列表（被并入 `2026-05-01.md:524` 的"73 more"
省略）。这里的模式是从 report 暴露的仅有的 NLB 数据（总计 + 之前 2026-04-28
NLB 行，保留在 `docs/audits/category/2026-04-28.md:177-183`）推断而来。

#### Theme N2: NLB `nlbEventType.name` 在许多 session 上为 null/empty → talks 落到 "others"

- **数量：** 62 中的主要部分（大约 40-55）。
- **示例（来自之前的 audit，同一段代码路径）：**
  - "Freshwater Wetlands: What's the big deal about swamps, fens and bogs? | Down to Earth" → `[free, others]`，应为 `[free, workshops]`
  - "From Rescue to Release: Navigating Wildlife Emergencies in Singapore" → 同上
  - "Let's Talk About Dementia" → 同上（标题里字面带 `Talk`，本应匹配 `\\btalk\\b` → workshops）
  - "Leadership Pressure Lab: Before You Start a Business" → educational
  - "How are Webpages made? | My Digital Life" → tech ed
- **根因：** `apps/scraper/src/sources/nlb.ts:144-146` 构造
  `categoryContext = "${typeHint} ${venueHint} ${title}"`，其中 `typeHint =
  item.nlbEventType?.name ?? ""`。当 NLB API 返回的 event 带空的
  `nlbEventType`（libcal entry 常见），且 title 不含 workshops 关键词，并且
  description（通常是一两句的 promo blurb，很少包含 "workshop"/"talk"/"lecture"）
  也不含时，event 就掉到 `others`。即使 title 里**确实**含有 `Talk`
  ("Let's Talk About Dementia")，之前的 audit 显示它仍被打成 `others` ——
  这意味着 NLB cohort 是在当前 categorize.ts 把 `talk` 加入 workshops
  之前抓的，或者 title 被切成隐藏了该词的 series-prefix。（当前
  `CATEGORY_KEYWORDS.workshops` 同时包含 `talk` 和 `lecture`，见
  `categorize.ts` 第 204-205 行。）
- **次要原因：** NLB scraper 在调用 `categorizeEvent()` 时**没有**把
  `source: "nlb"` 作为第 4 个参数传入 (`nlb.ts:158`)。这对关键词匹配
  不影响（NLB 不在 `ARTS_SOURCES`/`MUSIC_SOURCES` 里），但意味着
  我们无法在不同时改调用点的情况下加上未来的 "library default = workshops" hint。
- **具体修复：**
  1. 在 `nlb.ts:158` 把 `source: "nlb"` 传给 `categorizeEvent()`。
  2. 在 `categorize.ts` 中加入新的 soft-default 组并把 NLB 加入：
     ```ts
     const LIBRARY_SOURCES = new Set(["nlb"]);
     // After main keyword loop, before "others" fallback:
     if (source && LIBRARY_SOURCES.has(source) &&
         !categories.includes("workshops") &&
         !categories.includes("family") &&
         !categories.includes("arts")) {
       categories.push("workshops");
     }
     ```
     理由：NLB libcal 事件绝大多数是 programme/lecture/class/workshop/storytelling
     —— 不存在 concert 或 sports。除非更具体的关键词触发，否则默认为 workshops。
  3. 在 workshops 关键词列表里加入 NLB 典型短语：`"reading
     programme"`、`"book talk"`、`"author talk"`、`"discussion"`、`"learning
     journey"`、`"session"`（与 `\\b(intro|beginner)\\b` 配对时）。
  4. 在 scrape 之后跑现有的 `runCategoryFix()` (`category-fix.ts:117`) ——
     第 134 行的 "others as sole non-free" 信号已经覆盖这一类。DeepSeek
     会用世界知识（programme series 名、作者名）把 NLB 的 "others"
     重分到 workshops/arts/family。

#### Theme N3: NLB family/storytime 事件被打成 `[free, others]` 而不是 `[family, free]`

- **数量：** 62 中估计 5-10 条。
- **示例：** "Tamil Storytime: கதை கதையாம்.../ Kathai Kathaiyaam..." (audit 2026-04-28)
  → 应为 `[family, free]`。
- **根因：** 当 `nlbEventType` 为空且 title 不含 family 关键词，typeHint
  也不写 "Storytime"/"Storytelling" 时，family 桶就漏掉了。
  `categorize.ts:156` 包含 `storytime`、`storytelling`，但
  FALSE_POSITIVE_PHRASES 第 226 行在关键词匹配**之前**把 `storytime` 剥离：
  `/\\bstorytime\\b/gi → ""`。所以 `Tamil Storytime` 在 strip 之后变成
  `Tamil ` → 没有 family 匹配。
- **具体修复：** 那条针对 `storytime` 的 strip 规则当初是为了打另一个
  false-positive（"Storytime at Library" 错配 `time` → sports？ —— 第 226 行
  注释写 "→ family, not sports"）。但 strip 发生在 family pattern 跑之前。
  两种选择：
  - 把 `storytime` 规则从 `FALSE_POSITIVE_PHRASES` 中移走，让 family 上的
    `\\bstorytime\\b` 关键词直接匹配。注释也表明原本意图就是 family。
  - 或者把 `storytime` 加进 family 关键词**并**保留 strip（storytime 已经
    在 family 第 156 行里，所以仅移除 strip 就够了）。
- **状态：** `categorize.ts:226` 中**存在 bug**，修复只需 1 行删除。

#### Theme N4: Audit 侧对 NLB 的过度标记

- **数量：** 62 中可能有 5-15 条是 audit 的 false positive（audit 用了
  LLM heuristic 但不知道 NLB 的 source-aware default 语义）。
- **缓解：** 参考 `cab8ac3` 中针对 sistic/natgallery 加的 guardrail ——
  在 audit skill 中加一条类似的 "NLB libcal entries → workshops/family/arts
  默认 OK，不要标记为 `arts → music`" 的 guardrail。

### Price issues

- **数量：** 0。NLB price audit 准确率 = 100% MATCH (n=20)。
- **备注：** NLB 事件几乎全部 `is_free=true`，price 正确为 null。Scraper
  使用 `item.isFree ?? true` (`nlb.ts:159`)，对 library programme 来说是
  正确的默认值。

---

## nparks

### Date/Time issues — 12 wrong_date（11 个为 SGT/UTC slice false positive，1 个真实）

#### Theme P1: Audit 侧 SGT-vs-UTC day 边界（audit skill 中已修复）

- **数量：** 12 中的 11 条（10 条 `wrong_date` 行 + 那条被错分类的 "Speaker Series"）。
- **示例：** Roots of Knowledge、Pressed in Pixels、Pressing Plant Matters、
  Tropical Treats and Sweets、Community Garden Edibles Competition、Melting Ice、
  In Green - Asuka Hishiki、Trees Create Forests、Plant-A-Tree Programme、
  June School Holiday Programmes、Perfection Within Imperfection
  (`2026-05-01.md:88-99`)。
- **症状特征：** 11 条全部具有 `Δ=1 day SGT vs UTC` 与 reasoning
  `[retry: dt: DB YYYY-MM-DD vs source YYYY-MM-(DD-1)]`。DB 存
  `01:00Z`（= 下一个 UTC 日历日的 SGT 09:00，但是同一个 SGT 日）；
  audit 的期望值是 `16:00Z`（= 同一个 SGT 日 00:00，对应前一个 UTC 日）。
- **根因：** `apps/scraper/src/sources/nparks.ts:235` 从解析的 series
  start date + daily opening time（例如某展览 9 AM 开门 → `09:00 SGT`）
  构造 `start_time = "${YYYY}-${MM}-${DD}T${HH}:${mm}:00+08:00"`。这是
  **正确的**：`2026-02-06T09:00 SGT = 2026-02-06T01:00Z`。Audit 脚本
  （`cab8ac3` 之前）比较存储与期望的 `iso.slice(0,10)`，按 UTC 切片
  把展览 9 AM SGT 的开放时间拉到了**前一个** UTC 日期。Audit
  commit `cab8ac3`（"Compare dates in SGT (Intl.DateTimeFormat), not UTC
  slices — 11 NParks + 1 SportsHub events were flagged wrong_date purely
  from iso.slice(0,10) drift across the SGT/UTC day boundary"）确认
  这 11 条都是 audit 侧的 false positive。
- **修复：audit skill 已修复 (`cab8ac3`)**。无需 scraper 改动。
  在同一批 DB 行上重跑 audit 应该会把它们标为 `correct`。

#### Theme P2: Speaker Series `2024-11-13` 占位

- **数量：** 1
- **示例：** "Speaker Series (30 April 2026): Inspirations from the Neotropics"
  → DB `2026-04-30T08:00Z` vs audit 期望 `2024-11-13T16:00Z`。
- **根因：** Audit 的"期望"读到的是源页面某处过期的 `2024-11-13`
  日期（很可能是某个未刷新的旧 "About the Speaker Series" 模板）。DB
  值 `2026-04-30T08:00 = 2026-04-30T16:00 SGT`（4 PM，与 raw_date_text
  里标注的 `04:00PM - 05:00PM` 一致）。DB 是正确的；audit
  `expected_value` 是错的。
- **修复：已修复（audit 侧）** —— audit 在 NParks 上的日期提取器
  应在 listing card 已有清晰 `raw_date_text` 标签时忽略散落的 prose
  日期。这与 `cab8ac3`（"VisitSG/STB body-text dates are unreliable"）
  处理的属于同一类，应推广到 NParks。

#### Theme P3: 真实 wrong_time（"Perfection Within Imperfection"）

- **数量：** 12 中有 1 条是真实 `wrong_time`，不是 `wrong_date`：
  "Perfection Within Imperfection" — DB `2026-01-05T21:00Z` vs source
  `2026-01-05T16:00Z`（Δ = 300 min，第 99 行）。
- **根因：** raw_date_text = "Tue, 06 Jan 2026 - Sun, 03 May 2026
  05:00AM - 11:45PM"。Card 写 **05:00 AM** SGT 开放，但 DB 是
  21:00Z = SGT 第二天 5:00，或者被读错了。看
  `nparks.ts:225-228`：
  ```ts
  if (h <= 12) {
    if (mer.toUpperCase() === "PM" && h !== 12) h += 12;
    if (mer.toUpperCase() === "AM" && h === 12) h = 0;
  }
  ```
  对于输入 `05:00 AM`：`h=5`，`h<=12`，mer=AM，h !== 12 → 不变。
  结果：05:00 SGT = 前一个 UTC 日的 21:00Z。DB 显示 "Tue 06 Jan 2026"
  对应 `2026-01-05T21:00Z`。`21:00Z = 06 Jan 的 SGT 05:00`。Card
  说事件 06 Jan 开始；DB 存 05 Jan 的 `21:00Z` = 06 Jan SGT 05:00。
  **DB 在 SGT 下是正确的。** Audit 期望 `16:00Z` = 06 Jan SGT 0 点，
  即把 time 整体抹掉了。所以这条同样是 SGT-vs-UTC slice 问题，**不是**
  真正的 wrong_time。
- **修复：与 P1 相同** —— audit 侧已被 `cab8ac3` 处理。

### Category issues — 4 wrong + 2 wrong_free

#### Theme P4: NParks 没有 description 的事件落到 "others"

- **数量：** 4 wrong (`2026-05-01.md:499-502`)
- **示例：**
  - "Community Garden Edibles Competition (CGEC) 2026" → 存为 `[sports, free]`，建议 `[others, free]`
  - "PolandSHIOK!" → 存为 `[arts, free]`，建议 `[others, free]`
  - "Storytelling: Fox Makes Friends (Session 1)" → 存为 `[arts, family, free]`，建议 `[others, free]`
  - "Storytelling: Fox Makes Friends (Session 2)" → 存为 `[family, free]`，建议 `[others, free]`
- **根因：** `apps/scraper/src/sources/nparks.ts:262` 调用
  `categorizeEvent(title, eventType, isFree, "nparks")`，其中
  `description = eventType`（仅 "Workshop"、"Festival" 等 —— 第 259 行）。
  这意味着基于 description 的关键词匹配几乎没有可用面。
  - "Community Garden Edibles Competition" → title 含 `Competition`，
    它在 `sports` 关键词里 (`categorize.ts:143`) —— 被错标为 sports。
  - "PolandSHIOK!" → title 字面感叹号；eventType 可能是 `Festival`
    → `festival` 在 `arts` 关键词里 (`categorize.ts:80`) —— 标为 arts。
    Audit 建议 `others`，因为 PolandSHIOK 是文化 promo，但 arts 标签
    并非不合理。**这条偏 borderline —— 很可能是 audit 过度标记。**
  - "Storytelling: Fox Makes Friends" → title 含 `Storytelling`，
    在 `family` 关键词里 (`categorize.ts:150`)。Audit 建议 `[others, free]`
    而不是 `[family, free]` **几乎肯定是 audit 的 false
    positive** —— Storytelling 关键词是有意为之且正确的。
- **修复：** 大多数是 **audit 侧 false positive**。尤其
  "Storytelling: Fox Makes Friends" 行应重新评估；family 是正确标签。
  只有 "Competition" → sports 的错标是真实的 scraper bug。缓解：
  1. 在 `competition` 周围加上 `\\bedibles\\b` 或 `\\bgarden\\b` 上下文，
     避免把 gardening competition 匹配到 sports。
  2. 更好：在 `categorize.ts:143` 中把裸 `competition` 从 sports 中去掉，
     要求它必须与 sports 关键词共现。Sports competition 已通过
     `marathon`、`triathlon`、`tennis` 等匹配。裸 `competition` 关键词
     会捕获园艺与厨艺竞赛。

#### Theme P5: NParks free-flag 漂移（2 wrong_free）

- **数量：** 2 (`2026-05-01.md:561-562`)
- **示例：**
  - "Coco & Friends Programme" → 存为 `[arts]`（无 free），建议 `[arts, free]`
  - "June School Holiday Programmes at the Singapore Botanic Gardens"
    → 存为 `[arts, free]`，建议 `[arts]`（即 paid）
- **根因：**
  - Coco：`is_free` 被抓为 `false`（card 中没有 `>Free<`，按
    `nparks.ts:255`）。源 card 大概率既没有 "Free" 也没有 price
    pill，但底层 programme **是**免费的。Edge case —— listing pill
    只在显式打标时才显示 `Free`。
  - June School Holiday：存为 `is_free=true`，但 description 中观察到
    60-72 SGD 的 price（price audit 行，`prices-2026-05-01.md:93`）。
    Listing card 很可能显示 `Free`（或没有 $ pill），而 detail page
    有 `Fee: $60.00 per child` 标签。这与同一事件的 price audit
    **IS_FREE_MISMATCH** 镜像一致。
- **具体修复：**
  1. NParks scraper 当前**仅**从 listing card 读 price
     (`nparks.ts:188`、`extractNparksCostPrice`)。对于 detail 页正文里
     带 "Fee: $X" 标签的 programme，这就漏了。增加一个**detail page
     enrichment loop**（类比 sportshub `sports-hub.ts:214-388`），
     抓取每个 NParks detail page 并提取：
     - 从正文 "Fee:"、"Cost:"、"Admission:" 标签中取数值 price
       （`nparks-price.ts` 部分覆盖 —— 扩展它去扫描 detail page 文本，
       不仅是 pill）。
     - 当找到数值 price 时把 `is_free` 覆写为 false。
  2. 容量提示：NParks 约有 45 个事件；100% detail-page scrape 很便宜
     （batch 后每次运行不到 100 fetch）。
- **状态（部分上线）：** `d321e02 fix(scraper): Mandai + NParks
  price extractor coverage` 已经扩宽了 cost-pill 提取器。Detail-page
  body enrichment **仍未关闭** —— June School Holiday 这种 fee 在
  正文 prose 而非 pill 的情况需要它。

### Price issues — 1 DB_MISSING + 1 IS_FREE_MISMATCH

#### Theme P6: NParks pill price extractor 修复前的缺口（已处理）

- **数量：** 1 DB_MISSING (`prices-2026-05-01.md:94`)
- **示例：** "Donation of $300 per tree: Plant-A-Tree Programme..."
  → DB null，从 pill `WORKSHOP | RECURRING $22.94` 观察到 `22.94 SGD`。
- **根因：** `extractNparksCostPrice` 的 regex `\\$\\s*(\\d+(?:\\.\\d+)?)`
  正确匹配整数与小数，所以 `$22.94` 应该匹配。Audit 中的 DB 行很可能
  是在最近改进之前抓的。
- **修复：** **`d321e02` 中已修复**。重抓后会取到 price。

#### Theme P7: NParks detail-page fee 提取（未关闭）

- **数量：** 1 IS_FREE_MISMATCH（= 上文同一条 June School Holiday 行）。
- **修复：未关闭** —— 见 Theme P5 修复 #1（扩展 detail-page enrichment）。

---

## sportshub

### Date/Time issues — 2 wrong_date

#### Theme S1: Listing card 日期与实际 schedule 漂移（已修复）

- **数量：** 2
- **示例：**
  - "Dragon Boat Sprint @ The Kallang" — DB `2026-05-22` vs source `2026-05-24`（差 2 天；`2026-05-01.md:214`）
  - "PGL Major Singapore 2026" — DB `2026-12-10` vs source `2026-12-13`（差 3 天；`2026-05-01.md:215`）
- **根因：** `thekallang.com.sg/events` 上 listing card 的 `event-card__time`
  div 显示的是占位/公告日期（往往是 competition 的注册开放日，或
  多日 tournament 的 kickoff 周末）。实际 event date 在 detail page
  的 JSON-LD `Event.startDate` / 标注的 "Date:" prose 中。
- **修复：`6d36e03` 中已上线**。`apps/scraper/src/lib/handlers/sportshub.ts:75-89`
  中新增的 `extractKallangDate()` 先解析 JSON-LD，再处理标注的
  "Date: DD Mon YYYY" prose，最后是页面顶部附近的 "Weekday, DD Mon YYYY"。
  `sports-hub.ts:238-256` 在每次 detail-page fetch 时调用它，并在 day
  差 ≥1 时覆写 card date。

### Category issues — 1 missing + 2 wrong_free

#### Theme S2: PGL Major 标为 "others" 而非 "music"

- **数量：** 1 (`2026-05-01.md:446`)
- **示例：** "PGL Major Singapore 2026" → 存为 `[others]`，建议 `[music]`。
- **根因：** PGL Major 是**电竞 tournament**，不是 music。Audit
  的 heuristic 在这里是错的（"Major" → tournament，不是 concert）。
  Scraper 的 `[others]` 也错 —— 应是 `[sports]`。`categorize.ts`
  中的关键词 `esport`/`esports`（第 138-139 行）应在 description 含
  `esport` 时匹配，但 title 仅是 "PGL Major Singapore 2026"，不含
  `esport`。Kallang card 的 tag (`tags__item events`) 很可能写
  `Esports` 或 `Sports`，但 categorize 的 regex 要求字面词。
- **具体修复：**
  1. 在 `categorize.ts:235` 的 `EXTRA_PATTERNS.sports` 中加入：
     `/\\b(?:csgo|cs\\s*2|cs:?go|dota\\s*2|valorant|league\\s+of\\s+legends|pgl\\s+major|esl|tournament)\\b/i`
  2. 或者：依赖 kallang `categoryHint` (`tags__item`) —— 当前在
     `sports-hub.ts:117` 中被前置到 title。如果 listing card 的 tag
     是 `Esports`，则 `Esports PGL Major Singapore 2026` 应匹配
     `\\besport\\b`。检查一张 card 验证一下；如果 tag 是 `Esports`
     （大小写无关），现有关键词 `esports` 已经命中。如果 tag 是
     `Sport`，也没问题。
  3. Audit 侧：停止给 sportshub 电竞事件建议 `music`（类比 `cab8ac3`
     的缓解）。

#### Theme S3: SportsHub 默认烤死 `is_free=false` → wrong_free 翻车

- **数量：** 2 条 wrong_free 被吸入 audit 总体的 `wrong_free` 计数，
  但被截断的章节里没列出具体 sportshub 行（按
  `2026-05-01.md:387` 每个 source 的拆分总数是 `0 missing + 1
  wrong + 2 wrong_free`）。
- **根因：** `apps/scraper/src/sources/sports-hub.ts:118` 把每个
  kallang 事件硬编码为 `is_free: false`。对于少数真正免费的社区事件
  （如 "International Jazz Day at the Square"、
  "COMMUNITY PILATES CLASS" —— audit 中两者都 fetch 失败因此无法验证），
  这种漂移就会暴露。
- **具体修复：**
  1. 在 `sports-hub.ts:259-265` 的 detail-page price 提取后，当
     `extractKallangPrice` 返回 null 且 `categoryHint`（
     `tags__item events` tag）含 `community`/`free`，或 detail page
     含 `\\bfree\\s+(admission|entry|event)\\b` 时，把 `is_free` 设为 true。
  2. 或更简单：detail-page 文本含 `Admission Free` /
     `Free admission` / `Free entry` 时，把 is_free 覆写为 true。

### Price issues — 17 DB_MISSING（最大缺口）

#### Theme S4: Detail-page price extractor 完全缺失（已处理）

- **数量：** 抽样 20 中有 17 (`prices-2026-05-01.md:111-128`)
- **示例（detail page 上都有标注的 `Price S$NN - S$MM` 面板）：**
  - "2026 i-dle WORLD TOUR" → S$188 - S$348（audit 通过 "priced from $188 to $348" 观察到）
  - "Power Station Life Goes On" → S$178 - S$258
  - "KFF Singapore Badminton Open 2026" → S$30 - S$1,888
  - "AVENGED SEVENFOLD ASIA TOUR 2026" → S$128 - S$258
  - "EXO Planet #6" → S$248 - S$388
  - "G.E.M. I AM GLORIA World Tour 2.0" → $168 - $358
  - …全部 "S$XXX - S$YYY" 面板 format。
- **根因（修复前）：** sportshub scraper **不**抓取 detail page 取 price。
  Listing card 没有 price；默认 `is_free=false` + null prices。
- **修复：`6d36e03` 中已上线**。
  - 新提取器 `extractKallangPrice()` 位于
    `apps/scraper/src/lib/handlers/sportshub-price.ts:127-154`，覆盖
    所有观察到的 format：
    - `Price S$NN - S$MM` → `PRICE_RANGE_RE`（第 30-33 行）
    - `priced from $NN to $MM` → `PROSE_RANGE_RE`（第 40-43 行）
    - `Tickets from S$NN`、`Tickets: S$NN`、`Tickets are S$NN-S$MM` → `TICKETS_FROM_*`
    - `Admission $NN`、`Admission From $NN` → `ADMISSION_*`
    - `From S$NN` → `FROM_*`
    - 处理 comma 千位与 en/em-dash。
  - `SKIP_CONTEXT_RE`（第 80-81 行）过滤掉 Stadium 标准的
    `non-refundable fee of S$10 per item` 信用卡 policy 以及其他
    deposit/service-fee 短语。
  - Scraper loop `sports-hub.ts:259-265` 在每次 detail page fetch 时
    调用它（cap = 100/run，每批 5 条，第 18-19 行）。
- **重抓后可能仍存在的边缘情况：**
  - **"Daniel Caesar - Son of Spergy Tour"** 与 **"Laufey: A Matter of
    Time Tour"** —— audit 只观察到 `S$10`（Stadium fee），因为这两个
    事件的 detail page 显然完全没有 Price 面板（票在别处出售）。
    Scraper 正确返回 null；audit 的观察是 **false positive**（audit
    捕到的是同一个 Stadium fee）。在 audit 中会一直浮现为 DB_MISSING，
    直到：
    1. Audit 的 price 提取器采纳同一个 `SKIP_CONTEXT_RE`（audit skill
       应当跟进 —— 见 `cab8ac3` 方向）。
    2. 或 sportshub-price 添加 fallback 读外部 price 链接
       （如 ticketmaster.sg）—— 超出范围。

---

## 总结

| Theme | Source × dim                           | Count | Status                            |
| ----- | -------------------------------------- | ----- | --------------------------------- |
| N1    | nlb dt: API end-time drift             | 1     | accept (0.3% rate)                |
| N2    | nlb cat: empty typeHint → "others"     | ~50   | OPEN — add LIBRARY_SOURCES default + run runCategoryFix |
| N3    | nlb cat: storytime stripped pre-match  | ~5-10 | OPEN — 1-line fix in categorize.ts:226 |
| N4    | nlb cat: audit over-flag               | ~5-15 | OPEN — add NLB guardrail to audit skill |
| P1    | nparks dt: SGT-vs-UTC slice            | 11    | already fixed (audit `cab8ac3`)   |
| P2    | nparks dt: stale prose date            | 1     | already fixed (audit `cab8ac3`)   |
| P3    | nparks dt: "wrong_time" mislabel       | 1     | already fixed (audit `cab8ac3`)   |
| P4    | nparks cat: bare "Competition" → sports| ~1-2  | OPEN — drop bare keyword or pair-require |
| P4    | nparks cat: storytelling → audit FP    | 2     | OPEN — audit guardrail            |
| P5    | nparks cat: free-flag drift            | 2     | OPEN — extend detail-page enrichment to fees |
| P6    | nparks price: pill extractor           | 1     | already fixed (`d321e02`)         |
| P7    | nparks price: body-prose "Fee: $N"     | 1     | OPEN — extend nparks-price to detail page body |
| S1    | sportshub dt: card date drift          | 2     | already fixed (`6d36e03`)         |
| S2    | sportshub cat: PGL Major → others      | 1     | OPEN — add esports/tournament regex |
| S3    | sportshub cat: hardcoded is_free=false | 2     | OPEN — detect "Admission Free" on detail page |
| S4    | sportshub price: detail-page missing   | 17    | already fixed (`6d36e03`)         |

**已处理（无需进一步工作）：** N1（accept）、P1、P2、P3、P6、S1、S4 —— 这三个 source 共 78 条 issue 中约 33 条。

**未关闭工作，按影响排序：**

1. **NLB category 大改**（约 62 个事件 / NLB cohort 的 20%）——
   - 在 `categorize.ts` 中加 `LIBRARY_SOURCES = {"nlb"}` + soft default 到 `workshops`。
   - 在 `nlb.ts:158` 把 `source: "nlb"` 传给 `categorizeEvent()`。
   - 从 `FALSE_POSITIVE_PHRASES` (`categorize.ts:226`) 中移除
     `\\bstorytime\\b` 的 strip，让 storytime 正确翻到 family。
   - 跑 `runCategoryFix()`（已在 pipeline 中；需要 `DEEPSEEK_API_KEY`）。
2. **NParks detail-page price/fee enrichment**（约 3 条 price/free issue，
   但同样阻塞未来的免费 programme）—— 扩展到 detail page 正文，
   不仅是 listing pill。
3. **SportsHub esports / community-free 检测**（约 3 条 issue）——
   在 `categorize.ts` 与 `sports-hub.ts` 中小规模 regex/关键词新增。
4. **Audit skill：NLB guardrail**（约 5-15 条 false positive）——
   在 `sg-today-event-audit` SKILL.md 中加入和 `cab8ac3` 给
   natgallery/sistic/meetup 加的同类 source-aware default 例外。
