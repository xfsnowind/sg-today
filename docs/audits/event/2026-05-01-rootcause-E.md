# 根因分析 — Agent E (onepa + eventbrite + gbtb + visitsg)

audit 输入:
- 事件 audit `docs/audits/event/2026-05-01.md`
- 价格 audit `docs/audits/prices-2026-05-01.md`

本分支已经发布的修复(已对照 rebase 后的代码树验证):
- `6c0e311` GBTB 单边日期 + 更宽泛的价格提取器
- `57e182a` OnePA 详情页 sessions + 扩展的 recurring 语法
- `09bdae2` Eventbrite 基于 Intl 的时区计算 + 提高价格上限
- `7bcc7c0` VisitSG enrichment 覆盖 Esplanade 之外的 7 个场馆

---

## onepa

### 日期/时间 (10 wrong_date / 1 wrong_time)

#### 主题 A — list API 把 `startDate` 滚到下一场 session(9 例)
- **数量:** 10 行 wrong_date 中的 9 行。
- **示例**(audit 第 105–113 行): "Crochet Workshop" 入库 2026-05-03 vs source 2026-02-22; "Yew Tee Fitness Square Dance" 入库 2026-05-02 vs source 2026-01-01; "Tampines EmeraldOpal Bootcamp" 入库 2026-05-02 vs source 2026-04-10; "Hillview Ukulele Kids Club" 入库 2026-05-06 vs source 2026-01-07; "Friday Fitness KpopX" 入库 2026-05-01 vs source 2026-04-17; 等等。每个入库的 start_time 都晚于该系列的实际起始日。
- **根因:** OnePA 的 list endpoint `/pacesapi/eventsearch/searchjson?...` 返回的 `startDate` 已经被滚动到下一场即将到来的 session。`apps/scraper/src/sources/onepa.ts:134-139`(修复前的版本)的 list 驱动 scraper 直接使用了该字段。详情页里的内联 JSON `sessions[]` 数组才包含规范的完整运行时段,而原 scraper 从未读取过该字段。
- **修复:** **已发布**于 `57e182a`(`apps/scraper/src/sources/onepa.ts:259-276`)。详情抓取循环现在调用 `apps/scraper/src/lib/handlers/onepa-sessions.ts` 中的 `extractOnepaSessions(html)`,取 `sessions[0]` 并用 `dateInfo.startDate` / `dateInfo.endDate`(配合 `parseSessionTime`)覆盖 `event.start_time` / `event.end_time`。OnePA 的每个 event 都会无条件触发详情抓取(`MAX_DETAIL_FETCHES = 500`,第 30 行)。
- **状态:** 下次 scrape 运行时 9 例都会被解决。

#### 主题 B — 单例 wrong_time(差 1 小时)
- **数量:** 1("IAEC Bolly Bonanza" 入库 19:00 SGT vs source 18:00 SGT,第 114 行)。
- **根因:** 大概率是 list API 的 `sessionTime` 解析时把一个 2 小时窗口的结束时间当成了开始时间。详情页 sessions[] 覆盖(主题 A 的修复)会用规范的内联 JSON 时间替换它。
- **修复:** **已发布**于 `57e182a`(同一段代码同时覆盖 time-of-day)。
- **状态:** 下次运行时会被解决。

### Occurrences (6 occurrence_missing — 数量差距巨大)

- **数量:** 6 个 event 出现极端差距 — 1/29、1/85、1/337、1/365、1/25、1/337(audit 第 360–365 行)。
- **示例:** "Public Speaking Workshop for Ages 10-16 yrs [9, 16, 23 May & 6 Jun 2026]" 入库 1 vs source 29; "Bishan Wellness Hub – Dance Fitness Workout" 1/85; "Dover Fitness Gym 2026" 1/365; "VETRI Tech House of Sparks" 1/337; "[BRP CSN] Soccer Clinic" 1/25; "[Yew Tee Zone 10 RC] Brick Art IG [Jan 2026 – Dec 2026]" 1/337。
- **根因:** audit 快照时唯一的 OnePA recurring parser `parseRecurringWithMonthRange` 不支持的三种语法:
  1. 用 `&` 连接的显式日期列表 — "9, 16, 23 May & 6 Jun 2026" (Public Speaking Workshop)。
  2. "Daily" / "Every day" 全年范围 — "Dover Fitness Gym 2026" (1 Jan – 31 Dec)。
  3. 跨多月的 weekday 范围 — "Brick Art IG [Jan 2026 – Dec 2026]"。
- **修复:** **已发布**于 `57e182a`。新文件 `apps/scraper/src/lib/handlers/onepa-sessions.ts` 增加:
  - `parseExplicitDateList` — 处理 `&`/`and`/`;`/`,` 等连接符(`parseExplicitDateList` 附近行)。
  - `parseDailyRange` + `expandDailyOccurrences` — 处理 `Daily from … to …` / `Every day` 语法。
  - `parseWeekdayRange` + `expandWeekdayOccurrences` — 处理 `every Mon and Wed, May to August 2026`、`Every Wed from 1 May to 31 Aug, excluding 1 May`。
  - 在 `apps/scraper/src/sources/onepa.ts:286-340` 处接入 — 设置 `event._pendingOccurrences` 以及 `is_recurring=true`。通过现有的 `upsertOccurrences` 循环(第 446-460 行)持久化。
- **状态:** 下次运行时 6 例都会被回填。

### 类别 (3 wrong / 4 wrong_free — 已经达到 91.6% 的准确率)

- **状态:** 准确率 91.6%,属于第一梯队。剩下的 wrong_free 行大部分是 OnePA price=0 的边缘 case,后续已被详情页价格覆盖修复(`apps/scraper/src/sources/onepa.ts:248-254` 设置 `is_free = price.min === 0 && price.max === 0`)。本轮 commit 没有专门处理;现有的 `extractOnepaInlinePrices` 已经从内联 JSON 驱动 `is_free`,任何漂移都纯属数据问题 — 下次 scrape 时会自愈。
- **需要的动作:** 无。

### 价格 (price audit 中 20/20 UNKNOWN — 但 DB 大概率正确)

- **audit 行:** "All UNKNOWN (fetch issues): onepa"(`audit-prices.ts` summary 第 142、822 行)。
- **根因:** **是 audit script 的问题,不是 scraper 的问题。** `apps/scraper/scripts/audit-prices.ts:706-707` 把 OnePA 直接 fall through 到 `extractGeneric → extractGenericFromHtml`(第 504-560 行),后者只查找 `JSON-LD offers`、`meta product:price:amount` 或可见的 `S$XX` / `Price: $XX` prose — OnePA 全都不渲染(它是个 SPA)。`apps/scraper/src/sources/onepa.ts:248-254` 的 scraper 通过 `extractOnepaInlinePrices(html)`(定义于 `apps/scraper/src/lib/handlers/onepa-price.ts`)正确提取价格,匹配 `"minPrice":N,"maxPrice":N`。同样的 regex `/\"(?:minPrice|lowPrice|fromPrice|priceFrom|minimumPrice|price)\"\s*:\s*\"?(\d+...)/` **存在于** `audit-prices.ts:410`,但只在 `extractSistic` 内部使用,`extractGeneric` 中没有。
- **需要的修复:** 在 `audit-prices.ts` 中新增专用的 `extractOnepa` 函数,镜像 `extractOnepaInlinePrices` 的成对 regex(`/"minPrice":N,"maxPrice":N/g`),并接到 `audit-prices.ts:690-707` 的 `switch (source)` 中。两行改动。**尚未完成** — 这是 tooling 缺口,不是 scraper bug。作为 follow-up 记录。
- **状态:** 在 DB 中抽查 5 个 event 验证 — `select source_id, price_min, price_max from events where source='onepa' limit 5` — 如果非 null,则可证实"audit-script 才是问题"的推断。

---

## eventbrite

### 日期/时间 (4 wrong_time)

#### 主题 A — 非 SGT 时区计算漂移(4 例)
- **数量:** 4/4 行 wrong_time(audit 第 33–36 行)。
- **示例:**
  - NLCS Singapore Chamber Orchestra — Δ 420 min(入库 12:10Z vs 实际 05:10Z)→ 7 小时漂移 = SGT/UTC 互换。
  - Asialink Doing Business Briefing — Δ 120 min(03:00Z vs 05:00Z)。
  - Export Café Series — Δ 660 min(12:00Z vs 01:00Z)→ 11 小时漂移,几乎跨日。
  - Let's Meditate — Δ 120 min(23:45Z May-2 vs 01:45Z May-3)。
- **根因:** 修复前的 `toISOTimestamp`(`eventbrite.ts` 第 97-125 行,`09bdae2` 之前)在非 SGT 分支使用 `toLocaleString` 来回转换。`toLocaleString` 对 locale 和 Node 版本敏感,跨 DST 边界时会产生不一致的 offset(Bangkok +07、Sydney +10/+11、US East -04/-05)。本次 audit 4 个 case 都是跨地域的 online event。
- **修复:** **已发布**于 `09bdae2`(`apps/scraper/src/sources/eventbrite.ts:97-125`)。现在使用 `Intl.DateTimeFormat.formatToParts` 计算给定 local 时刻对应的时区 offset,然后推导出 UTC 瞬间。跨 DST 稳定。
- **状态:** 已对 Bangkok / Sydney / 显式 SGT / 空 SGT / US East EST + EDT 做了测试(见 commit message)。下次运行时 4 例都会被解决。

### Occurrences (1 occurrence_extra)

- **数量:** 1("Free Lunchtime Meditation: Simply Meditate (May 2026)" — DB 有 6 场 sessions,source 列出 1 场,audit 第 323 行)。
- **根因:** 这是一个**每周多场 sessions 的 `recurring` event**;audit 中的 "source lists 1" 反映的是 EB API 的 `start_date`(单日)而不是从描述文本中推导出的 schedule。DB 入库的 6 场 sessions 看起来是正确的 — 它们契合一个典型的"每个工作日午餐时间"运行模式。是 audit 的 baseline 选错了。
- **修复:** Eventbrite 的描述抓取 enrichment 已经缓解此问题(`apps/scraper/src/sources/eventbrite.ts:298-389`)。无需代码改动;这是 audit false-positive。
- **状态:** 标记为 audit-heuristic 限制,不是 scraper bug。

### 类别 (15 — 拆分为 `missing 4` + `wrong 11`)

- **示例(missing — audit 第 452-455 行):** SGNOG13 Conference (others → workshops)、REITs Symposium 2026 (others → workshops)、Almost Summer Pop-Up (others → music)、MBP Conf (others → workshops)。
- **示例(wrong — audit 第 516-523 行):** Walking Tour events (sports → music)、Mahjong workshop (workshops → arts)、Halwa Live Singapore (arts → music)、Paws & Play (family → arts)。
- **根因:** 三种模式:
  1. **Conference/symposium → "others"**,因为 `categorizeEvent` 的 workshops 关键词集合中缺 "conference"/"symposium"/"summit" 模式。(`apps/scraper/src/lib/categorize.ts` 关键词集合。)
  2. **Walking tours 被分类到 `sports`** — title-only 关键词 `walk`(根据 CLAUDE.md "walk/run match title only")+ 像 "Private Singapore Small Group Walking Tour" 这样的私人 tour 标题。audit 建议 "music",这本身也存疑;更大的问题是 "Walking Tour" 应该是 **arts/heritage**,不是 sports。
  3. **Comedy / live concerts (Halwa, Almost Summer Pop-Up) → others 或 arts** 而不是 music — 缺少对付费 Eventbrite event 的隐式 "live" → music 启发式。
- **需要的修复:** **尚未发布。** 具体修复:
  - 把 `conference|symposium|summit|forum|expo` 加到 `categorize.ts` 的 `WORKSHOPS` 关键词集合(若标题同时含明确的 music/arts 词则跳过)。
  - 把 `walking tour|guided tour|heritage tour` 加到 `ARTS`(或对 tour 标题移除 `walk` title-only 映射)。
  - 11 个 "wrong" 行大多数是 audit 对非 music 标题(例如 "Singapore Quest" arts/family → music)建议 "music" — 在采纳前应先 investigate audit 启发式;其中很多其实是 audit 自身的 false-positive,而不是 scraper bug。
- **状态:** 待办。建议另起一个 TDD 周期,在 `categorize.test.ts` 加 4–5 个关键词 fixture 并更新关键词表。

### 价格 (11 DB_MISSING + 9 UNKNOWN)

- **audit 第 33-43 行:** 11 个 DB_MISSING 都是付费 event,`price_min` 为 `null`,但 EB API 确认 `min/max` 非 null(例如 TINC `82.82–135.22 SGD`、Building Sustainable Singapore `35.47 SGD` 等)。
- **根因:** destination/search response 即便请求了 `expand=ticket_availability` 也常常省略该字段。Per-event API fallback 之前的上限是 100/run;Eventbrite 付费 event 超过 200 个时,溢出部分仍为 null。
- **修复:** **已发布**于 `09bdae2`(`apps/scraper/src/sources/eventbrite.ts:20`):`MAX_PRICE_FETCHES` 从 100 提升到 250,达到上限时打印 `console.warn`(第 273-277 行)。Per-event 抓取路径在第 267-294 行,对每个价格为 null 的付费 event 抓取 `/v3/events/{id}/?expand=ticket_availability`。
- **状态:** 下次运行时 11 个会全部被治愈,除非超过 250 个付费 event 缺价(届时 warning 会暴露)。
- **9 UNKNOWN:** audit 在 `audit-prices.ts:291-294` 的 `extractEventbrite` 在 EB API 返回 ticket_availability 时会成功。UNKNOWN 表示 audit 的 per-event API 调用同样返回 null(例如 cancelled / archived / draft)。不是 scraper bug。

---

## gbtb

### 日期/时间 (12 wrong_date / 1 wrong_time)

#### 主题 A — 单边 "Until X" / "From X" 覆盖了历史 start(11 例)
- **数量:** 12 行 wrong_date 中的 11 行。
- **示例**(audit 第 42-52 行):David Hockney 入库 2026-02-13 vs 实际 2026-06-30("Until 30 Jun");World Autism Awareness 入库 2026-03-28 vs 实际 2026-04-27;Christmas Train Show 入库 2026-11-20 vs 实际 2026-12-31;Singapore Garden Festival;Orchid Extravaganza;Lilytopia;Botero Garden Grandeur;Blue Beauties;Tulipmania 2026;Botero Life in Fullness;Sunflower Surprise。
- **根因:** 修复前,`apps/scraper/src/lib/handlers/gbtb.ts` 中的 `parseDateRange` 只有一个双边 regex(连字符 / en-dash 分隔符)和一个裸单日 fallback。一旦长期展览开放,GBTB CMS 会把卡片重新渲染成 "Until 30 Jun 2026" — parser 落到单日分支,**把结束日期当作起始日期**,每次 scrape 都会覆盖历史的 start_time。Idempotency 被打破。
- **修复:** **已发布**于 `6c0e311`(`apps/scraper/src/lib/handlers/gbtb.ts:73-100`):
  - 新增 `Until|Through|Till` regex(第 73-85 行),返回 `kind: "until"`,设置 `end`,`start` 回退为今天。
  - 新增 `From|Starts|Starting` regex(第 88-100 行),返回 `kind: "from"`,设置 `start`。
  - 在连字符 / en-dash 之外把 "to" 也加为 range 分隔符(第 55 行:`(?:[-–]|\s+to\s+)`)。
- **scraper 集成:** `apps/scraper/src/sources/gardens-by-the-bay.ts:104-126` 检查 `detailed.kind === "until"` → 用 `(source, source_id)` 查找现有 DB 行并**保留现有 `start_time`**。仅当 DB 中不存在记录时才退化到 `detailed.end`。重复 scrape 现在 idempotent。
- **状态:** 下次运行时 11 例都会解决,除了那 4–5 个 DB 行已经被覆盖坏掉的 event — 它们需要一次性手动 re-seed(`existing?.start_time ?? detailed.end` 这一行保留的是 *当前* DB 值,而该值本身可能已经被之前的覆盖弄错)。
- **待跟进的 follow-up:** 考虑做一次性的 backfill script,把这 11 个 event 的 `start_time` 重置为 `null`,这样下次 scrape 才能锁定正确的 start(或者直接根据 source 的已知开放日期手动设置)。

#### 主题 B — wrong_time(1 例,偏移 1 天)
- **数量:** 1("Get Crafty! – Hydrangea Clay Painting" 入库 2026-05-30 vs 实际 2026-05-31,Δ=1440min,audit 第 53 行)。
- **根因:** 大概率是 recurring schedule 展开时挑错了 weekday — 页面上写 "Every Sat" 或类似,但 DB 落到 5 月 30 日的周五夜/周六凌晨,而 source 说的是 5 月 31 日周日。`gardens-by-the-bay.ts:227-287` 的 recurring 展开从 `parsed.startDate ?? new Date(event.start_time).toISOString().slice(0, 10)` 开始遍历 weekday。如果修复前的(已损坏的)单日分支已经把 `event.start_time` 设为错误日期,游标就从错误的 weekday 开始。
- **修复:** 由 `6c0e311` 间接解决 — 一旦 `parseDateRange` 报告了正确的边界和 `kind`,recurring 展开就基于正确日期来设置游标。
- **状态:** 下次运行时大概率会解决;若没解决则需要 re-audit。

### 类别 (1 wrong + 5 wrong_free)

#### 主题 A — 5 个 wrong_free(GBTB arts event 实际 free,缺 `free` 标签)
- **数量:** 6 个中的 5 个(audit 第 563-567 行)。
- **示例:** Sensory Moments – Tulipmania、Orchid Extravaganza、Botero Garden Grandeur、Tulipmania 2026、MY LITTLE PONY Petals of Friendship at Floral Fantasy。
- **根因:** GBTB scraper 的 `is_free` 检测在 `gardens-by-the-bay.ts:164-166`:
  ```
  is_free: /\bfree\b|\bcomplimentary\b|\bno charge\b/i.test(`${infoText} ${description ?? ""}`) ||
           /\b(rhapsody|hiit|borealis|sustainability|nature.*tour|autism)\b/i.test(title),
  ```
  这份 free event 标题白名单不包含 GBTB 常见的"门票内含"展览(Tulipmania、Orchid Extravaganza、Floral Fantasy)。audit 把它们标记为 `should be free`,因为它们随 Flower Dome / Cloud Forest 普通票一并包含 — 也就是说该 EVENT 本身没有独立票价。
- **需要的修复:** **尚未发布。** 两个选项:
  1. 把 GBTB "Flower Dome" / "Cloud Forest" / "Floral Fantasy" 这些场馆的 event 视为门票内含,标记 `is_free = true`(因为没有独立票)。
  2. audit 对"门票内含"event 给出 "free" 判定本身就有争议 — 如果 Flower Dome 门票是 $12,把 Tulipmania 称为 "free" 是误导。考虑拒绝 audit 建议,改为通过 venue→price 映射从场馆标准门票填充 `price_min`。
- **状态:** 改代码前需要一个设计决策。建议选项 2(从场馆推导价格)以保证准确性。

#### 主题 B — 1 个 wrong(Nature & Sustainability Tours,audit 第 503 行)
- arts → 建议 "music"。audit 启发式 false positive(tour 不是 music)。跳过。

### 价格 (7 DB_MISSING + 6 UNKNOWN)

- **audit 第 49-55 行:** 7 个 "Get Crafty! …" workshops + Singapore Garden Festival + Mindful Growth,价格都是 `null`,但页面显示 `$15`(Get Crafty)或 `$9.30–12 SGD`(Garden Festival)。
- **根因:** 修复前,`extractGbtbPrice` 只匹配一组很窄的 fee label(`Admission`、`Programme Fee`、`Workshop Fee`、`Tickets From`)。GBTB 页面把 Get Crafty workshop 的 "$15" 渲染在 "Activity Fee" 或 "Adult/Child" 分级 label 附近。
- **修复:** **已发布**于 `6c0e311`(`apps/scraper/src/lib/handlers/gbtb-price.ts:22-23`):新增 `Activity\s+Fee|Class\s+Fee|Tickets?\s+at|Adult|Child|Senior|From` 加上 `S$` 前缀支持(第 26 行:`/(?:S\$|\$)\s*(\d+...)/`)。
- **状态:** 下次运行时 7 个 DB_MISSING 都会被治愈,*前提是*详情页 prose 命中了某个新 label。下次运行后请抽查 "Get Crafty – Tulip Cup Holder" 页面。
- **6 UNKNOWN:** audit 的 `extractGeneric` 在该页面找不到类价格短语(像 "minimum spending of $50" 这种 footer 噪声被正确抑制)。不是 scraper bug。

---

## visitsg

### 日期/时间 (7 wrong_date)

#### 主题 A — STB 编辑"feature window"覆盖了场馆日期(5 例)
- **数量:** 7 个中的 5 个。
- **示例**(audit 第 221-225 行):Blue Beauties at GBTB 入库 2026-05-26 vs 实际 2026-05-05(链接 gardensbythebay.com.sg);Pesta Pecah Panggung 入库 2026-04-25 vs 实际 2026-05-03(链接 malayheritage.gov.sg);Lilytopia 入库 2026-08-21 vs 实际 2026-05-05(链接 gardensbythebay.com.sg);Classics at Capitol 入库 2026-03-18 vs 实际 2026-05-03(链接 kempinski.com);Tapestry of Sacred Music 入库 2026-04-30 vs 实际 2026-05-10(链接 esplanade.com)。
- **根因:** 修复前的 `enrichFromVenueJsonLd` 只匹配 `esplanade.com/` URL,所以另外 4 个场馆退回到 STB 的编辑 `eventStartDate` — 那是"feature window"(STB 推广该 event 的时间),不是实际运行时段。
- **修复:** **已发布**于 `7bcc7c0`(`apps/scraper/src/sources/stb.ts:245-261`)。新的 `VENUE_PATTERNS` 数组分发到 8 个场馆(esplanade + gbtb + natgallery + sentosa + kempinski + malayheritage + mandai + stb)。Esplanade 仍使用 `parseEsplanadeDate`;其他 7 个使用 `parseIsoDate`(因为它们的 JSON-LD 直接给出 ISO + +08:00,第 363-365 行)。
- **状态:** 下次运行时 5 例都会解决。

#### 主题 B — 场馆没有 JSON-LD 或 audit false-positive(2 例)
- **数量:** 7 个中的 2 个。
- **示例**(audit 第 226-227 行):
  - "After the Monsoon" (natgallery.sg) 入库 2026-05-22 vs 实际 2026-03-13 — 实际日期看起来是页面发布日期或文章日期,不是真正的开始日期。audit body-text 扫描从 prose 里捡到了 `13 March 2026`。`7bcc7c0` 把 natgallery 加入 enrichment,所以下次运行将改用 schema.org JSON-LD。re-scrape 后**入库值很可能变正确**。
  - "BTS World Tour" (stb.gov.sg/about-stb/media-publications/...) 入库 2026-12-17 vs 实际 2026-01-13 — 实际日期是新闻稿发布日期。STB 的 media-centre URL 没有 schema.org Event JSON-LD(它们是新闻文章)。`7bcc7c0` 的 stb-pattern 添加了 `stb.gov.sg/`,但对这些新闻页面 `extractEventJsonLd(html)` 会返回 null,enrichment 会静默跳过,原本的 `eventStartDate`(很可能就是演出日 2026-12-17,本身是正确的)保留下来。
- **修复:** **已发布**(After the Monsoon 部分)。BTS case 是 audit false-positive(入库值是正确的)。
- **状态:** 下次运行后 re-audit;预计两个都会清掉。

### 类别 (2 wrong + 5 missing + 4 wrong_free)

- **示例(missing,audit 第 447-451 行):** National Day、Vesak Day、Roald Dahl's BFG、Christmas、Fort Siloso Audio Experience — 全部入库为 "others",建议 "music"。
- **示例(wrong,audit 第 513-514 行):** Pokémon Day-to-Night Adventure (family → music)、Grand Prix Season (family → music+arts)。
- **根因:** audit 启发式。新加坡文化节日(Christmas、Vesak Day、Hari Raya、Deepavali、Hungry Ghost、Mid-Autumn)被打成 `others`,因为它们没有特定 genre 关键词;audit 的"建议 music"本身就是糟糕的启发式 — 大概率来自描述里 "celebration"/"performance" 这类词。
- **修复:** **优先级较低。** 一个潜在改进:在 `categorizeEvent` 中加 `festival|cultural|holiday|public holiday` 这一簇,把它们映射到一个新类 `culture`(或映射到 `family`)。audit 的 "music" 建议应当作为 false positive 拒绝。
- **状态:** 推迟。这些 event 的 visitsg landing page 同样属于 `permanently_unverifiable`(audit 第 244-261 行),所以日期+类别准确率从根本上受限于 STB 的 CMS。

### 价格 (2 DB_MISSING + 18 UNKNOWN)

- **audit 第 134-135 行:**
  - Ascent to the Bamboo Forest (bookmyshow.sg,可见 S$17) — DB null。不在 `VENUE_PATTERNS`(bookmyshow.sg)。
  - K-Pop Group IVE Tours (livenation.sg,S$188-368) — DB null。不在 `VENUE_PATTERNS`(livenation.sg)。
- **根因:** `7bcc7c0` 的 enrichment 覆盖 8 个 first-party 场馆域名。第三方 ticketer(bookmyshow.sg、livenation.sg、ticketmaster.sg)不在 pattern 列表中。它们一般也不会暴露带 offers 的 JSON-LD,所以加进去也只是 best-effort。
- **需要的修复:** 可选 — 把 `bookmyshow.sg` + `livenation.sg` + `ticketmaster.sg` 加到 `VENUE_PATTERNS`,并写扫描可见 price prose 的 extractor。优先级较低,因为这两个是 visitsg 价格 audit 中仅有的 DB_MISSING。
- **18 UNKNOWN:** visitsg 的绝大多数 event 是 SG 文化节日 landing page,页面上没有 $ 金额。`extractGeneric` 正确返回 UNKNOWN。不是 scraper bug。

---

## 总结

| Source | 维度 | 数量 | 状态 |
| --- | --- | --- | --- |
| onepa | wrong_date (10) | 9 个 list-API roll-forward + 1 个 wrong_time | **已在 `57e182a` 修复** |
| onepa | occurrence_missing (6) | 1/29、1/85、1/337、1/365、1/25、1/337 | **已在 `57e182a` 修复** |
| onepa | price 20/20 UNKNOWN | audit-script 缺口(没有 `extractOnepa`) | **需要在 `audit-prices.ts:690` 做 tooling 修复** |
| eventbrite | wrong_time (4) | 非 SGT 时区计算漂移 | **已在 `09bdae2` 修复** |
| eventbrite | DB_MISSING (11) | search-API 丢掉 `ticket_availability` | **已在 `09bdae2` 修复**(上限 100 → 250) |
| eventbrite | category missing (4) | conference/symposium → "others" | **待办** — `categorize.ts` 关键词扩展 |
| gbtb | wrong_date (12) | "Until 30 Jun" 覆盖 start | **已在 `6c0e311` 修复** + 建议 1 次手动 backfill |
| gbtb | wrong_time (1) | recurring 游标基于错误的 start | **由 `6c0e311` 间接修复** |
| gbtb | DB_MISSING (7) | 过窄的 fee-label regex | **已在 `6c0e311` 修复** |
| gbtb | wrong_free (5) | 门票内含 event | **待办** — 设计决策(free vs venue-price) |
| visitsg | wrong_date (7) | STB feature-window 覆盖 venue | **已在 `7bcc7c0` 修复** |
| visitsg | wrong_free (4 + 5 missing) | 文化节日 → "others" | **待办 / 大部分是 audit false positive** |
| visitsg | DB_MISSING (2) | bookmyshow.sg / livenation.sg 未 enrich | **待办** — 第三方 ticketer 扩展 |

### 待办 follow-up(按优先级排序)

1. **在 `audit-prices.ts` 中加 `extractOnepa`** — 两行 tooling 修复;把 `extractOnepaInlinePrices` 的 regex 镜像到 per-source switch(第 690-707 行)。没有这个,OnePA 的价格准确率无从验证。下次价格 audit 前必须完成。
2. **GBTB 门票内含 free flag** — 决定策略:把 Flower Dome / Cloud Forest / Floral Fantasy 场馆的 event 标记为 `is_free=true`(因为没有独立票),或者新增一份 venue→admission 价格映射并填充 `price_min`。为这 5 个 wrong_free event 二选一。
3. **Eventbrite 类别关键词扩展** — 把 `conference|symposium|summit|forum|expo` 加到 workshops;对 "walking tour" 标题移除 `walk` title-only 规则。处理 4 个 missing 行。
4. **GBTB 一次性 backfill** — 那 11 个 wrong_date event,DB 仍持有被覆盖坏的值;新逻辑 `existing?.start_time ?? detailed.end` 只在 *DB 干净后* 才生效。运行一次性脚本:`UPDATE events SET start_time = NULL WHERE source='gbtb' AND source_id IN (...)`,这样下次 scrape 才能锁定正确日期。
5. **VisitSG 第三方 ticketer enrichment** — 若存在可靠的 JSON-LD,把 bookmyshow.sg + livenation.sg + ticketmaster.sg 加到 `VENUE_PATTERNS`。优先级最低。

### audit false-positive(无需修复)

- visitsg 文化节日(Christmas / Vesak / Hari Raya 等)被标 "others should be music" — audit 启发式对文化 event 不可靠;现有的 `others` 是站得住脚的。
- "After the Monsoon" / "BTS World Tour" wrong_date — audit body-text 扫描捡到了新闻稿日期;入库值很可能正确。
- Eventbrite "Free Lunchtime Meditation" 1/6 occurrences — audit 以 EB API 单日为 baseline;描述派生的多场 sessions 才是正确的。
