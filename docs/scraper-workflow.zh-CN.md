# 爬虫工作流

> **读者：** 任何接触 scraper 层的人——添加数据源、调试日期错误事件、评估
> 价格提取、设计新的自愈循环。本文档描述的是当前实现真相，不是规划意图；
> 每条声明旁注引用文件路径，文档与代码保持同步。
>
> **双语同步规则：** 本文档与英文版 `docs/scraper-workflow.md` 是一对镜像
> 文件。任一文件被修改时，另一文件**必须**在同一次 commit 内同步更新——
> 不允许只更新一份。结构、章节、表格行数严格一致，只有自然语言文字翻译；
> 代码片段、文件路径、标识符、shell 命令保持英文原文。

## 概览

- **覆盖范围。** 14 个活跃数据源覆盖新加坡的活动。任何时间点 ~1,200 条
  活跃事件，分布在 8 个分类。
- **运行环境。** GitHub Actions cron——见下方 `cron mode` 调度。每次成功抓取
  后 POST Cloudflare Pages deploy hook，~5 分钟内刷新 SSG 快照。
- **本地调用。** `pnpm --filter @sg-today/scraper start:local` 跑完整一次
  （`--once` 模式）；`pnpm --filter @sg-today/scraper tsx src/sources/<source>.ts`
  跑单个 scraper。
- **输出。** Supabase 表 `events`（每条逻辑事件一行）+ `event_occurrences`
  （`is_recurring=true` 事件每个会话一行）。
- **配置。** Repo 根 `.env` 用于生产；`.env.audit`（配合
  `apps/scraper/scripts/audit-local.sh`）用于隔离的本地审计。

### Cron 调度（生产 `--cron` 模式）

`apps/scraper/src/index.ts` 在 `Asia/Singapore` 调度三个任务：

```
00:00, 12:00 SGT   runFastScrapers()            eventbrite, sistic, onepa
                                                + category-fix-buffer flushAll()
                                                + 每组邮件摘要
03:00 SGT          runSlowScrapers()            visitsg, gbtb, natgallery, sentosa,
                                                nparks, sportshub, esplanade, nlb,
                                                mandai, activesg, meetup
                                                + category-fix-buffer flushAll()
                                                + 每组邮件摘要
04:00 SGT          runDedup()                   跨源 title/venue/day 折叠
```

DeepSeek 日期 / 价格 / occurrence 兜底全部通过 `lib/inline-autofix.ts`
（`applyDateAutoFix` / `applyPriceAutoFix` / `applyOccurrenceAutoFix`）
在抓取期间内联运行——修复在 row commit 之前就落地。**没有**任何
post-scrape cron 负责验证、autofix 或 occurrence 生成。

`--once`（CI / 手动）模式按串行跑同样的步骤：
`runSlowScrapers → runFastScrapers → runDedup`。摘要邮件在
`runFastScrapers` / `runSlowScrapers` 内部按 scraper-group 发送，所以
`--once` 产生 2 封邮件（slow + fast 各一封）；cron 模式产生 3 封/天
（slow + fast×2）。

## 端到端流水线

一个 24 小时周期执行下列步骤（生产环境每步都是独立 cron job，
`--once` 模式中串行跑）。除非另注，所有引用都指向
`apps/scraper/src/index.ts`。

```
   00:00 / 12:00 SGT                  03:00 SGT
┌─────────────────────────┐    ┌──────────────────────────┐
│ runFastScrapers         │    │ runSlowScrapers          │
│   eventbrite / sistic / │    │   visitsg / gbtb /       │
│   onepa                 │    │   natgallery / sentosa / │
│                         │    │   nparks / sportshub /   │
│ + purgePastEventbrite() │    │   esplanade / nlb /      │
│ + pruneCancelledEB()    │    │   mandai / activesg /    │
│                         │    │   meetup                 │
│ + category-fix flushAll │    │ + category-fix flushAll  │
│ + per-group digest      │    │ + per-group digest       │
│ + resetDeepSeekStats    │    │ + resetDeepSeekStats     │
└─────────────────────────┘    └──────────────────────────┘
        每个 scraper：
          (A) fetch 列表 → 解析卡片 → EventInsert[]
          (B) 详情页富化（价格 / 时间 / occurrences）
              ← 可能 invoke INLINE DeepSeek (sistic/eventbrite/onepa)
                （见下方 "DeepSeek 子系统"）
          (C) 按源 inline autofix——日期 / 价格提取器失败的源
              在 upsertEvents 之前直接调用 applyDateAutoFix /
              applyPriceAutoFix:
                · gbtb / nparks / sportshub / onepa / sistic →
                  applyDateAutoFix      (date_format_rules 写入)
                · stb (visitsg) / mandai →
                  applyPriceAutoFix     (price_patterns 写入)
          (D) upsertEvents()——按 UNIQUE(source, source_id) 去重，
              剥离 `_` 前缀的 transient 字段，使用完整价格上下文重
              新分类，运行通用的 applyOccurrenceAutoFix（针对
              is_recurring 但 _pendingOccurrences 为空的事件做单
              occurrence 兜底），把可疑分类事件入队到 category-fix
              buffer 等待组结束 flush。

                              │
                              ▼ 04:00 SGT
                   ┌──────────────────────────┐
                   │   runDedup()             │ 按 (title, venue,
                   │   (dedup.ts)             │ day) 跨源折叠
                   └──────────────────────────┘

                              │
                              ▼
                Cloudflare Pages deploy hook → SSG 刷新
```

### 各阶段的读写

| 步骤 | 读取 | 写入 |
|------|-------|--------|
| A — fetch + parse | 源 HTTP API / HTML | 暂无 DB 写入（内存 `EventInsert[]`） |
| B — 富化 | 源详情页 | 就地修改内存 inserts；可能 inline 调用 DeepSeek（sistic / eventbrite / onepa） |
| C — 按源 inline autofix | scrape-session dedup map | gbtb / nparks / sportshub / onepa / sistic 在自身日期 pipeline 失败时调用 `applyDateAutoFix`；stb (visitsg) / mandai 在硬编码提取器 + `tryPricePatterns` 都失败时调用 `applyPriceAutoFix`。两个 helper 都就地修改内存事件，并把学到的规则持久化到 `date_format_rules` / `price_patterns`。 |
| D — upsertEvents | DB（用现有行保留 image_url） | `events` 表（按 `(source, source_id)` UNIQUE）+ `event_occurrences`（来自 `_pendingOccurrences`）。Inline `applyOccurrenceAutoFix` 作为单 occurrence 兜底，针对 `is_recurring=true` 但 `_pendingOccurrences` 为空的事件运行（不写规则——单次只用）。带完整价格上下文重新分类；可疑分类事件入队 category-fix buffer。 |
| 组结束 flush + 摘要 | category-fix buffer + DeepSeek 计数快照 | `runCategoryFix()` 修正 `category[]`、写入 `category_keywords` 行；Resend HTTPS POST 发邮件；重置 DeepSeek 计数器 |
| dedup | `events` | 按后缀感知字符串匹配跨源合并 `(title, venue, day)` 重复行 |

### 关键数据结构

- **`EventInsert`**（`packages/types/src/event.ts`）—— DB 写入契约，每事件一行。
- **`ScraperEvent extends EventInsert`** —— 增加 `_` 前缀的 transient 字段
  （如 `_pendingOccurrences`、`_meetupOnline`）。`upsertEvents` 在写入前
  剥离这些字段。
- **`OccurrenceInsert`** —— `{event_id, date, start_time?, end_time?}`。
  date 是确切日期；时间是 SGT `HH:MM:SS` 字符串。
- **`DateFormatRule`** —— `{source, pattern_name, regex_pattern,
  extract_logic, priority, is_active}`。`extract_logic` 是 JS 函数体，
  通过 `new Function("text", logic)` 执行。仅服务端使用。

### `extractDateTime` 优先级链

`lib/date-handler.ts:extractDateTime` 是所有 scraper 调用的统一入口
（带上 `raw_date_text`）。它按优先级顺序逐层尝试，返回第一个成功的
`ScheduleResult`（所有层都失败时返回 `null`）。DeepSeek **不是**由
`extractDateTime` 自己调用——调用方在拿到 `null` 后决定是否调
`applyDateAutoFix`（或按源 DeepSeek 路径）。

| 层 | 尝试什么 | 何时触发 |
|-------|---------------|---------------|
| 0 | `parseISODateTime` —— `YYYY-MM-DDTHH:MM` / `YYYY-MM-DD HH:MM` 的快速路径 | 永远第一 |
| 1 | `loadRules(source)` + `tryRules` 查 `date_format_rules`（DB 规则） | 永远尝试（DB 不可用时静默跳过，如测试环境） |
| 2 | `parseMultiSessionNotes` —— recurring / multi-session / grouped 日期 | `rawText` 已含显式日期（`16 May 2026` 或 `2026-05-16`）时跳过——交给源 handler |
| 3 | `lib/handlers/{source}.ts` 的源专属 handler（`sistic` / `sportshub` / `gbtb` / `nparks` / `onepa` / `mandai` / `sentosa` / `esplanade` / `national-gallery` / `stb`） | 源注册了 handler 时 |
| 3.5 | `parseMultiSessionNotes` 重试 —— 仅针对源 handler 解析失败的显式日期文本 | Layer 2 因显式日期被跳过 AND Layer 3 返回 null 时 |
| — | 返回 `null` | 所有层都失败——由调用方决定是否升级到 DeepSeek |

`extractDateTime` 返回 `null` 是解锁 DeepSeek 的门。两条解锁路径：

- **通用兜底（5 个源）。** `gbtb` / `nparks` / `sportshub` / `onepa` /
  `sistic` 自行检查结果，在 `upsertEvents` 之前调用
  `lib/inline-autofix.ts` 的 `applyDateAutoFix`。该 helper 通过
  `processAutoFix` 跑 DeepSeek，把高置信规则持久化到
  `date_format_rules`，下次抓取的 Layer 1 即可命中同样格式，不必再次
  调用 DeepSeek。
- **按源调用站点（3 个源）。** `sistic` / `eventbrite` / `onepa`（sistic
  和 onepa **两种风格都用**）在 `sources/<source>.ts` 内部直接调用
  `callDeepSeek`，按业务信号触发（`isScheduleText`、
  `daysDiff > 2 + RECURRING_PATTERN`、`end - start > 7d`），传递
  `applyDateAutoFix` 无法承载的相关上下文——见下方"为什么部分源直接调
  DeepSeek 而不走 `applyDateAutoFix`"。

Eventbrite 是唯一一个主要日期路径**完全绕开** `extractDateTime` 的源
—— API 直接返回 `start.utc` / `start.local` / `timezone`，DeepSeek 仅
对 Eventbrite quirks 段落描述的多日 midnight-UTC 异常触发。

## 自愈规则学习循环

整个循环在抓取期间内联闭合——无 post-scrape cron。系统建立在三个
保证之上：

- `saveRule` 在 supabase 错误时抛异常，让持久化失败显式暴露而非静默
  丢失。
- 低置信度规则以 `is_active=false` 持久化，在 admin UI 浮现等待手动
  promote。活跃规则数作为可观测指标导出。
- Audit pipeline 是纯观察者——永不修改 `review_status`。Operator 读
  audit 报告，再提 code-fix PR。

### 完整循环

五个日期 pipeline 可能让 row 无解的源（`gbtb` / `nparks` / `sportshub` /
`onepa` / `sistic`）从 `lib/inline-autofix.ts` import `applyDateAutoFix`，
**在交给 `upsertEvents` 之前**自己对受影响的 row 调用它。
`applyDateAutoFix` 在 `event.raw_date_text` 为空时短路；否则调用
`processAutoFix`，后者调用 DeepSeek、把规则持久化到 `date_format_rules`、
就地修改内存事件，使修正后的 start_time / end_time 在首次 commit 时
落地。

`applyOccurrenceAutoFix` 是 `lib/inline-autofix.ts` 中**唯一**通用 wire 进
`upsertEvents` 的 helper。它对 `is_recurring=true` 但 `_pendingOccurrences`
为空的 row 触发，写一个单 occurrence 占位。该路径**不**存规则——单个
occurrence 信号不足以学习 regex。

```
源页面文本
    │
    ▼  ① 源 scraper 运行（fetch + parse + ad-hoc fallback）
    │     │
    │     ├─ pipeline 成功 → review_status = null，跳过步骤 ②
    │     └─ pipeline 失败 → 步骤 ②（按源调用 applyDateAutoFix）
    │
    ▼  ② applyDateAutoFix（lib/inline-autofix.ts）—— 由 SCRAPER 调用，
    │     在 upsertEvents 之前。raw_date_text 为空时短路；否则：
    │
    ▼  ③ processAutoFix（lib/auto-fix.ts）
    │     callDeepSeek(source, raw_date_text)
    │     ├─ confidence < 70, deepseekResponse !== null → review_status = "needs_review"
    │     ├─ confidence ≥ 70 + is_reusable + confidence ≥ 80
    │     │    → 解决事件 AND saveRule({ is_active: true })
    │     ├─ confidence ≥ 70（一次性 OR confidence < 80）
    │     │    → 解决事件 AND saveRule({ is_active: false })
    │     ├─ rule == null（DeepSeek 没提议规则）
    │     │    → 解决事件，不写规则
    │     └─ deepseekResponse === null（SKIP_DEEPSEEK 或无 API key）
    │          → no-op，review_status 保持 null
    │
    ▼  ④ saveRule（lib/rule-engine.ts）—— DB 错误时抛异常，由 ③ 捕获
    │     INSERT 进 date_format_rules
    │
    ▼  ⑤ admin 在 `/admin/rules` 页面审核
    │     `is_active=false` 的自动生成规则带琥珀色 "needs review" 徽章
    │     切换到 true 来 promote
    │
    ▼  ⑥ 下次抓取
    │     extractDateTime → Layer 1（DB 规则）→ loadRules() 读取 is_active=true
    │     学到的格式命中 Layer 1，不再 fall back
    │
    └─ 循环闭合。无需代码改动，格式现在已成为 scraper 解析器的原生支持。
```

Eventbrite 是唯一一个**端到端在自己源文件中**拥有 inline DeepSeek 调用站点的
源（`sources/eventbrite.ts`），不走 `applyDateAutoFix`——见下方 Eventbrite
quirks 段落了解触发条件和 `auto_resolved` 写回路径。

### 价格 sticky-learning 循环（visitsg + mandai）

跟日期、分类同样的 C 型模式。范围限定在需要它的两个源；其他源依赖
自身的硬编码价格提取器。

```
没有可提取价格的事件（如 visitsg 描述 "Tickets from S$25"）
    │
    ▼  ① scraper 运行硬编码提取器 → 仍无价格
    │     extractPriceProse 拉出 $/SGD/free 周围的片段
    │     tryPricePatterns(source, snippet) 试已学规则
    │     ├─ 命中 → 用 {min, max, currency, isFree}，完成
    │     └─ 未命中 → ev.raw_price_text = snippet
    │
    ▼  ② upsertEvents → applyPriceAutoFix（lib/inline-autofix.ts）
    │     当 price_min IS NULL AND raw_price_text IS NOT NULL
    │           AND is_free = false
    │     （在 DB 写入前 inline 运行——无 post-scrape cron）
    │
    ▼  ③ processPriceAutoFix(source, raw_price_text)
    │     callDeepSeekPrice → {extracted, confidence, is_reusable, rule}
    │     ├─ confidence < 70 → 跳过
    │     ├─ confidence ≥ 70 + is_reusable + ≥ 80 → savePricePattern active
    │     └─ confidence ≥ 70 +（一次性 OR < 80）→ savePricePattern inactive
    │
    ▼  ④ events.price_min/max/currency/is_free 更新；clearPricePatternCache
    │
    ▼  ⑤ 下次抓取：同一 scraper 在步骤 ① 命中新 pattern——该格式的事件
    │     不再需要 DeepSeek 调用。
    │
    └─ visitsg/mandai 循环闭合。无需代码改动，格式现在已成为价格 runner
       的原生支持。
```

### 分类 sticky-learning 循环

跟日期同样的 C 型模式，无 override 表 —— 仅靠 `category_keywords` 行
引导 `categorize()`。

```
分类不对的事件（如 ["others"]）
    │
    ▼  ① upsertEvents → category-fix-buffer.add(event)
    │     当分类看起来可疑（仅 "others" / sistic+sportshub 仅 "arts"），
    │     upsert 中的 recompute 步骤把事件 push 进进程级 buffer
    │
    ▼  ② scraper-group 结束：category-fix-buffer.flushAll()
    │     由 runFastScrapers / runSlowScrapers 在该组所有 scraper 完成后、
    │     sendScrapeDigest() 之前调用
    │     → runCategoryFix()（lib/category-fix.ts），20 个一批
    │     → DeepSeek 重新分类
    │     → events.category UPDATE（单事件修复）
    │     → buildKeywordRules：剥离 "@ Venue" / "(May 2026)" 后缀，
    │        小写 → upsert 进 category_keywords
    │     → clearCategoryKeywordCache()
    │
    ▼  ③ 下次 cron 的 upsertEvents（任何源）
    │     → loadCategoryKeywords() 返回新规则
    │     → categorize() Step 0 命中 → 返回 ["workshops"]
    │     → recompute 输出等于 DeepSeek 的修正 → 不会被覆盖
    │
    └─ 循环闭合。同一系列在任何场地 / 源（未受限时）都会得到正确分类，
       无需重新调用 DeepSeek。
```

### 各组件位置

| 组件 | 文件 | 用途 |
|-----------|------|---------|
| 4 层日期 pipeline | `lib/date-handler.ts` | DB 规则 → 共享 parser → 源 handler → null |
| DB 规则加载器 | `lib/rule-engine.ts` | `loadRules`（带缓存）+ `tryRules` + `saveRule` |
| 按源日期 handler | `lib/handlers/{source}.ts` | 源专属 parser（如 `gbtb.ts`、`nparks.ts`、`sistic.ts`） |
| DeepSeek 客户端 | `lib/deepseek.ts` | `callDeepSeek` / `callDeepSeekPrice` + 共用 `fetchDeepSeekJson`（超时 / 重试 / 进程级 throttle）；`SKIP_DEEPSEEK=1` 短路 |
| DeepSeek 统计 | `lib/deepseek-stats.ts` | 日期 / 分类 / 价格调用的内存计数器；`getStats` / `resetStats` / `dumpStats` |
| Autofix 循环 | `lib/auto-fix.ts` | 阶梯置信度（RESOLVE=70 / ACTIVATE=80）+ `is_active` 旁路 |
| Inline autofix wrapper | `lib/inline-autofix.ts` | `applyDateAutoFix` / `applyPriceAutoFix`（由 scraper 在 `upsertEvents` 之前调用）+ `applyOccurrenceAutoFix`（在 `upsertEvents` 内部调用）—— 修正在 commit 之前落地 |
| Validator | `lib/validator.ts` | 仅结构性（midnight UTC / 反向 / 已过期）；audit pipeline 作为纯观察者使用 |
| 邮件摘要 | `lib/email.ts` | 每组报告（日期 / 分类 / 价格 / DeepSeek API）；展示活跃规则基线 + 按源 DeepSeek 调用次数 |
| 活跃规则计数 | `lib/active-rules.ts` | 循环的可观测指标 |
| 分类关键词缓存 | `lib/category-keyword-cache.ts` | `loadCategoryKeywords`（带缓存）+ `clearCategoryKeywordCache` |
| 分类修复 + 写入 | `lib/category-fix.ts` | `extractCategoryKeyword` + `buildKeywordRules` + DeepSeek 批量 + 持久化 |
| 带 DB 规则的 categorize | `lib/categorize.ts` | Step 0 DB 规则 → fallback 硬编码 |
| 价格 runner | `lib/price-runner.ts` | `loadPricePatterns` + `tryPricePatterns` + `savePricePattern` |
| 价格 prose 片段 | `lib/price-prose.ts` | `extractPriceProse` —— 拉出 $/SGD/free 片段 |
| 价格 autofix | `lib/price-auto-fix.ts` | `processPriceAutoFix` —— DeepSeek + 阶梯置信度阈值（RESOLVE=70 / ACTIVATE=80） |
| DeepSeek 价格 prompt | `lib/deepseek.ts:callDeepSeekPrice` | 返回 `{extracted, confidence, rule}` |

### Risk-tag 取值

`events` 表的 `review_status` 字段。该列只接受下面四个值——inline
`applyDateAutoFix` / `applyPriceAutoFix` / `applyOccurrenceAutoFix` 在
抓取期间处理其余失败情况，无需留带外 flag。

| 取值 | 含义 | 设置方 | 处理方 |
|-------|---------|--------|------------|
| `null` | 默认——happy path 或无需 admin 关注就成功解决 | scraper happy path / inline autofix | 如有回归，下次抓取的 inline autofix 会再次处理 |
| `auto_resolved` | DeepSeek 成功修复 | `auto-fix.ts`（被 `applyDateAutoFix` inline 调用）/ `eventbrite.ts` | 跳过——不需要进一步修复 |
| `needs_review` | DeepSeek 修复失败；需要 admin 关注 | `auto-fix.ts`（被 `applyDateAutoFix` inline 调用） | 在 `/admin/review` 暴露 |
| `confirmed` | Admin 手动验证 | admin UI | 下次抓取跳过 |

## DeepSeek 子系统

DeepSeek 是闭合每个自愈循环的 LLM 兜底。同一个模型服务四个不同目的
（日期 / 分类 / 价格 / occurrence），全部在抓取期间内联调用——无
post-scrape cron。本节描述这些调用如何路由、限流、计数和上报。

### 调用站点地图

```
┌──────────────────────────────────────────────────────────────┐
│ INLINE —— 按源（在源文件中，upsert 之前）                    │
│ 在 row 进 DB 之前修复时间 / 价格，前端永远不会显示明显错误的 │
│ start_time。                                                 │
│                                                              │
│  sources/sistic.ts:fetchDetailTime()                         │
│   └─ 当 parseMultiSessionNotes + parseEventDateExplicit 都    │
│      失败 AND event_date_notes isScheduleText                │
│   └─ 调用 callDeepSeek("sistic", "Event date range: …\n      │
│      Schedule: …")                                           │
│                                                              │
│  sources/eventbrite.ts（按事件 description fetch）           │
│   └─ 当 daysDiff > 2 且 title/desc 含 recurring 关键词，OR   │
│      start_time 是 midnight UTC                              │
│   └─ 调用 callDeepSeek("eventbrite", title + desc)           │
│   └─ 上限：MAX_DESC_FETCHES = 20/run                         │
│                                                              │
│  sources/onepa.ts（多日 fallback）                           │
│   └─ 当详情页富化跑完后 end_time − start_time > 7d           │
│   └─ 调用 callDeepSeek("onepa", title + raw_date_text +      │
│      desc)，上限 10/run                                      │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│ INLINE —— lib/inline-autofix.ts 中的 wrapper。               │
│ applyDateAutoFix 和 applyPriceAutoFix 由每个 SCRAPER 在      │
│ upsertEvents 之前调用。applyOccurrenceAutoFix 是唯一通用     │
│ wire 进 upsertEvents 内部的。                                │
│                                                              │
│  applyDateAutoFix(event, source)                             │
│   ├─ 调用方：gbtb、nparks、sportshub、onepa、sistic          │
│   │  （每个源自行决定何时调用——gbtb/nparks/sportshub        │
│   │   在 extractDateTime 返回 null 时门控；onepa/sistic      │
│   │   用 per-run needsAutoFix Set，在插入时填充、详情页      │
│   │   富化后清理）                                           │
│   └─ event.raw_date_text 为空时短路；否则                    │
│      → processAutoFix(source, raw_date_text)                 │
│      → callDeepSeek；持久化到 date_format_rules              │
│                                                              │
│  applyPriceAutoFix(event, source, snippet)                   │
│   ├─ 调用方：stb (visitsg)、mandai                           │
│   │  （在硬编码提取器 + tryPricePatterns 都失败之后）        │
│   └─ snippet 为空时短路；否则                                │
│      → processPriceAutoFix(source, snippet)                  │
│      → callDeepSeekPrice；持久化到 price_patterns            │
│                                                              │
│  applyOccurrenceAutoFix(event, source)                       │
│   ├─ 由 upsertEvents（lib/upsert.ts）调用                    │
│   │  针对 is_recurring=true 但 _pendingOccurrences 为空的    │
│   │  row                                                     │
│   └─ → callDeepSeek(source, raw_date_text)                   │
│      单次单 occurrence 兜底，**不存规则**                    │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│ END-OF-GROUP —— 分类修复（该组所有 scraper 完成后、           │
│ per-group 摘要发送之前）。                                    │
│                                                              │
│  lib/category-fix-buffer.ts:flushAll()                       │
│   └─ 由 runFastScrapers / runSlowScrapers 调用               │
│   └─ → lib/category-fix.ts:runCategoryFix()                  │
│   └─ 20 个事件一批 → 每批 1 次 callDeepSeekCategory()         │
│      （直接用 fetchDeepSeekJson）                            │
└──────────────────────────────────────────────────────────────┘
```

### 为什么部分源直接调 DeepSeek 而不走 `applyDateAutoFix`

三个源（sistic / eventbrite / onepa）在 `sources/<source>.ts` 自己拥有
inline DeepSeek 调用站点，而不是路由到 `applyDateAutoFix`。两种风格都是
inline；区别在于上下文形态：

1. **上下文不同。** `applyDateAutoFix` 只携带源名 + `event.raw_date_text`
   （单字符串作为 dedup key）。按源调用站点需要传入 helper 无法承载的
   *相关* 上下文——sistic 把 `event_date`（"Mon, 22 Dec - Thu, 30 Apr 2026"）
   和 `event_date_notes`（"every second Saturday at 8pm"）粘起来；
   eventbrite 传按事件 description fetch；onepa 组合 title + raw_date_text +
   description。把它们包进 `applyDateAutoFix` 要么稀释 dedup key，要么
   需要 helper 无法干净建模的按源 override。
2. **触发条件不同。** 按源调用站点根据业务信号触发
   （`isScheduleText(event_date_notes)`、`daysDiff > 2 + RECURRING_PATTERN`、
   `end - start > 7d`）。`applyDateAutoFix` 的唯一门控是
   `!!event.raw_date_text` —— 它是通用的"我们有原始文本，试 DeepSeek"
   的兜底，**何时**调用的决定权留给 scraper。

注意 `sistic` 和 `onepa` **同时使用两种**风格：按源调用站点处理首要失败
模式，加上 `applyDateAutoFix`（通过 `needsAutoFix` Set）兜底首要路径未
恢复的 row。

### 通道：`fetchDeepSeekJson`

四个入口（`callDeepSeek` / `callDeepSeekPrice` / `callDeepSeekCategory`）
最终都调用 `lib/deepseek.ts` 的 `fetchDeepSeekJson`。这个函数是所有横切
关注点的单一汇集点：

```
fetchDeepSeekJson(body, apiKey, tag)
  for attempt in 0..maxRetries:
    ① acquireThrottleSlot(minIntervalMs)         ─── ★ 限流
    ② AbortController(timeoutMs).fetch(API_URL)  ─── 超时
    ③ if 408 / 425 / 429 / 5xx → 指数 backoff，  ─── 重试
       sleep(retryBaseMs · 2^attempt), continue
    ④ 否则返回解析后的 JSON 或 null
```

环境变量旋钮（每次调用都重读，便于测试 override）：

| 变量 | 默认 | 作用 |
|-----|---------|--------------|
| `DEEPSEEK_API_KEY` | 无 | 未设时，三个入口立即返回 `null` ——不 fetch、不增计数 |
| `SKIP_DEEPSEEK` | 未设 | `=1` 时三个入口在 `recordDateCall` 等之前短路返回 `null` / `[]`，统计保持零 |
| `DEEPSEEK_TIMEOUT_MS` | `30000` | 单次 fetch 超时（`AbortController`） |
| `DEEPSEEK_MAX_RETRIES` | `2` | 在首次尝试基础上对 408/425/429/5xx 重试的额外次数 |
| `DEEPSEEK_RETRY_BASE_MS` | `1000` | 指数 backoff 基数（1s → 2s → 4s） |
| `DEEPSEEK_MIN_INTERVAL_MS` | `1000` | **进程级限流**：链式 promise 闸门，强制所有 DeepSeek 调用站点之间 ≥ N ms ——见下方 |

`vitest.config.ts` 把 `DEEPSEEK_MIN_INTERVAL_MS=0` 钉死，让 1700+ 个 mock
`fetch` 的单测不必每次付 1s 实际等待。专门的限流测试
（`tests/lib/deepseek-throttle.test.ts`）按测试 override 来断言闸门行为。

### 为什么需要限流

如果没有限流，多个调用站点可能并发或背靠背触发：

- `sistic.ts:enrichWithDetailTimes` 用 `Promise.all` 跑**5 个一批**；每批
  成员可在 `fetchDetailTime` 内调用 DeepSeek → 单批最多 5 个并发 DeepSeek
  请求。
- `eventbrite.ts` / `onepa.ts` / inline-autofix wrapper（`auto-fix.ts` /
  `price-auto-fix.ts`，被 `lib/inline-autofix.ts` invoke）是**零间隔**的
  串行 `for-of` 循环——快速响应仍可能突破 DeepSeek 的 RPM 上限。
- 429 重试存在，但只在 API 已经拒绝**之后**修补症状。反复循环浪费超时预算。

限流通过单一链式 promise 队列把每次 DeepSeek HTTP 请求串行化，
`nextAllowedAt = lastCallStart + DEEPSEEK_MIN_INTERVAL_MS`。默认 1s 即
≈60 RPM——舒适地低于 DeepSeek 免费层上限。Sistic 的
`Promise.all(batch=5)` 仍发出 5 个并发详情 API fetch（那些是发到 SISTIC
而非 DeepSeek），但若 5 个都需要 DeepSeek，那些调用以 1s 间隔排队。

### `SKIP_DEEPSEEK` 强制（纵深防御，不是单一门控）

`SKIP_DEEPSEEK=1` 在三个独立函数中都被检查：

| 位置 | 文件 | 行为 |
|-------|------|-----------|
| `callDeepSeek()` | `lib/deepseek.ts` | 第一行；返回 `null`，不调 `fetchDeepSeekJson`、不增计数 |
| `callDeepSeekPrice()` | `lib/deepseek.ts` | 同上 |
| `callDeepSeekCategory()` | `lib/category-fix.ts` | 第一行；返回 `[]`，逻辑相同 |

加上第二层在 inline-autofix wrapper（`lib/inline-autofix.ts` 的
`applyDateAutoFix` / `applyPriceAutoFix` / `applyOccurrenceAutoFix`）和
组结束 flush（`category-fix-buffer.flushAll` / `runCategoryFix`）中检查，
所以喂给 DeepSeek 的工作在 env 变量设置时也会被跳过。

**注意：** `fetchDeepSeekJson` 自己不检查 `SKIP_DEEPSEEK`。任何直接用
`fetchDeepSeekJson` 而不写自己 guard 的新调用方都会绕过该 env 变量。
今天只有上面三个 wrapper 调用它；ESLint 没强制——靠 review 时纪律。

### 计数 + 上报

`lib/deepseek-stats.ts` 在四个入口函数内（`SKIP_DEEPSEEK` guard 之后、实际
`fetch` 之前）维护四个进程级计数器：

```
recordDateCall(source)        → date_calls_by_source[source]++
recordPriceCall(source)       → price_calls_by_source[source]++
recordCategoryCall(batchSize) → category_batches++,
                                category_events += batchSize
```

两个消费者读这些计数器：

- **生产邮件摘要。** `runFastScrapers` 和 `runSlowScrapers` 在该组完成后
  （即 `category-fix-buffer.flushAll()` 跑完后）各自调用 `getStats()`，
  把快照附到 `ScrapeDigest.deepseek`，通过 `sendScrapeDigest` 发邮件，然后
  调用 `resetStats()` 让下一组从零开始计数。每天 3 次 cron 触发
  （`runFastScrapers` ×2 + `runSlowScrapers` ×1）产生 3 封 per-group 摘要
  邮件，每封只覆盖该组归属的 DeepSeek 调用。邮件的 "DeepSeek API" 段落
  拆分总数 + 按源日期 + 分类 batches/events + 按源价格；主题行追加
  "，N DeepSeek calls"。
- **Audit 报告。** `audit.ts` 在每个终止路径（成功、致命、信号）都调用
  `dumpStats(tmp/deepseek-stats.json)`。Audit 技能的 Phase 5
  （`scripts/generate-audit-report.ts`）读那个 JSON 渲染报告的 "DeepSeek
  Calls" 段落。`SKIP_DEEPSEEK=1` 时该段落显示 "DeepSeek was
  short-circuited, no API calls made"；`--with-deepseek` 时显示与邮件
  相同的按源细分。

进程重启之间**不**保留计数——只在内存。`applyOccurrenceAutoFix` 在
`upsertEvents` 内部运行，它的调用与抓取的其他部分一并算入同一个
per-group 摘要。

## 按源 playbook

14 个活跃源分成 4 个使用习惯组：

1. **API-first，确定性** —— 有结构化 JSON API，给出规范的
   `start_date` + `start_time` + `timezone`。日期错误是例外，不是常态。
2. **API-first，多 session** —— API 返回系列起点而不是下一场即将到来的
   session。需要详情页富化。
3. **HTML + JSON-LD** —— 详情页带 schema.org `Event` JSON-LD 的源。有时
   可靠。
4. **HTML + 抓取 prose** —— 日期/时间/价格只在可见正文中。最难长期保持
   正确。

### 参考表

| 源 | 组别 | 列表端点 | 详情页富化 | 主要日期信号 | 价格信号 | 重要 risk-tag |
|--------|-------|------------------|-------------------|---------------------|--------------|-------------------|
| **eventbrite** | API-first 多 session | POST `eventbriteapi.com/v3/destination/search/?expand=ticket_availability` | `GET /v3/events/{id}/?expand=ticket_availability`（每次跑上限 250）补缺失价格；多日 recurring 时按事件 description fetch（每次跑上限 20） | `start.utc` + `start.local` + `timezone` | `ticket_availability.{minimum,maximum}_ticket_price` | 多日 midnight-UTC row 的 per-event inline `callDeepSeek`；置信答案设 `review_status="auto_resolved"`。**不**走 `applyDateAutoFix`。 |
| **sistic** | API-first 多 session | `cms.sistic.com.sg/sistic/docroot/api/events` | `cms.sistic.com.sg/sistic/docroot/api/event-detail?code={alias}` 取 `event_date_notes` schedule + `tickets[].price` | `event_date_notes`（EXPLICIT/RECURRING/GROUPED）→ DeepSeek inline → `event_date` 仅时间 fallback | API `tickets[].price` | `applyDateAutoFix` inline（通过 per-run `needsAutoFix` Set，在 `enrichWithDetailTimes` + 过期过滤之后），仅在 extractDateTime AND parseDateField **同时**失败时触发 |
| **onepa** | API-first 多 session | `onepa.gov.sg/pacesapi/eventsearch/searchjson` | 详情页内联 JSON 取 `"minPrice":N,"maxPrice":N` + sessions 数组（覆盖 `start_time`） | `item.startDate` + `item.sessionTime` | 详情页内联 JSON（列表 API 永远返回 0） | `applyDateAutoFix` inline（通过 per-run `needsAutoFix` Set；entry 在每个详情页 recovery 分支——sessions / explicit-date / weekday-range / "Date & Time:" prose——里被删除），仅当列表 API 无 `startDate` AND 无任何详情页分支恢复时触发 |
| **visitsg** (STB) | HTML + 带场地跳转的 JSON-LD | `visitsingapore.com/whats-happening/all-happenings/` | `enrichFromVenueJsonLd` 7 个场地 allow-list（Esplanade、GBTB、NatGallery、Sentosa、Kempinski、Mandai、MalayHeritage）；ENRICH_FETCH_LIMIT=50 | STB API `eventStartDate` → 场地 JSON-LD → 标记 "Date:" prose（最后手段，正文不可信） | `cardPillCategory` "Free*" → 关键词正则 → 复制中 `S$X` 的 negative-short-circuit | 无（但正文永远是风险） |
| **gbtb** | API-first 确定性 | `gardensbythebay.com.sg/.../row_listing_multi.model.tag.../page.p{N}.json` | 详情页取 "Admission From $X" / "Activity Fee $X" prose | `info` HTML span（日期范围）→ `parseDateRangeDetailed` | 详情页 prose | `applyDateAutoFix` inline，当 extractDateTime 返回 null 时触发 |
| **natgallery** | Sitemap + JSON-LD | `nationalgallery.sg/sitemap.xml` 过滤到 event/exhibition 路径 | 按详情页 Event JSON-LD 解析 + 价格的 ticket-information 块 | JSON-LD `Event.startDate`（已是 SGT） | `lib/handlers/natgallery-ticket.ts` 从 "Ticket Information:" 块抽取数字价格 | 长期占位区间（`endDate − startDate ≥ 365d`）按 `unverifiable` 处理 |
| **sentosa** | HTML + 结构化 | `sentosa.com.sg` sitemap | 按详情页富化 | 按页 schema | 按页 schema | 无 |
| **nparks** | HTML form-encoded | `nparks.gov.sg/visit/events/EventList/`（POST form） | 仅卡片层——日期/价格无详情页富化 | `event-card-particular` 块 + `parseDateRange` | `event-card-type-cost` pill（$X 数额或 "Free"） | `applyDateAutoFix` inline，当卡片无可解析日期或 pipeline 失败时触发 |
| **sportshub**（Kallang） | HTML | `thekallang.com.sg/events?page=N` | 详情页取 "Price S$NN - S$MM" 面板 + Event JSON-LD 取演出时间 | 卡片文本 → `parseDateString` → 若 midnight 则 JSON-LD | `extractKallangPrice`（锚定 "Price" 标签，忽略正文 $10 fee 措辞） | `applyDateAutoFix` inline，当 pipeline 失败时触发 |
| **esplanade** | Sitemap + JSON-LD | `esplanade.com` sitemap | 按详情页富化 | JSON-LD `Event.startDate` | 按页 | 无 |
| **nlb** | API + JSON-LD | `nlb.gov.sg/main/api/Event/EventFilter`（POST） | 无—— API 给规范字段 | API `eventStartDate` | `eventCharges` 数字 | 无 |
| **mandai** | HTML + 结构化 | `mandai.com/en/discover-mandai/events.html` | 通过 `lib/handlers/mandai-price.ts` 按详情页富化价格 | `parseMandaiDateLabels`（单日 / 范围 / 离散 `&` / Daily）；存 `raw_date_text` | 详情页 $ 数额（跳过 fee-context 短语） | 无 |
| **activesg** | HTML | activesg.gov.sg sitemap-style | 按页 | 按页 | 按页 | 无 |
| **meetup** | GraphQL | `meetup.com/gql2`（POST）—— `recommendedEvents` | 在线事件按事件 description fetch 检测非 SGT 时区 | API `dateTime`（gql2 标 +08:00）—— 在线事件如 timezone 差 > 30min，重新取 JSON-LD override | `feeSettings` + JSON-LD offers + 描述文本 | Cloudflare 403/503 → `permanently_unverifiable` |

### 按源文件地图

```
apps/scraper/src/sources/{source}.ts        ← 顶层 scraper（fetch + 编排）
apps/scraper/src/lib/handlers/{source}.ts   ← 源专属日期 / 时间 parser
apps/scraper/src/lib/handlers/{source}-price.ts  ← 价格 parser（如有非琐碎逻辑）
apps/scraper/tests/sources/{source}.test.ts ← scraper 测试
apps/scraper/tests/lib/handlers/{source}.test.ts ← parser 测试
```

### 按源 quirks 与不变量

#### eventbrite

- **ToS §3.1（清除已过期事件）。** 每次 fast 抓取后跑
  `purgePastEventbriteEvents()`；`pruneCancelledEventbriteEvents()` 软取消
  公开 URL 现在 404 的 row。
- **`eb.timezone` 可能不是 SGT。** `eventbrite.ts:106` 的
  `toISOTimestamp(date, time, tz)` 用 `Intl.DateTimeFormat` 正确把非 SGT
  转为 UTC。这里的错会以 60-150 分钟的 wrong_time 出现。
- **多日 recurring 检测。** `daysDiff > 2` AND
  `(RECURRING_PATTERN | MONTH_IN_TITLE)` 触发 description fetch +
  parser/DeepSeek fallback。DeepSeek 调用直接在 `sources/eventbrite.ts`
  里（**不**走 `applyDateAutoFix`）；置信答案下 row 在内存中重写为
  `review_status="auto_resolved"` 由 `upsertEvents` commit。持续失败
  （置信不够、或 DeepSeek 短路）让 row 保留原 midnight-UTC `start_time`
  且无 `review_status` flag —— 这些没有结构性验证兜底。
- **按事件价格 fetch 上限。** 每次跑 250（`MAX_PRICE_FETCHES`）—— 当前
  量足够；超量时记日志。

#### sistic

- **CSR shell HTML。** WebFetch 拿不到有用 body。永远去
  `cms.sistic.com.sg/sistic/docroot/api/event-detail?code={alias}` 拿
  日期 / 时间 AND 价格。
- **通过 `event_date_notes` 处理多 session。** 三种格式：EXPLICIT
  （`Sun, 5 Apr, 2pm`）、RECURRING（weekday pattern + 范围）、GROUPED
  （多个日期分组）。顺序：
  1. `parseMultiSessionNotes`（共享 parser）
  2. **`parseEventDateExplicit`** 用 `event_date` —— 处理预演日 vs 首演日
     不一致：SISTIC 列表 API 常把 `start_date` 设成发售日 / 预演日，但
     `event_date` prose（"From Wed, 29 Jul 2026" / "Fri, 15 May & Sat,
     16 May 2026" / "Thu, 26 Nov - Sun, 29 Nov 2026"）携带正版首演日。
     用 `!isScheduleText(event_date_notes)` 门控，所以宽月份范围搭配复杂
     matinee prose 仍 defer 到步骤 3。
  3. DeepSeek inline（当格式匹配 `isScheduleText` 启发式）
  4. 从 `event_date` 取仅时间 fallback
- **`is_recurring` 保守** —— 仅在 `parseOccurrenceText` 成功时设置，避免
  孤儿 `is_recurring=true` 但无 occurrences。
- **`per-event upsertOccurrences` 在 try/catch 中**——单事件 occurrence
  写入失败不会杀掉整批。

#### onepa

- **列表 API 永远返回 `price=0`。** 详情页内联 JSON
  （`"minPrice":N,"maxPrice":N`）是唯一可信价格信号。
- **列表 API 滚动 `startDate`** 到 recurring 事件的下次即将到来 session。
  详情页 `sessions[].dateText` 是实际运行窗口的规范来源—— override 在
  详情页富化循环里发生。
- **基于 description 的 occurrence 解析。** 处理三种格式：
  - 显式日期列表（`9, 16, 23 May; 6 Jun 2026`）→ `parseExplicitDateList`
  - 带排除的 weekday 范围 → `parseWeekdayRange` + `expandWeekdayOccurrences`
  - Daily 范围（`Daily from 1 Jan to 31 Dec 2026`）→ `parseDailyRange`
- **DeepSeek fallback** 用于无法解析的多日事件。

#### visitsg (STB)

- **正文日期不可信。** STB 文章引用*发布*日（如 "released 14 January 2026"）
  ，**不是**事件日。信任顺序：
  1. STB API `eventStartDate`
  2. 通过 `ctaUrl` allow-list 取场地 JSON-LD（Esplanade、GBTB、NatGallery、
     Sentosa、Kempinski、Mandai、MalayHeritage、NHB —— Asian Civilisations
     Museum / Peranakan Museum、Eventbrite、SISTIC）
  3. 标记 "Date:" prose 仅作最后手段
- **`ENRICH_FETCH_LIMIT = 50`** 每次跑、10s 超时；失败静默跳过。
- **正文价格 fallback** —— 当场地页 JSON-LD 无 `offers` 时，
  `extractBodyPrice()` 镜像 audit 的
  `audit-prices.ts:extractGenericFromHtml` patterns：og:price meta tag
  → tier-anchored（"$12 for Singaporeans / $25 for Foreign Residents"）
  → "Tickets from $48" → free-admission 标记 → 单 `$X`（带噪音短语
  guard："minimum spending of $50" / "$5 off"）。永不 override JSON-LD
  提供的价格。
- **`isVisitSgFree()`** 按优先级用 3 个信号：
  1. `cardPillCategory` 含 `Free Programmes` / `Free Events`
  2. 关键词正则（`free`、`complimentary`、`no charge`、`foc`）
  3. **Negative short-circuit** 当标题或描述含明确 `S$X` / `SGD X` /
     `$X` → 返回 `false`
- **Upsert 价格优先级修正。** DB 中非零价格永远胜过乐观 free flag。

#### gbtb

- **单边 "Until X" 检测。** `parseDateRangeDetailed.kind === "until"` 保留
  DB 中任何历史 `start_time`；如无 DB row 存在，collapse 到结束日，让
  re-scrape 幂等。
- **`is_recurring` 用于 "Every Sat & Sun" / "Daily" 类调度** 通过
  `shouldGenerateOccurrences` → `parseOccurrenceText` →
  `generateOccurrences` 生成 occurrences。
- **非 free 事件的详情页价格富化**（每次跑上限 100）。Free 事件跳过
  （省带宽）。

#### natgallery

- **Sitemap + JSON-LD pipeline**（无列表 API）。把 sitemap.xml 过滤到
  `/sg/en/(exhibitions|talks|workshops|festivals|guided-tours)/[slug].html`
  ，再按详情页通过 `lib/jsonld-extractor.ts` 解析 Event JSON-LD。
- **JSON-LD 无 `offers`/价格。** `lib/handlers/natgallery-ticket.ts` 从
  "Ticket Information:" 块抽取价格（单数额或范围、单值 OR free
  admission/foc/no fee）。该块缺失时，**tier-anchored fallback** 扫渲染
  正文找 "$28 Group Discount" / "$30 Concession" / "$35 Standard" /
  "$100 per participant" 等 pattern —— 锚定 tier 词汇（Standard、
  Concession、Member、Adult、Child、per-participant / -pax / -adult /
  -child / -person / -head / -group / -ticket），让无关的 `$5 off`
  优惠或 `$50 minimum` 备注不会污染价格。
- **占位区间。** 许多事件 JSON-LD 是年度长范围（"ongoing"）。Audit 技能
  检测 `endDate − startDate ≥ 365d` 并标 `unverifiable` 而不是
  `wrong_date`。

#### sentosa / esplanade / nlb / activesg

- 标准 JSON-LD 或 API 驱动的源。很少出问题；几乎没有 open 的 audit
  issue。
- nlb：form-encoded POST API；给规范的 `eventStartDate` + `eventCharges`。
- esplanade：每个详情页有 Event JSON-LD，按需通过 STB 的 `ctaUrl`
  allow-list 富化（当 STB 卡片指向这里）。

#### nparks

- **Form-encoded 分页 POST。** 必需 `X-SF-ANTIFORGERY-REQUEST: 1` header。
- **仅卡片层** —— 无详情页富化。日期 + 时间都来自 `event-card-particular`
  块。
- **`parseTime` clamp。** NParks 列表偶尔暴露畸形时间如 `30:00PM`。
  Postgres 拒绝 `T30:00:00`；scraper clamp 到 `[0, 23]`。
- **`extractNparksCostPrice`** 读第一个 `event-card-type-cost` pill ——
  在 `normalizeEventType` 剥离前保留 `$55.05` 这类数额。

#### sportshub

- **卡片文本 + JSON-LD 详情。** 卡片给日期 + 场地；`parseDateString`
  处理 "31 Jan 2026 - 2 Feb 2026" / "4 Apr 2026" 格式。
- **价格 AND 时间都做详情页富化。** 卡片日期为 midnight UTC（即无时间）
  时按顺序 4 个策略：JSON-LD → 日运营时间 → "held/scheduled at Xpm" →
  "Show Time: 7.30PM"。
- **`extractKallangPrice`** 锚定字面 "Price" 标签 —— 忽略正文 $10 数额
  （那是 Stadium 标准的不退款手续费，不是票价）。

#### mandai

- **`lib/handlers/` 下三个专用 handler**：
  - `mandai-filter.ts` —— 在插入前丢弃非事件卡片（PDF、场地租赁、外部
    品牌页面）
  - `mandai.ts:parseMandaiDateLabels` —— SGT 单日 / 范围 / 离散 `&` /
    Daily 形式，存 `raw_date_text` 供 reprocess
  - `mandai-price.ts` —— 从 description 提取 $ 数额和 free-admission
    关键词，跳过 fee-context 短语
- **`is_recurring`** 用于 Mandai 的 daily/weekly 设施；occurrence 生成
  ~30 天前向窗口。

#### meetup

- **gql2 GraphQL 端点，非 HTML。** `recommendedEvents` query 按
  lat/lon/city/country 过滤到新加坡。
- **在线事件时区检测。** gql2 不论实际宿主时区都标 `+08:00`。
  `enrichOnlineEventTimezones` 重新取 `eventType ∈ {ONLINE, VIRTUAL}`
  事件的详情页，解析 schema.org Event JSON-LD，当 JSON-LD 与 gql2 差
  > 30 min（DST 容忍）时 override `start_time` / `end_time`。每次跑
  上限 50、10s 超时。
- **Cloudflare 403/503 是永久。** 同台机器重试总会失败。Audit 技能把
  这些标 `permanently_unverifiable`。
- **按事件 description 价格提取。** `lib/handlers/meetup-price.ts` 读
  `feeSettings` + JSON-LD offers + description 文本。
- **ToS §5.4 注意。** Meetup 禁止商业抓取；用每天 1 次的频率减小量。

## 辅助系统

### 本地审计 pipeline（`/sg-today-event-audit` 的 Phase 1）

- **入口：** `apps/scraper/scripts/audit-local.sh`
- **作用：** 启动 Docker 隔离的 Supabase，从生产复制 `date_format_rules`，
  对本地 DB 跑完整抓取 pipeline，把事件快照到 `tmp/audit.db`，dump
  recurring + occurrence 旁路文件，然后拆除（或 `--keep`）。
- **不变量：** 零生产写入；可复现的基线（默认 `SKIP_DEEPSEEK=1`）；
  branch-aware（audit 跑当前 checkout 的分支）。
- **Override：** `--with-deepseek` 导出 `SKIP_DEEPSEEK=0` 让 DeepSeek 跑；
  `audit.ts` 在每个终止路径调 `dumpStats(tmp/deepseek-stats.json)`，
  audit 技能的 Phase 5 渲染报告 "DeepSeek Calls" 段落，含总数 + 按源
  日期 + 分类 batches/events + 按源价格。
- **限流继承。** `audit-local.sh --with-deepseek` 继承生产的
  `DEEPSEEK_MIN_INTERVAL_MS=1000` 默认值，audit 跟生产一样节奏跑
  DeepSeek。每次跑可 override：
  `DEEPSEEK_MIN_INTERVAL_MS=300 audit-local.sh --with-deepseek`
  （加快 turnaround，接受更高的 429 风险）。
- **源过滤：** `--source mandai,nparks` 用于 ~3 分钟单源烟雾测试。
- **输出：** 技能 Phase 5 跑完后产生 `docs/audits/event/YYYY-MM-DD.md`。

### 社交媒体 post 生成器

- **技能：** `/sg-today-rednote`、`/sg-today-instagram`
- **CLI：** `cd apps/scraper && pnpm generate:social --
  --platform <rednote|instagram> --theme <theme> [--batch] [--max-events N]`
- **输出：** `apps/scraper/output/social/{date}/{platform}/{theme}/`
  下含 cover.png、event-*.png、cta.png、post.json
- **依赖：** `sharp`（图片合成）、`@napi-rs/canvas`（文字）、Anthropic
  Claude API（caption 生成）。
- **无 DB 写入。** 纯读取侧；可放心迭代，无 rate-limit 顾虑。

### Admin UI

- **`/admin/scrapers`** —— 查看每个源的 last-run 时间戳 + 手动触发。
- **`/admin/rules`** —— `date_format_rules` 浏览器：
  - Header 显示拆分计数（active / inactive / pending review）
  - 状态过滤（All / Active only / Inactive only）
  - 自动生成 inactive 规则带琥珀色 "needs review" 徽章
- **`/admin/category-keywords`** —— `category_keywords` 浏览器。形态同
  `/admin/rules` —— 拆分计数、状态过滤、"needs review" 徽章。每行还
  显示 `source_event_count`（多少 DeepSeek 修正支撑该规则）和
  `last_used_at` telemetry。
- **`/admin/price-patterns`** —— `price_patterns` 浏览器。形态相同 ——
  拆分计数、状态过滤、"needs review" 徽章、`match_count` 和
  `last_matched_at` 按行 telemetry。
- **`/admin/review`** —— 标 `needs_review` 的事件。Admin 升级到
  `confirmed` 或手动修复。

## 添加新源

1. 创建 `apps/scraper/src/sources/<source>.ts`。导出 async
   `scrape<Source>(): Promise<{found, created, updated}>`。
2. 内部 fetch 列表端点，把每条规整为 `EventInsert`，最后调
   `upsertEvents(inserts)`。
3. **`EventInsert` 必填字段：** `title`、`start_time`、`is_free`、
   `category`（从 `categorizeEvent()` 来）、`is_sold_out`、`source`、
   `source_id`。`source_id` **必须**在源内唯一。
4. 如日期解析非琐碎，在 `lib/handlers/<source>.ts` 写 handler，让
   date-handler chain 通过 `registerHandler`（或 `lib/date-handler.ts:sourceHandlers`
   静态 map）发现它。
5. 每条 insert 都设 `raw_date_text`，pipeline 失败时 DeepSeek 才能看到
   原始格式。
6. 接入 `index.ts`（`runFastScrapers` 或 `runSlowScrapers`）。
7. **必需测试：**
   - Happy-path 抓取（mock fetch → 断言 insert shape）
   - 分页 / 去重
   - 日期解析边界情况
   - 空 / 错误响应
   - Inline-autofix 覆盖：若 scraper import `applyDateAutoFix` /
     `applyPriceAutoFix`，mock `lib/inline-autofix.js` 并断言 helper
     在日期 / 价格 pipeline 失败时**会**被调用，happy path 时**不**
     被调用（参考 `tests/sources/onepa.test.ts` 和
     `tests/sources/sistic.test.ts`）。
8. 如有新约定，更新 CLAUDE.md → "Code Conventions" 段落。

## 调试 wrong-date 事件

1. 在 audit 报告中（或在 DB 按 source + title）找出该 row。
2. 检查 `raw_date_text` —— scraper 看到的是什么格式？
3. 检查 `review_status`。`null` 意味着该源主要日期 pipeline 成功（无需
   DeepSeek），或 `applyDateAutoFix` 因无 `raw_date_text` 短路。
   `auto_resolved` 意味着 inline DeepSeek（`applyDateAutoFix` 用于
   gbtb/nparks/sportshub/onepa/sistic，eventbrite 用按源路径）解决了
   日期。`needs_review` 意味着 DeepSeek 答了但置信度不够 —— admin 需要
   查看。`confirmed` 是 admin 验证过的。
4. 手动跑 autofix：
   ```bash
   cd apps/scraper
   pnpm tsx -e 'import { processAutoFix } from "./src/lib/auto-fix.js";
                console.log(await processAutoFix("sistic", "Sun, 5 Apr 2026, 2pm"))'
   ```
5. 若 `confidence < 70`，格式确实有歧义。考虑加一个按源 handler。
6. 若 `confidence ≥ 70` 但 `is_active=false`，规则在 pending-review 桶；
   去 `/admin/rules` promote。
7. 若问题在输入门控（DeepSeek 永远看不到该事件），核对 scraper 的
   risk-tag wiring 是否匹配实际失败模式。

## 相关文档

- `CLAUDE.md` → "Architecture" / "Code Conventions" / "Date/Time
  Extraction (Self-Healing System)" / "Local audit (shadow Supabase)"
- `docs/data-quality-rules.md` —— verdict 定义
- `docs/legal-compliance-audit.md` —— 按源 ToS / robots.txt 状态
  （Reddit 当前依此审计禁用）
- `docs/audits/event/YYYY-MM-DD.md` —— 历史 audit 报告
- `.agents/skills/sg-today/sg-today-event-audit/SKILL.md` —— audit
  技能调用契约
