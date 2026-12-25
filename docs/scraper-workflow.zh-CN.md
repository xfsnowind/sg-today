# 爬虫工作流

> **相关文档：** `data-pipeline.md`（学习规则安全、DeepSeek 成本模型、数据库/缓存不变量、环境变量）、
> `web-architecture.md`（Next.js 应用）、`deployment-and-ops.md`（CI、定时任务、本地审计）。
> `CLAUDE.md` 是摘要索引。


## 1. 总览

### 1.1 全景图

```
                       调度层 (§2.1)
                       GitHub Actions cron — scrape / dedup
                                │
       ┌────────────────────────┴────────────────────────┐
       ▼                                                 ▼
   scrape 组                                        跨源去重
   (15 个源, ×1/天)                                  (§2.9, ×1/天)
       │                                                 │
       │             抓取流水线 (§2.2)                    │
       │   fetch → parse → enrich → inline autofix       │
       │           → upsertEvents → 重新分类              │
       │                                                 │
       │   ─── 流水线内部，四个解析器 ───                  │
       │   日期解析        (§2.3)                         │
       │   价格解析        (§2.4)                         │
       │   分类标注        (§2.5)                         │
       │   会话展开        (§2.6)                         │
       │                                                 │
       │   ─── 共享安全网 ───                              │
       │   LLM 兜底        (§2.7) ← DeepSeek              │
       │   规则学习        (§2.8) ← 持久化学到的规则       │
       │                                                 │
       ▼                        ▼                        │
       └─── 运行报告 (§2.10) — 一封摘要邮件 ───────────────┘
                                  + 重置 stats
                                                         │
                                                         ▼
                              Supabase: events / event_occurrences
                                      + 学到的规则表
                                                         │
                                                         ▼
                              Cloudflare Pages → SSG 刷新
```

**一句话：** 每次 cron 触发抓取一组源，每条 item 走过四个解析器
（date / price / category / occurrence），任何解析器漏掉就调用 LLM
兜底，把 LLM 的高置信回答持久化成可复用的规则让下次 scrape 不必再问，
upsert 到 Supabase，发运行报告，触发 Pages 重部署。

### 1.2 模块索引

| 模块 | 职责 | 章节 |
|------|------|------|
| **调度层** | 把 cron 触发（或手动）翻译成"跑这一组 scraper，然后发报告" | §2.1 |
| **抓取流水线** | 单源：fetch 列表 → 标准化 → enrich → upsert | §2.2 |
| **日期解析** | 把 `raw_date_text`（或 API 字段）转成 ISO `start_time` / `end_time` | §2.3 |
| **价格解析** | 设置 `price_min` / `price_max` / `currency` / `is_free` | §2.4 |
| **分类标注** | 用 DB 规则 + 关键词回退分配分类标签 | §2.5 |
| **会话展开** | 给 `is_recurring=true` 事件每个 session 物化一行 | §2.6 |
| **LLM 兜底** | 任何解析器漏掉时内联调 DeepSeek；带限流、dedup、计数；日期 + 分类的跨 cron 答案缓存把历史回答 memoize 起来，下次 scrape 跳过 HTTP 调用 | §2.7 |
| **规则学习** | 把 LLM 的高置信回答持久化到 DB 规则表（`date_format_rules` / `price_patterns` / `category_keywords`），下次 scrape 主路径直接命中，无需 DeepSeek | §2.8 |
| **跨源去重** | 跨源折叠 `(title, venue, day)` 重复 | §2.9 |
| **运行报告** | 每次 scrape 一封摘要邮件 —— 修正 + DeepSeek 调用 + 规则保存失败 | §2.10 |
| **运营后台** | Admin 页面 —— 待审队列 + 规则浏览器 + 单源手动触发 | §2.11 |
| **影子环境审计** | 在隔离的本地 Supabase 上跑完整流水线做准确度测量 | §2.12 |

### 1.3 关键事实

| 维度 | 取值 |
|------|------|
| 活跃源数 | 15 |
| 任意时刻活跃事件 | ~1,200 条，分布在 8 个分类 |
| 运行环境 | `.github/workflows/scraper.yml`，每天由 Cloudflare worker `workers/scraper-trigger` dispatch 触发（workflow 自己的 cron 只是带守卫的后备） |
| 本地一次性运行 | `pnpm --filter @sg-today/scraper start:local`（即 `--mode` 不传 → scrape → dedup） |
| 单个源 | `cd apps/scraper && pnpm tsx src/sources/<source>.ts` |
| DB 输出 | `events` + `event_occurrences`（recurring 会话） |
| 学习规则输出 | `date_format_rules`, `price_patterns`, `category_keywords` |
| LLM 答案缓存 | `deepseek_date_cache`, `deepseek_category_cache` |
| 配置 | `.env`（生产）, `.env.audit`（本地审计） |

> **停用一个源。** 完全抓不到的源要从 `ALL_SOURCES` 移除，并在 `SCHEDULES` 中标记
> `group: "disabled"`，写明原因，供 /admin/scrapers 显示。它**不能**放进
> `KNOWN_EMPTY_SOURCES`：那个集合是给我们仍在请求的源用的，它的守卫测试会把活跃的
> 403 挡在外面。heritage.sg 的两个源自 2026-08-26 起就是这样停用的，因为该网站对数据
> 中心 IP 返回 HTTP 403。它们已于 2026-12-25 删除，同时删除的还有因内容质量而停用的
> reddit。它们已入库的活动留在数据库里。其中只有两个还没结束，年份是错的，由
> `supabase/maintenance/20261225-heritage-fest-wrong-year.sql` 下架。


### 1.4 Cron 调度

GitHub Actions workflow（`.github/workflows/scraper.yml`）每天跑**一次**——
2026-12-08 起由 Cloudflare worker `workers/scraper-trigger` 触发，而不是它自己的
cron（见表格下方的说明）。
它调用 scraper 时带 `--mode all`；`apps/scraper/src/index.ts` 路由到
`lib/run/run-daily.ts` 里的 `runScrapeThenDedup` 时序器，两步在同一进程内跑完。

| SGT (Asia/Singapore) | UTC | `--mode` | 跑什么 | 源 |
|----------------------|-----|----------|--------|-----|
| `03:00` | `0 19 * * *` | `all` | `runScrapers()` → `runDedup()` | eventbrite, sistic, onepa, luma, visitsg, gbtb, natgallery, sentosa, nparks, sportshub, esplanade, nlb, mandai, activesg, meetup；随后跨源 `(title, venue, day)` 折叠 |

> **2026-12-08：触发移出了 Actions。** 此前一周，Actions 每天都把
> `0 19 * * *` 的 schedule 推迟 5–20 小时才启动，并在 12-03 和 12-08 直接丢掉；
> 12-08 当天一个源都没抓，digest 没发，也没有任何东西报告这件事。现在由
> Cloudflare worker `workers/scraper-trigger` 在 03:00 SGT dispatch 这个
> workflow，05:00 SGT 再查一次 —— 没有运行就重新 dispatch 并发邮件；只有后备
> schedule 的运行、没有 dispatch 的运行，也发邮件，因为说明 worker 自己的
> dispatch 坏了。workflow
> 保留 `41 19 * * *`（03:41 SGT）作为后备，它的 `guard` job 发现当天已有运行就
> 跳过抓取（`scripts/scraper-run-guard.mjs`）。详见
> `docs/deployment-and-ops.md` → Scraper。

> **节奏的来历。** 抓取器历史上分成 `fast` 组（eventbrite / sistic /
> onepa / luma）和 `slow` 组（其余），原因是 `fast` 一天跑两次
> （00:00 + 12:00 SGT）而 `slow` 只跑一次。后来废掉了 12:00 那次
> —— 一天一次足够覆盖列表更新节奏，且大致把 DeepSeek 与 Supabase
> 的写入流量减半 —— 于此剩下两个一天一次的组，再无分开的理由。
> 2026-08-15 合并成一个 `scrape` 组，随后整对又提前一小时挪到
> 03:00 / 04:00 SGT。
>
> **2026-08-28：dedup 独立的 04:00 slot 也一并合并进来。** 它当初保留自己的
> cron，一是必须跑在所有源之后，二是独立 job 给了它一个独立失败域。第一个理由
> 依然成立；第二个搬进了代码。真正击穿这个设计的是它底下的假设：Actions
> **不保证准时**。当天 GitHub 把 19:00 UTC 的 scrape 触发推迟了 **7 小时 26
> 分**（02:26 UTC 启动 = 10:26 SGT），然后**丢弃了 20:00 UTC 的 dedup 触发**
> —— 积压的 schedule 事件会被丢掉 —— 于是 dedup 完全没跑，digest 里也没有任何
> 提示。改成进程内顺序执行后，顺序变成结构性保证，也消除了反向竞态。
> `lib/run/run-daily.ts` 在 scrape 抛异常时仍会跑 dedup，并以退出码 1 让 job 变红
> （`tests/run-daily.test.ts`）。顺带省掉一个 job 的 checkout + `pnpm install`。
>
> 所有这些合并都**没有**改变一件事：**meetup 保持一天一次**，理由见
> `docs/legal-compliance-audit.md`（ToS §5.4 禁止商业抓取，
> robots.txt 屏蔽 `/gql*`）—— 如果哪天提高这个组的频率，必须把
> meetup 拆回独立的低频 slot，而不是让它跟着一起提。
>
> 旧的 `fast`/`slow` 命名当时也已经和现实反过来了。生产实测：4 个源的
> "fast" 组要 5–7 分钟（eventbrite 的逐事件 detail 抓取 + sistic/onepa
> 的 inline DeepSeek），13 个源的 "slow" 组只要 2–3.5 分钟。

手动触发：GitHub UI → Actions → Scraper → Run workflow。`step` 输入有
三个选项：`all`（默认，也是 trigger worker 实际 dispatch 的 —— scrape → dedup 在同一
进程内顺序跑）、`scrape`、`dedup`。后两个单步选项保留供手动使用，
例如单独重跑一次 dedup。`--mode fast` 与 `--mode slow` 仍作为 `scrape` 的废弃别名被
接受（打 warning 后继续跑），这样过期的书签或 dispatch 选项不会以
退出码 1 失败、被误读成抓取器坏了。

> **注意。** `apps/scraper/src/index.ts` 也有一个 `--cron` 模式，使用
> `node-cron` —— 这条路径让长驻进程自带内部调度。生产不用这个；
> 调度发生在 Cloudflare trigger worker，由它 dispatch GitHub Actions workflow。`--cron` 仅适用于本地长驻进程。
> 它启动时跑一次，之后每天 03:00 SGT 再跑。上一轮还没跑完时到点的那一次会被跳过，
> 并以 error 级别记录（`lib/run/run-daily.ts` 的 `startDailyCron`，#90）。
> 若到第二天的 tick 上一轮仍未结束，就视为卡死：以 error 级别记录后进程 exit 1，
> 重启后从一次全新的运行开始。

### 1.5 运行节奏总结

- **生产每天一封摘要邮件**，由 03:00 SGT 的 scrape 发出。它之后的
  dedup 步骤不发邮件。手动跑一次 `all` 或 `scrape` 就多一封。
  细节见 §2.10 运行报告。
- **没有 post-scrape cron。** 日期 / 价格 / 分类 / occurrence 兜底
  全部在抓取期间内联运行（§2.7 LLM 兜底）。
- **DeepSeek 调用随时间衰减。** 跨 cron 答案缓存（日期 + 分类，
  §2.7）把高置信 LLM 回答 memoize 起来；首次 scrape 触发 DeepSeek
  的事件，下次扫到相同输入会从缓存命中。摘要邮件按源展示
  cache-hit 计数，运维实时看到衰减情况。

---

## 2. 子模块

### 2.1 调度层 —— 入口与编排

**职责。** 把 CLI 调用翻译成"按这个顺序跑这些 scraper，然后发摘要"。

**文件。**
- `apps/scraper/src/index.ts` —— argv 解析；分发到下列之一：
  `--source <name>`（单源，跳过后置步骤）、`--mode all|scrape|dedup`
  （GitHub Actions 跑 `all`，也就是 scrape → dedup；另外两个只跑一步；`fast`/`slow` 仍作为
  `scrape` 的废弃别名被接受）。`--mode` 的解析放在
  `lib/run/parse-step-mode.ts` 里，是个纯函数 —— index.ts 本身没法被测试
  导入（它顶层会初始化 Supabase 并注册 `cron.schedule`），否则别名
  行为将完全没有覆盖。此外还有 `--cron`（自带 `node-cron` 的长驻
  模式）、默认 `once`（scrape → dedup，`start:local` 用）。
- `apps/scraper/src/lib/run/orchestrator.ts` —— `runScrapers()`，以及它
  交给 `runSources()`（`lib/run/run-sources.ts`）的 `ALL_SOURCES` 清单。
  一次运行从头到尾都在 `runSources()` 这一个函数里，每个进程内存储何时
  清空也由它决定。顺序：
  1. 清空只服务上一次运行的东西：DeepSeek 调用 dedup map
     （`clearScrapeSessionDedup()`，收尾 R7）、occurrence 回退计数器、
     三张学习规则表的缓存。
  2. `Promise.allSettled(...)` 跑每个 `runScraper(name, fn)`。
  3. `runPostScrape()`（`lib/run/post-scrape.ts`）—— 先
     `purgePastEventbriteEvents()`，再
     `pruneCancelledEventbriteEvents()`：Eventbrite ToS §3.1 +
     404 URL 软取消。每次 scrape 跑一次，且在 digest 之前，这样它的
     计数能进邮件（`No action needed`），删除、读取或取消写入失败时
     进 `Needs action`（#116）。
  4. `category-fix-buffer.ts` 的 `flushAll()` —— 把残余的可疑分类
     事件（< 20 一批的尾巴）排到 DeepSeek；buffer 协议见
     §2.5 分类标注。
  5. 把各失败存储和 autofix 存储清空，收成一个 `RunSignals` 值，再
     `sendScrapeDigest(buildScrapeDigest(...), ...)` —— 发邮件
     （§2.10 运行报告）+ `resetStats()` 清 DeepSeek 计数。每次 scrape
     一封邮件，且其 DeepSeek 统计现在覆盖整轮，而不是被
     `resetStats()` 切成两个半视图。

  `--source` 和 `src/audit.ts` 调 `runSources()` 时传 `report: null`，
  只剩第 2 步：不清空任何存储，不清理，也不发送。`--source` 还会让各源
  逐个跑（`inTurn`）。新增存储要在 `run-sources.ts` 里写上它那一行：
  某个文件有模块级状态而 `run-sources.ts` 没有导入它时，
  `tests/lib/run-lifecycle.test.ts` 会失败。

  `ALL_SOURCES` 被导出，好让 `lib/run/scraper-schedule.ts`（/admin/scrapers
  背后的清单）和 `src/audit.ts` 都从它读，而不是各自重列一遍源。三者
  此前已经飘了：schedule 清单缺 luma / heritage-museum / heritage-fest，
  所以 admin 页面把 17 个源报成 14 个；而 `audit.ts` 把 meetup 放在它的
  `fast` 组里，生产却在 `slow` 组抓。有测试把 schedule 清单钉在
  `ALL_SOURCES` 上。
- `apps/scraper/src/runner.ts` —— `runScraper(name, fn)` 包装器：
  打日志、记录到 `scraper_runs` 表、吞掉单源错误，其他源照样跑。

**不变量。**
- 每次 scrape 都会清空进程内的存储（见上面第 1 步和第 5 步），所以一封
  摘要邮件报告的就是它自己那次 scrape。例外是在发邮件之前抛错的
  scrape：它发现的东西会出现在同一进程的下一封里。
- 用 `Promise.allSettled` 而不是 `Promise.all` —— 单个源失败不能
  中止其他源。
- 即使有 scraper 报错也照样发摘要；`runScraper` 把失败记录到
  `scraper_runs`。

### 2.2 抓取流水线 —— fetch / enrich / upsert

**职责。** 对一个源，抓取列表、把每条 item 标准化成 `ScraperEvent`、
有需要就用 detail 页 enrich，最后写库。

**通用结构。** `apps/scraper/src/sources/<source>.ts` 下每个源都
导出 `scrape<Source>`，由 `defineSource`（`lib/run/source-run.ts`）用源的
key、`listing`（`"complete"` 或 `"partial"`）和它的 `collect` 函数生成。
`collect` 负责 A 到 C，返回活动；D 到 F 每个源都一样，由 `defineSource`
执行，并返回 `{ found, created, updated }`：

```
A. 抓取列表                       → 标准化卡片 → ScraperEvent[]
B. detail 页 enrichment          → 就地修改 inserts
C. 单源 inline autofix            → 主路径漏掉的行调用
                                   applyDateAutoFix / applyPriceAutoFix
D. upsertEvents(events)          → DB 写入 + 重新分类 +
                                   applyOccurrenceAutoFix +
                                   buffer 可疑分类
E. persistPendingOccurrences     → 已写入的行的场次
F. reportAbandonedRows           → 只对 complete 的列表：列表不再提到的
                                   active 行
```

**EventInsert**（`packages/types/src/event.ts`）—— DB 写入契约；
必填字段：`title`, `start_time`, `is_free`, `category`, `source`,
`source_id`（在源内唯一）。只要有 `raw_date_text` 就一定要赋值 ——
它就是日期管线漏掉时 DeepSeek 看到的输入。

**ScraperEvent** —— 源构造的就是它：同样的字段，但不带 `category`
（由 `upsertEvents` 用 `categorizeEvent()` 填），另加 `_` 前缀的瞬态
字段（如 `_pendingOccurrences`、`_meetupOnline`、`_categoryHint`）。
`upsertEvents` 在写 DB 之前会剥掉这些瞬态字段。

**同一批里 `source_id` 重复。** `upsertEvents` 只写第一条，后面那条
丢掉，因为一个请求不能把同一行写两次。2026-12-23 之前丢掉时没有任何
提示，而且 `afterWrite` 仍然拿到两条，于是被丢掉那条的场次覆盖了留下
那条的场次（#451；mandai 的 id 是标题的 slug，"Rhino Discovery Booth"
带着别场的日期，最可能就是这个原因）。现在 `afterWrite` 只拿到真正写入的活动，每次
丢弃都打日志，写明来源和 id。标题、开始、结束或场次和留下那条不同的，
还会在 digest 的 Watch 下记一行（`kind: "unwritten"`），不升级标题。
内容相同的重复只打日志：meetup 翻页时几乎每天都会重复返回几条。

**后台确认过的活动。** 它的时间以运营者确认的为准（owner 2026-12-24 决定，
#401）。不管这次抓取读到什么、判定是什么（`needs_review` 也一样），
`upsertEvents` 都保留 `confirmed` 行里存的 `start_time`、`end_time` 和
`review_status`。标题、价格、图片、分类、售罄和取消照常跟着来源更新。
库里的场次也保留，除非这次读到的就是确认过的时间。所以来源真的改期时，
要运营者再确认一次，网站才会变。digest 会在 Watch 下说明，并写明已经持续
几天：列表上的日期文字和以前不同的，每个活动一行；文字没变但我们读出来的时间
不同，或者来源不给日期文字的，每个来源一行。这些都不升级标题。抓取读到的
时间和确认的一致后，那一行就消失；已经结束的活动没有这一行。规则在
`lib/store/confirmed-row.ts`。

库里的行在所有等 DeepSeek 的步骤之后才读，所以等待期间确认的活动也算已
确认。从读到写还剩几秒的间隙，因为 PostgREST 不能给 upsert 加条件。
在这几秒里确认的活动会退回 `needs_review`，并在 Watch 下记一行，请运营者
再确认一次：这时库里的时间已经是抓取写的，不能当成运营者确认过的。

**确认时场次怎么变。** 网站按场次列出重复活动，卡片和 JSON-LD 以
`schedule_pattern` 为准，所以两者都要和确认的时间一致
（`apps/web/lib/admin/confirmed-sessions.ts`）。只改几点开始或结束时，原来
在那个钟点的场次跟着改。换了开始日期时，去掉它之前的场次；那天没有场次时，
全部去掉。换了结束日期时，去掉它之后的场次。表单会先写明要去掉几场，
运营者同意这个数目之后才保存。每周规律换成新的钟点；星期几对不上，或者只有一部分场次
换了钟点时，规律去掉。
原样保存时间时，场次和它们的规律都不变；没有场次的活动，规律仍要和这个
时间一致。结束早于开始时，拒绝保存。

### 2.3 日期解析

**职责。** 把 `raw_date_text`（或结构化 API 字段）转换成 `start_time`
/ `end_time` 的 ISO 时间戳对。

**入口。** `lib/dates/date-handler.ts:extractDateTime(rawText, source)`
返回第一个成功的 `ScheduleResult`，或者 `null`。这里**不**调
DeepSeek；调用方决定要不要升级。

**分层调用链（按优先级）。**

| 层级 | 试什么 | 何时触发 |
|------|--------|----------|
| 0 | `parseISODateTime` —— 快速路径，处理 `YYYY-MM-DDTHH:MM` / `YYYY-MM-DD HH:MM` | 永远第一个 |
| 1 | `loadRules(source)` + `tryRules` —— 来自 `date_format_rules` 的 DB 规则（regex + JS 抽取逻辑） | 永远。读取失败时这条文本跳过规则层，并报进 digest（#134）。之后的文本会重读，每个源每次运行最多失败 `MAX_RULE_READS`（3）次，之后这次运行不再读取 |
| 2 | `parseMultiSessionNotes` —— recurring / 多会话 / 分组日期 | 当 `rawText` 已含明确日历日期时跳过 —— 让源 handler 自己处理 |
| 3 | `lib/handlers/{source}.ts` 单源 handler | 当源注册了 handler。handler 抛错时打日志，并作为解析器结构问题报进 digest，每个源一行、带次数，文本继续交给 Layer 3.5（#292）。handler 模块 import 失败时，每次运行只报一次、单独一行，这次运行不再 import |
| 3.5 | `parseMultiSessionNotes` 重试 —— 仅针对源 handler 没解出的明确日期文本 | 当 Layer 2 因明确日期被跳过 AND Layer 3 返回 `null` |
| — | 返回 `null` | 所有层都漏掉 —— 调用方决定要不要升级到 DeepSeek |

返回 `null` 是解锁 DeepSeek 的闸门（见 §2.7）。

**日历上不存在的日子不是日期（#269、#594、#598）。** `parseEventDateExplicit`、
`parseMultiSessionNotes`、`parseOccurrenceText`、visitsg 的卡片日期，以及 mandai、
gbtb、nparks、sistic、esplanade、sentosa 和 sportshub 卡片的日期解析，对平年的 29 Feb、31 Apr、
大于 12 的月份一律返回 `null`（`date-utils.ts:ymdIfReal`）。
原来两种构造方式各错各的：手拼字符串会留下 `2027-02-29`，而
`event_occurrences.date` 是 DATE 列、根本不接受它 —— 一个这样的场次会让整个活动的
场次集合全部写不进去；`Date.UTC` 则一声不吭地顺延，把它变成 1 Mar，把 visitsg 的
`15-04-2026`（一张 DD-MM-YYYY 卡片恰好符合 MM-DD-YYYY 正则）变成 2027 年 3 月 4 日。
同一段文本里的其他场次保留，被丢掉的那天在 digest 的 Watch 里列出
（`"29 Feb 2027" is not on the calendar`）。如果它是 `event_date` 的**第一天**，
这段文本就不给出日期，以 listing 自己的日期为准。唯一的日子被丢掉的那一行也不是
每周规律："Saturday (31 Apr) : 11AM" 不是每周六。

范围的**最后一天**不存在时，取那个月的最后一天（`rangeEndOrReport`，ISO 文本用
`isoEndOrReport`）："1 Mar - 31 Apr 2027" 到 30 Apr 结束，因为没有结束日的话，
跨几个月的活动只在第一天出现在网站上。"32 Jun" 哪个月都没有，仍算读不出，整个范围
也读不出。范围的**第一天**不存在时，整个范围都不读：它的最后一天不是开始日。gbtb 和
nparks 的 handler 用 `NO_DATE`（一个什么都没有的结果）表达这一点。返回 `null` 的话，
Layer 3.5 会把 "Wed, 31 Feb 2027 09:00AM" 读成每周三，把这种范围的最后一天读成开始日。

**范围只写一次年份（#599）。** `schedule-parser.ts` 的 `readRange` 读 gbtb 和 mandai 的
"28 Dec - 3 Jan 2027"：第一天取最后一天的年份，如果因此排到最后一天之后，就取前一年
（`yearOfFirstDay`，sistic 也用它）。以前直接取最后一天的年份，活动在结束之后将近一年
才开始。到目前为止，两个网站的这类标签都写了两个年份。这条规则不看星期，和
`yearBesideDay` 不同：gbtb 会把星期写错（"Sat, 26 Dec - Sun, 27 Dec 2027" 写的是
2026 年的星期）。

**整段文本只有日程时，用它自己写的日期（#265、#420、#426）。**
`parseMultiSessionNotes` 会把 "Sun, 05 Apr & 26 Apr: 2PM" 读成每周日，把
"19 Dec 2026 - 31 Jan 2027, 10am - 6pm" 读成最后一天。当**整段**文本符合 §2.6 的
语法时，它写的日期取代这个读法：列表取下一场，区间取第一天到最后一天。多一个词
（`closed`、`from`）就可能改变意思，所以这样的文本保留原来的读法。可能有两种意思的
也保留：星期和日期对不上；区间两头是同一个星期几，或只有一头写了星期（可能是每周一次的
课）；列表里有日期没写年份，而 `event_date` 和其他日期都定不下来
（"27 Dec 8pm, 10 Jan 2027 8pm"）。列表的月份可以写全称（"Fri, 02 April 2027 8PM -
9PM"）；原来的读法把第一场的 21:00 当成最后一天的结束时间（#834）。活动在最后一天的最后一场结束时
结束（#845）：以前写着 "2PM - 4PM & 6PM - 8PM" 的一天，下午 4 点就算结束了。只有星期和时间的文本，写到的每一天都算
（"Tue – Sun 10.30AM - 6PM"）。区间两头恰好是课程的两个上课日时
（"Tue, 5 Jan 2027 - Thu, 28 Jan 2027: 7pm - 9pm"，或周六到周日）也读成每天：文本里
没有东西能分开这两种意思，而 nparks 的多日卡片就是这样写的。Eventbrite 的描述不这样读
（见 eventbrite 一节）。

> **Layer 1 在 2026-08-10 之前一直是静默失效的。** `runExtractSandboxed` 把每个
> 学到的函数体包装成 `(function(text){BODY})(text)`，这只适用于**语句列表** ——
> 但 DeepSeek 绝大多数情况下存的是完整的函数表达式，而把它当语句嵌入会变成一个
> 匿名函数**声明**（`SyntaxError: Function statements require a function name`）。
> 箭头函数体更隐蔽也更糟：能解析、求值成一个函数值、然后被丢弃 → `undefined`。
> 244 条 active 生产规则的形状分布：`function(text){…}` 150 条、
> `function name(text){…}` 55 条、箭头 2 条、裸语句 37 条 ——
> 即 **244 条里 0 条能解析自己的 `example_input`**。
>
> 之所以没人发现，是因为 `tryRules` 里有一个裸 `catch { /* Skip broken rules */ }`
> 吞掉了全部 244 次失败：`/admin/rules` 显示「244 active」、每次 scrape 都为
> 「已学会」的格式重新付费给 DeepSeek、日期准确率仍是 94.6%（实际由 Layer 2/3
> 撑着），而且没有任何测试失败。现在失败经 `recordRuleFailure` 按规则各记一条，
> 每条规则每次运行只记一次日志。直到 #91（2026-12-20）之前没有任何代码读这个计数，
> digest 依然一字不提：现在 orchestrator 把它 drain（`drainRuleFailures()`）进健康
> 区块的 `⛔ Needs action` 档，每个源一行并写出规则名，邮件标题随之升级。验证器
> 还在评估的规则（`candidate`）只记日志不计数：它还不在 `date_format_rules` 里，
> 没有可停用的规则。注意「不匹配」以及
> 「能跑但没产出日期」**不算**失败 —— 把正常跳过也计入会淹没真实信号。
>
> 清理：`(source, regex_pattern)` 去重用的是 regex **字符串字面量**，所以等价的
> 不同拼写（`^…$` 锚点、`\s+` 与空格、多余括号）各插一行 —— 244 条规则实际只覆盖
> 约 45 种格式，esplanade 一种格式占了 **27 条**。其中 5 条把美式 `M/D` 读成
> `D/M`，而所有规则都是 `priority: 5`、`tryRules` 又是首个命中即返回，
> 于是哪条赢完全取决于行序（不确定）。见
> `supabase/maintenance/20260810-deactivate-redundant-date-rules.sql`。

**关键文件。**
- `lib/dates/date-handler.ts` —— 调用链分发器 + `scheduleToISO()`。
- `lib/rules/learned-rules.ts` —— 几张学习规则表共用的执行器、读表和保存前的检查
- `lib/rules/rule-engine.ts` —— `loadRules`（只缓存读取成功的结果）、`tryRules`、
  `saveRule`（Supabase 错时抛异常）。
- `lib/dates/schedule-parser.ts`、`lib/dates/date-utils.ts` —— 共享解析器。
- `lib/handlers/{source}.ts` —— 单源解析器。Layer 3 里有 gbtb、nparks、
  sistic 和 sportshub。mandai、sentosa 和 visitsg（`stb.ts`）的由各自的
  来源直接调用，不在链上。

### 2.4 价格解析

**职责。** 给每个事件设置 `price_min`、`price_max`、`currency`、
`is_free`。

**两类源。**

| 类别 | 源 | 价格抽取 |
|------|-----|----------|
| 硬编码抽取器 | gbtb, natgallery, nparks, onepa, sportshub, eventbrite, sistic, meetup, sentosa, esplanade, nlb, activesg | 单源代码路径；形式各异（API 字段、JSON-LD `offers`、抓取的散文、内联 JSON） |
| Sticky-learning | visitsg, mandai | 先用 `price-runner.ts` 的 `tryPricePatterns(source, prose)` 试已学习的 regex；漏掉则把片段保存到 `events.raw_price_text` 让 `applyPriceAutoFix` 处理（§2.7 LLM 兜底 → §2.8 规则学习） |

**关键文件。**
- `lib/price/price-runner.ts` —— `loadPricePatterns`（带缓存）+
  `tryPricePatterns` + `savePricePattern`，sticky-learning 闭环。
  已学价格规则的 `extract_logic` 抛错时，走日期规则同一个
  `recordRuleFailure`，记为 `kind: "price"`（#130），进入 digest 的
  `⛔ Needs action` 档，写出规则名和 `/admin/price-patterns`。以前是裸
  `catch { return null }`，和「没有规则匹配」无法区分。
- `lib/price/price-prose.ts` —— `extractPriceProse` 从事件描述里抽 $/SGD/free
  片段。
- `lib/price/price-enrichment.ts` —— `enrichPriceFromProse`，visitsg 和 mandai
  的完整路径：片段、库里的询问状态、已学规则，最后才是 DeepSeek。
- `lib/price/price-auto-fix.ts` —— `processPriceAutoFix` 通过
  `callDeepSeekPrice` 调 DeepSeek；分级置信度阈值（RESOLVE=70 /
  ACTIVATE=80）决定是否持久化 `price_patterns` 行。

  **规则保存与价格可用性无关**（2026-08-11 修复）。它原本嵌在
  `if (confidence >= 70 && (usable || isFree))` 里面，而
  `usable = min != null && max != null`，所以单边答案会把一条好正则连同
  价格一起丢掉 —— 这就是 `price_patterns` 跑了几个月仍是 **0 行**的原因。
  重放真实调用：prose `"…all priced below S$15,000."` → confidence 90、
  `is_reusable: true`、`extracted { min: null, max: 15000 }`，还带一条有效的
  `priced_below_amount` 规则，全部被丢弃。一条正则的可复用性不取决于这个
  事件的价格是否完整；而规则一旦落地，`tryPricePatterns` 就会在 DeepSeek
  **之前**拦下这段 prose —— 这才是真正止损的机制。三道安全闸门完全不变：
  放宽「何时保存规则」绝不能放宽「接受什么规则」。

  **单边价格仍然故意不写入。** 两个真实生产片段写进去都会记成错误的门票价：
  `"priced below S$15,000"` 是**展品**售价，`"$10 minimum spend"` 是餐饮
  最低消费 —— 都不是门票。区分「门票价」和「无关金额」是与「提取数字」
  不同的问题，所以**不要**靠放宽 `usable` 来「修」这个。

  **已知后果：学到的单边规则仍然无法生效。**
  `price-runner.ts:parsePriceResult` 里有**第二处**同样的「必须双边」假设 ——
  `const min = typeof raw.min === "number" ? raw.min : NaN; if
  (!Number.isFinite(min) || !Number.isFinite(max)) return null`。
  2026-08-11 在生产上逐步追踪：`isRegexPatternSafe` ✅ →
  `safeRegexTest` ✅（正则确实匹配）→ 沙箱返回
  `{min: null, max: 15000, currency: "SGD", isFree: false}` ✅ →
  `parsePriceResult` 因为 `min` 是 null 把它丢掉。所以规则存下来了、匹配上了、
  算出了正确数字，最后被丢弃。这是**故意**不修的：放宽它会给那张卡片写入
  `price_max = 15000`，而 15,000 是**展品**售价。因此抑制重问靠的是
  `price_asked_at`，不是规则。（`runExtractSandboxed` 本身没问题 ——
  之前归因到 2026-08-10 那个「规则层已死」bug 是错的，那个 `SyntaxError`
  来自诊断脚本用了 `new Function` 而非真实沙箱。）

  **`events.price_asked_at` 记录「问过了」**（2026-08-11 新增）。
  `applyPriceAutoFix` 原本只在答案产出可用价格时才记录任何东西，而且在
  post-scrape cron 被删掉时就不再写 `raw_price_text` —— 于是低置信或单边
  的答案让事件逐字节不变，下次 scrape 再付一次钱。实测：同一张 visitsg
  卡片在**连续两次 slow run** 中都以 confidence 90 被回答（2,903 然后
  2,851 token），两次都什么都没留下。现在只要收到答案（无论是否采用，被截断或
  格式不对的也算，如 `"from 20"`，#674），
  戳和 snippet 都会写入（就地 mutate，由待执行的 `upsertEvents` 带上）。
  抑制是有期限的 —— `PRICE_ASK_TTL_DAYS` = 30，从本模块导出以便 scrape
  与 audit 两条路径共用同一个值 —— 因为场馆可能改价；snippet 变了会立即
  重问，无法解析的戳则被忽略而不是永久抑制。DeepSeek 被短路时
  （`SKIP_DEEPSEEK` / 无 API key）不写戳：什么都没学到，就不该抑制任何东西。

  **scraper 路径必须先从库里 HYDRATE 这个戳**（`lib/price/price-ask-state.ts`）
  —— 没有这一步整个修复是**空转**的，生产已经证明了。
  `enrichPriceFromProse`（`lib/price/price-enrichment.ts`）跑在
  **scraper 里、`upsertEvents` 之前**，处理的是刚从源网页构造出来的
  `ScraperEvent` 对象，所以那里的 `event.price_asked_at` **永远是
  undefined**，跳过逻辑根本不可能触发。戳确实写进了库、`price_patterns`
  也从 0 长到 2 行，但连续两次 slow run 仍然各付 2,293 token：写方向
  （对象 → `upsertEvents` → 库）是通的，读方向**压根不存在**。
  `applyDateAutoFix` 能用同样的模式，只因为它跑在 `upsertEvents`
  **内部**，那时已经读过已存的行。
  `hydratePriceAskState(source, events)` 每次 scrape 做**一次**批量读取
  （与那个查询同形状），不会覆盖本次运行已经推导出的 `raw_price_text`，
  失败只记日志 —— 丢掉抑制只是重问一次。

  为什么单元测试当时全绿：它们**手动**构造了带戳的事件，而那个状态生产
  根本produce不出来。现在 `tests/lib/price-enrich-hydrates.test.ts`
  断言的是**接线**（两个调用点都 import 了 hydrator，且在
  `applyPriceAutoFix` **之前**调用），因为某个调用点一旦不再 hydrate，
  抑制会静默失效且没有任何其他测试会红。已用真实生产行端到端验证：
  `before hydrate: undefined` → `after hydrate: 2026-08-11T07:28:17Z`
  → DeepSeek 调用 0 次。

  `runPriceFix` 也必须过滤它，而且要在**查询里**：那个 audit 期的修复器
  选的正是 `is_free=false AND price_min IS NULL AND raw_price_text IS NOT
  NULL` —— 在 snippet 被写回之后，这恰好就是刚被记为「无法解析」的那批。
  少了这个过滤，重付循环只是从 scrape 搬到了每次 audit。

  **部署顺序很关键**（在生产上实测过，不是推断）：upsert 或过滤条件里出现
  部署 schema 中不存在的列，会让**整个请求失败**而不是降级，而
  `upsertEvents` 遇到该错误会抛异常 —— 整批事件都写不进去。所以新列的
  migration 要先应用，引用它的代码才能参与 scrape。

  完整的 `deepseek_price_cache` 表（按 snippet 哈希做键、允许跨事件复用）
  写过又**回滚**了：10,732 个 active 事件里目前只有 2 个会走到这条路径，
  所以按 snippet 共享今天毫无收益。如果价格路径从 visitsg/mandai 扩展到
  另外八个仍用硬编码提取器的源，跨事件重复 prose 变得常见，那时再考虑。
- `lib/handlers/{source}-price.ts` —— 非平凡的单源价格解析器
  （mandai-price.ts、gbtb-price.ts、natgallery-ticket.ts、
  nparks-price.ts、sportshub-price.ts、meetup-price.ts）。

**Upsert 阶段的价格优先矫正。** DB 中非零 `price_min` 永远战胜
乐观的 `is_free=true` 标记 —— 见 `lib/store/upsert-plan.ts`。

**写明金额的捐款算收费**（#511，所有者 2026-12-24 的决定）。
"Donation of $300 per tree" 和 "Free admission. Donation of $10 welcome."
都是收费活动。`_price-base.ts` 的 `readDonation` 从标题和描述里读出金额，
源说免费的活动由 `upsertEvents` 把这个金额存成价格，所以对每个源都有效，
`categorizeEvent` 也不会把它放进 `free` 分类。"Donations are welcome" 没有
金额，不改变任何东西；献血也不算，别人捐的钱也不算："raised donations of
$4,000"、"the sponsor makes a donation of $5"、"$2 from every book sold"。
后面跟着 "for every participant" 的金额，只有写了 minimum、suggested 或
recommended 才算，否则分不清由谁付。源没有说免费的活动，不会把捐款金额当成票价。

### 2.5 分类标注

**职责。** 给每个事件分配一个或多个分类标签。

**`categorizeEvent()`，位于 `lib/category/categorize.ts`。** 多层匹配：

1. **Step 0（DB 规则）** —— 如果传入了 `learnedRules`（来自
   `lib/category/category-keyword-cache.ts` 加载的 `category_keywords`）且至少
   匹中一条规则,那这些分类就赢。后面的匹配块**整个跳过** —— 这就是
   让 DeepSeek 修正能在重算后存活下来的机制。读这张表失败不等于「没有
   规则」(#253):这一批事件不带这些规则分类,下一批重新读表,digest
   会写明这次读取失败。

   匹配要求关键词**每个 ASCII 字母数字边缘都有词边界**,读的是抓取到的
   标题和描述原文,只经过 `anchorText()`(折叠空白、转小写)——
   `extractCategoryKeyword` 和 `chooseAnchor` 截取 anchor 用的也是这个
   函数。第 2、3 步的误报短语删减和标点归一不作用于这里:#406 之前标题
   是两者处理完再读的,3,837 条规则里有 52 条(`"board games b.f.f."`、
   `"resistance band"`、`"spark!lab"`)匹配不上自己的标题。词边界和空白
   两处在 2026-08-10 修复:裸 `includes()` 让 `"chit"`(学自
   "Zone 7 Chit Chat")命中 29
   个事件、其中 24 个库里分类不同,`"wec"` 命中 193 / 165 —— 而由于
   Step 0 会短路,这些是**顶替**了本来正确的硬编码答案,不是附加标签。
   另外 anchor 做了空白归一化但 haystack 没做,导致 13 个标题含双空格
   的事件,其 anchor 匹配不上**自己的**标题,静默破坏了闭环的核心保证。
   CJK 关键词保留子串行为(那里不存在词边界),`"[limbang"` 这类标点
   边缘同理。

   loader 会**分页**(`db-max-rows` 把每个 PostgREST 响应钳在 1000):
   不分页的话,生产 1,445 条规则里有 445 条(30.8%)从未被加载 ——
   且集中在流量最大的源上 —— 所以 sticky 闭环对三分之一的规则早已静默
   失效。

   **命中遥测**(2026-08-11):`categorizeEvent` 在返回值的 `fired` 里
   给出每一个命中的 anchor(它仍是纯函数 —— 规则形状内联重声明正是
   为了不依赖 supabase),而 `upsertEvents`
   通过 `touchCategoryKeywords()` 每批一次写入 `last_used_at`。这一列
   从建表起就存在,`/admin/category-keywords` 也一直渲染 "last used …"
   一行,但**从来没有任何写入方**:生产 1,506 行全是 null,那一行一次
   都没显示过。它的意义不止于这个标签 —— "N 次 scrape 从未命中" 是淘汰
   anchor 唯一站得住脚的依据,因为标题匹配快照分不清「已死的一次性
   事件」和「当前只列了一场的系列活动」。best-effort:写入失败只记日志
   并吞掉,绝不让一次分类已提交的 scrape 失败。
2. **回退：** 词边界关键词 regex →
   `EXTRA_PATTERNS`（每个分类的复杂 regex）→
   `TITLE_ONLY_KEYWORDS`（`walk` / `run` / `sports` 这类通用词只匹配标题）→
   `FALSE_POSITIVE_PHRASES`（如 "storytime"、"cardio dance"；
   family 仍从未删减的文本里读 "storytime"，#348）→
   源感知默认值（gbtb/natgallery → arts；sistic/sportshub tour/live
   → music）→
   描述价格检测（`$XX` / `SGD XX` 阻止假 "free"）。
   收费的活动（`is_free: false`，或价格大于 0）不会进 `free`，不管关键词或学到的
   规则怎么说：一场 $12 的桌游夜曾因为 "complimentary welcome drink" 进了这个分类（#813）。
3. 文本规范化剥掉词内标点（`K!DZ` → `KDZ`）。`@` 和 HTML 实体隔开的是两个词，所以换成空格，
   `&rsquo;` 换成撇号（`Yoga@Bishan`、`Children&rsquo;s`）。邮箱地址里的 `@` 仍然剥掉（#468）。
4. 没匹中任何关键词的事件 → `["others"]`。

`upsertEvents` 用完整的价格上下文 **和** 学习到的规则给每个事件分类，
源自己不设 `category`。只有 sportshub 会设，用来挑出要读开售时间的事件。
源如果按自己的标签分类（CMS
标签、genre、pill 分类或活动类型），就把它放进 `_categoryHint` 交给
upsert，upsert 对 `${hint} ${title}` 分类。#86 之前它只读裸标题，
这类标签全部丢失：Kallang 的 `Sport` 标签从没到过 HSBC SVNS，
`Entertainment` 加场馆的规则也一行都没写进库。这条规则读的是描述末尾的场馆名，
所以 sportshub 截断长描述时会给它留出位置（#259）。单独的场馆名不算标签：
`Esplanade Theatre` 会命中 `theatre`，`Expression Workshop` 会命中
`workshop`，所以 esplanade 和 natgallery 不传提示。裸标题可疑、加了
提示后不可疑的行，仍然会读 `deepseek_category_cache`；命中时缓存答案
和提示算出的分类合并，不会被提示覆盖。

**Sticky-learning 闭环**（§2.7 LLM 兜底 → §2.8 规则学习）。
可疑分类（只剩 `"others"`、或者 sistic/sportshub 只剩 `["arts"]`）
会在 `upsertEvents` 期间被推到 `category-fix-buffer.ts` 的进程级
buffer。所有 source 跑完之后，`flushAll()` 把它排到
`lib/category/category-batch.ts:processBatch()`：

1. 按到达顺序 20 个一批(`chunkCategoryBatches()`,与
   `category-fix-buffer.ts` 共用)。批次里只要有一个事件需要 anchor 就
   问 anchor,一个都不需要时省略 anchor 任务。2026-11-14 之前这两种
   事件分成两条 lane 发送 —— 见下面的 anchor 成本说明。
2. 调 `callDeepSeekCategory()`（每批一次 HTTP）。
3. UPDATE `events.category[]`。
4. `buildKeywordRules()` 通过 `chooseAnchor()` 选定 anchor,写入
   `category_keywords`,让下次 scrape 的 Step 0 重现这次修正而不必再调
   DeepSeek。回答里带 `others` 时不存规则;已有的规则不会被覆盖,所以
   在后台关掉的规则保持关闭(#467)。**anchor 由 DeepSeek 自己给出**(2026-08-11):批量 prompt
   要求每个事件返回一个 `"anchor"` —— 标题中足以支撑该分类的最短短语,
   排除日期/场馆/人名,一次性事件返回 `null`。机械式
   `extractCategoryKeyword()`(剥 `@ Venue` / ` - Venue` / `(May 2026)`、
   小写化)仍然是回退方案和短标题的 anchor,但它
   无法判断**哪几个词**携带信号:在 1,506 条生产行上实测,671 条
   (44.6%) 有 6 个以上词 —— 基本就是整条标题 —— 且 945 个 anchor
   (73.2%) 只匹配一个事件,也就是对下次 scrape 毫无节省。

   **成本实测(真 API)—— 不是「每事件几个 token」。** 在 20 事件的批次上
   要 anchor 会多花 **+40% 总 token**,而 `completion_tokens_details` 显示
   其中约 95% 是**推理**而非输出:BASE 是
   `completion 4,054 = reasoning 3,238 + JSON ~478`,带 anchor 则是
   `8,234 = 7,264 + ~625`。anchor 字符串本身只有约 150 tok,其余全是模型
   在推敲哪些词可复用 —— 延迟也因此从 24s 涨到 36s。推理同样解释了为什么
   裸 baseline 会在 2,555–4,939 之间波动,所以这里的单轮对比都是噪声。

   **2026-11-14 之前为什么有两条 lane。** thinking 开启时这是**每次调用**的开销,所以
   混合批次即使只有一个事件需要 anchor,也要为全部 20 个付完整推理账 ——
   而 30 个生产批次里没有一个碰巧是同质的。在同一个 prompt 里只问一部分
   (`"只有这些 id 需要 anchor"`)实测**更贵**(+120%/+75% vs 全问的
   +53%/+88%),且 anchor 更少(12-13 vs 16-17):豁免名单本身又是一件要
   推理的事。只有**完全不提** anchor 的批次才能免掉这笔开销。所以
   `needsAnchorSuggestion()` 把机械 anchor 已经 ≤ `ANCHOR_WORD_LIMIT`(3)
   词的事件路由到 short lane,其 prompt **完全省略** anchor 任务**和**
   schema 字段(`learnAnchor` 默认 false)。581 个可疑生产事件中 27.7%
   符合。验证结果:short lane 批次比旧的「总是问」代码在同样 20 个事件上
   **省 26.6% / 46.7%**(reasoning 6,234 → 3,930、6,895 → 2,711)。把措辞
   写温和一点不是替代方案 —— 只要提到 anchor 就会触发推理。

   🚨 **2026-09-06 起被取代 —— 该批次已完全关闭 thinking。**
   以上全部描述的是 thinking 模式**开启**时的成本,而这个成本被证明
   追不上:单事件输出在 08-31 / 09-05 / 09-06 三天里从 ~727 → ~1,274 →
   ~1,382,**prompt 一个字没改**;而且从不提 anchor 的 plain lane 也
   同步上涨(292 → 663)并截断了一个 8 事件批次。推理预算是在
   `deepseek-v4-flash` 这个浮动标签背后由服务端调整的,所以任何按它
   校准的天花板都无法保持正确。

   因此该批次现在发送 `thinking: {type: "disabled"}`。用真实的
   `SYSTEM_PROMPT` 和生产的 `CATEGORY_IDS` 过滤实测:anchor lane
   **889 → 31** 输出/事件(−96.5%,10/10 有效),plain lane
   **394 → 19**(−95.2%,6/6 有效),两条 lane 均零非法类目、零非原文
   anchor,质量持平或更好。天花板降到**每事件 190(plain)/ 310
   (anchor)**(约实测的 10 倍)。

   这对上文的影响:「+40% / ~95% 是推理」这组数字和 ±40% 的 run 间波动
   都已成为**历史**,lane 间差距变为约 1.6 倍而非约 4.5 倍,
   每事件约 12 个 token。**所以 2026-11-14 取消了拆分**(仓库所有者决定):
   它只会增加调用次数,例如 14 个事件的批次旁边再发一个只有 1 个事件的
   批次。短 anchor 事件在混合批次里仍用机械 anchor,学到的规则不变。
   `reasoning_effort: "low"` 不是替代方案
   (DeepSeek 把 `low → low`,实测 699 输出/事件 vs 基线 700,且不能与
   关闭 thinking 同时使用)。`temperature: 0.1` 在 thinking 开启时是
   **无效**的,现在才开始真正生效。

   🚨 **date 路径按文本形态分流 thinking(2026-09-06)。** category 是整体关闭
   推理;date 不能,因为它其实是好几种任务。用真正会落到 DeepSeek 的输入实测
   ——把 `extractDateTime` 跑过全部 11,998 条带 `raw_date_text` 的行、只留下
   所有层都解析失败的那些——关闭推理在单日期上 12/12、普通区间上 12/12,但在
   逗号列表(`3, 9, 23 May`)上只有 8/12,列表+区间混合是 0/6。错误答案带着
   90-95 置信度,**高于 80 的应用门槛**,会被直接写库并把活动排到错误的日期。
   因此 `lib/deepseek/date-thinking-policy.ts` 按形态**逐个授予**便宜模式,任何无法识别
   的文本一律**保守回退**到开启;`occurrence` 和 `learn` 永远开启。当前语料
   95 次调用中分流为 52 便宜 / 43 开启。`reasoning_effort: "low"` 不是中间档
   —— DeepSeek 把 `low → low`,且不能与关闭 thinking 同时使用。

   `chooseAnchor()` **只在模型
   给的 anchor 确实是标题子串时才采用**(空白归一化 + 忽略大小写),
   否则回退到 `extractCategoryKeyword()`:把 `"Morning Exercise"` 改写成
   `"fitness class"` 这类同义转写在构造上就不可能命中 —— 和之前 inline
   date rule 训练在 prompt 而非触发文本上、6 条命中 0 条是同一类错误。
   因此坏 anchor 只损失可复用规则,绝不影响分类修正本身。注意无论
   anchor 质量如何,这都救不了 onepa 的新事件流:它 97.8% 的标题唯一
   (日期戳进标题),那需要给硬编码 `CATEGORY_KEYWORDS` 补活动类型词。
   `isUsableCategoryKeyword()`
   在写入端把关:没有分类信号的 anchor 直接不写(对
   `events.category` 的修正照旧生效)。拒绝纯数字串(`"2026"`、
   `"20260606"`)、可带年份的裸月份/星期词、只说明有人主办的词
   (`"presents"`:从一场夜店活动学来,把港口管理课判成了 `music`,#895)、
   以及纯 ASCII 且字母数字
   少于 4 个的 anchor(`"wec"`、`"m3"`、`"co"`)。生产 2026-08-10 有
   14 条这类行,造成 3,783 个 (规则, 事件) 错标 —— 仅 `"2026" → sports`
   一条就按标题命中 3,247 个事件。词边界救不了它(`"2026"` **本身**
   就是一个完整的词),所以必须在写入端拦。年份**出现在**更长 anchor
   里则保留(`"coldplay world tour 2026"`),短 CJK anchor 按码点计长
   所以 `"陪你看报纸"` 存活。

   如果 anchor 只是 onePA 活动的主办方,`buildKeywordRules()` 也不写规则
   (#796)。onePA 的标题多以主办方开头("Punggol Gems RN - Egg Boiling
   Activity"),把它学成规则,就会把一场活动的分类加到这个机构的所有
   活动上:`"nee soon" → workshops` 决定了 400 场已存的活动,卡拉 OK 因此
   丢掉了 `music`。主办方取自这场活动自己的描述末尾的括号,不需要维护
   名单。anchor 的每个词都要出现在这个名字里,可以是完整的词,也可以是
   首字母:`"bgrn"` 是 "Blangah Garden RN",`"bbz11"` 是 "Bukit Batok
   Zone 11 RN"。📍 这一行末尾的括号可能是房间("Zhenghua CC MPH
   (Level 2)"),所以括号不以 CC、RN、RC、NC 结尾时读整行。anchor 如果是
   在破折号处被截断的标签,也不写:"[Limbang - SMP] …" 截成 `"[limbang"`,
   而这场活动写的主办方是 Stagmont Park RN。认不出的有:机构下面的委员会
   (`"fernvale cc wec"`),以及活动里换了写法的主办方(`"hgrc"`)。运行日志
   会写出拒绝了几个、是哪些:`keyword(s) not saved, only the name of the
   organiser`。

   **后缀剥离要求破折号两侧有空白**(2026-08-11 修复)。原来是
   `/\s*[@—–\-—]\s*[^()]*$/u`,可选的 `\s*` 让它从**第一个**连字符一路砍
   到行尾,不管那个连字符是不是分隔符 —— 于是连字符复合词被砍断。在
   10,726 个 active 事件上实测:867 个标题含连字符复合词,**573 个 anchor
   被截断**(`"K-bridge Social Mix"` → `"k"`、
   `"Building Multi-Agent AI Systems"` → `"building multi"`、
   `"Off-the-Beaten-Track Hike"` → `"off"`、
   `"爱的天地-刘家昌新加坡纪念音乐会2"` → `"爱的天地"`)。被截断的 anchor
   比过长的更糟:`"k"` 随后会被 `isUsableCategoryKeyword` 以「字母数字少于
   4 个」否决,于是这个事件明明付费做了修正却**什么都没学到**。`@` 保留
   可选空白(它永远不是词的一部分);2,688 个带真正空格 `" - Venue"`
   后缀的标题不受影响。这同时让「哪些事件需要 anchor」判断得更准 ——
   `"Off-the-Beaten-Track Hike"` 现在是 2 词 anchor,因为它确实够具体,
   而不是因为被砍短了。
5. `clearCategoryKeywordCache()` 让同进程内仍在跑的 scraper 立即
   拿到新规则。

跳过 `category="others"` 和 `"free"` 行（前者是回退噪声，后者是
flag 不是分类）。

### 2.6 会话展开 —— 周期性事件

**职责。** 给 `is_recurring=true` 的事件每个 session 物化一行。

**流水线。** 在 `upsertEvents` 内：

```
shouldGenerateOccurrences(event)
    │
    ▼ true
parseOccurrenceText(raw_date_text)  ← 统一解析器，所有源共用
    │
    ├── 解出 → generateOccurrences() → upsertOccurrences()
    │
    └── 空    → applyOccurrenceAutoFix(event) ← DeepSeek 单次内联兜底
                  （§2.7 LLM 兜底），不存规则（单个 occurrence 不足以
                  学习一个 regex）
```

**表。**
- `events.is_recurring` —— 布尔 flag。
- `event_occurrences` —— `{event_id, date, start_time?, end_time?}`，
  `UNIQUE(event_id, date, start_time)`，所以一天可以有多场；FK 到
  events 带 `ON DELETE CASCADE`。

**解析器返回什么。**
- *写明日期*（`8 Apr, 22 Apr & 28 Apr: 7.30pm`、`Sun, 24 Jan 2027 10AM -
  1PM & 2.30PM - 5.30PM`）→ `occurrences`，每个日期、每个时间一条。
- *一周只有一个时间*（`Tue - Fri: 7.30pm`）→ `weekdays` + `startTime` /
  `endTime` + `schedulePattern`。
- *一周有多个时间* → 另外给出 `slots`，每场一个 `{weekday, nth?, start_time,
  end_time}`。**调用方必须把 `slots` 传给 `generateOccurrences`**，否则每一天
  都是第一个时间（#336）。这时 `schedulePattern` 只有星期、**没有时间**，活动卡片
  显示这一场自己的时间。一周七天都开的没有 pattern：`isAllDayEvent` 靠它区分
  滨海湾花园固定日子的演出和展览。

**读哪些内容。** 几个模式从任何文本里读出一周的第一个时间和列表的最后一个日期。其余的
（别的时间、前面的日期、后面直接跟时间的星期范围）只从**整行都是日程的行**里读：星期、
日期、时间、连接它们的符号和词、`every`、`1st`-`4th`、`of the month`、`PH`，加上我们的
源用的四种固定写法（`Ongoing`、`(Last Admission: 5pm)`、`January 2027 Sessions`、
`English:` 等导览语言）。遇到第一行有别的词就停，因为它可能是下面各行的标题。没有例外
词表：要多读一种写法，就把真实文本需要的内容加进这套语法。
- *全文只有写明日期的场次*时，月份也可以写全称（`Fri, 02 April 2027 8PM - 9PM`），相邻
  两天加一个时间是每天一场（`Fri, 8 Jan - Sat 9 Jan 2027, 8pm`，#531）。更长的日期范围和
  `Daily` 一样不给场次：文本没有写出中间的日子。可能只是一个晚上的两天也不给：过了午夜
  才结束、晚上 9 点或更晚开始、早上 6 点前开始，或者是跨年夜。
- *列表里连着几天的一行*是每天一场：`27 - 29 Jan 2027, 8pm` 下面还有 `30 Jan 2027, 3pm &
  8pm`（#669）。几行合起来说清了哪几天有演出。行首可以有 `- `，月份可以写全称。
  别的行有日期落在这几天里，或者文本里有 `every`、`weekly`、`Saturdays` 时不这样读：
  这一行可能是整个起止。
- *休息日*在这里不关掉任何一天（#334）。有 `closed` 的行不是纯日程，只有那几个模式会读：
  `Closed Mon, Tue - Sun: 10am - 6pm` 周一也开。
- *同一段文字里既有星期又有日期*时，两种场次都进 `occurrences`（#667）。上面有写明月份和年份
  的小标题（`January 2027 Schedule`、`January to March 2027 Schedule`）时，星期只在这几个月、
  并且在演期之内有效。没有这种小标题时，星期在整个演期有效，但全文必须都是日程。写明日期的
  那一天只有它自己那一行的时间。
- *同样的几行，别的写法*也读（#845）。小标题可以写连着的两个月（`November & December 2026
  Sessions`），也可以不写年份（`December Schedule`），条件是演期里这几个月正好只出现一次。
  星期可以单独一行，时间写在下面，中间隔一个空行也行。日程行前面的星号，和写明日期的场次后面的 `(Preview)`，
  都不影响时间。定不下来的月份，星期几仍在整个演期有效，摘要邮件会写出来。
- *月份小标题下面的 `Daily`* 是这几个月的每一天（#833）。`December 2026 Sessions` 下面写
  `Daily: 11AM & 3PM`，就是 31 天每天两场。`Every day`、`11AM & 3PM daily` 也一样。它必须是
  小标题下面的第一行，而且这几个月里没有再写星期几。
- *写在票价下面的一周场次*要么全读，要么一场都不读（#849）。大型音乐剧都这样写：`Off-peak
  pricing`、`Tues – Wed: 8pm (excluding PH)`、`Peak pricing`、`Sat: 2pm & 8pm`。票价那一行和说公众
  假期的括号都跳过：公众假期更贵的那一场会写两遍，但只是一场。这样的一周里有一行读不出来时，
  活动没有场次，按整段演期列出，摘要邮件写出那一行。
- *一个月的场次读出来以后，下面的别的行*是说明，例如 `Bookings close at 5pm the day before`，
  后面的月份照样读（#833）。说明里有日子、钟点或者 `closed` 这类词时，摘要邮件在 Watch 里写出它。
  写得清楚的停演会去掉那几天：`Closed on Mondays` 去掉上面那个月的星期一，`No sessions on 25 Dec
  2026` 去掉那一天。那一行如果在说别的场次（`Sundays (Beginner) : 1PM - 4PM`、一段日期、别的
  月份），或者那个月一场都没读出来，小标题就都不用，因为只读一半的月份比旧读法更糟：星期几在
  整个演期有效，旁边有写明的日期时则不算。摘要邮件也写出这一行。
- *这些日程下面的一句话*，只有每个词都在一张很短的无害名单（`REMARKS`）里才跳过（#797）：
  提前多久开门、时长、中场休息、年龄、分级、迟到、票价、语言、拍照。`Doors open an hour before`
  就是。别的行都会让每周的场次不算，只剩写明日期的那几场：`Excluding CNY`、`Closed on
  Mondays`、`Term time only`、`Doors open at 2pm`、`Box office`。无害的话写在日程上面或者中间
  时也一样，因为它可能是标题；每周的那一行自己带着别的话时也一样。这时摘要邮件在 Watch 里写出
  每周的那一行和没读的那一行。名单故意只列无害的词：拿掉场次的词列不完，而错的场次比少的场次
  更糟。
- *没有写星期的钟点*在第一行、旁边只有写明日期的行时，两种情况算演期里每一天的钟点（#797）：
  这一行写明了（`Opening hours: 10am - 6pm`、`Daily: 8pm`），或者是一段四小时以上的时间
  （`10am - 6pm`）。一个钟点、两个钟点、更短的一段（`7.30pm - 9.30pm`）或过了午夜的一段
  （`8pm - 1am`）可能是下面那几天的钟点，所以只有写明日期的那几场，摘要邮件点名这一行。写在日期下面时，多半是场馆的钟点，所以不读；
  写着 `daily` 或 `opening hours` 的，摘要邮件会点名。
- *sistic 活动的演期*取自 `event_date`。`event_date` 没有带星期写明的那一端（`Daily`、
  `1 Jan - 28 Mar 2027`）取自列表，对说明里的每一行都是这样（#787）。演期超过 14 天的活动，
  不管还剩几天，直到结束都有场次（#788）。**已知限制：**更短又没写星期的演期没有场次，
  所以网站上每天都有它。
- *括号里的日期范围*说明它前面的星期几在哪几天有效（#751）：`Tue - Fri (21 Apr - 24 Apr
  2026): 8pm` 是四天各一场，不超出演期。这一行上面可以有别的日程行，但不能有别的文字，
  因为那可能是它的标题。全文都是日程时，旁边的 `Sat: 4pm & 8pm` 在整个演期有效。活动开始的
  钟点取自这些场次里演期之内的下一场。演期开始之后，日期也取那一场；在那之前，日期是列表的
  第一天。活动一直到演期的最后一天才结束：范围里的日子过完了，活动并没有结束。有一行没读出来时
  （`Sat: 4pm` 旁边有 `Doors open at 2pm`），场次是已经读出的那些，活动的开始和结束由旧规则决定。
  演期超过一年时，没写年份的范围留给旧规则。
  范围里没有一天是写明的那几个星期几，或者结束早于开始时，仍然只读出第一天。写错了
  的范围会在摘要邮件里点名，例如从星期四开始的 `Wed & Fri (15 Apr - 16 Apr 2027)`：里面没有
  星期三，那一场就缺了。
- *括号里只有日期、没有范围*时，只要全文都是日程，就和别的日期行一样读（#764）。
  `Sun (18 Apr 2027): 3pm & 8pm` 两场都有，年份用写明的那个；旁边的 `Sat: 4pm` 在整个演期
  有效。活动同样一直到演期的最后一天才结束。旁边有不能跳过的行时（`Doors open at 2pm`），
  只由旧写法读：只取第一个钟点，年份由演期推出。演期超过一年时，没写年份的日期也由旧写法读。
- **已知限制。** 标签写在时间下一行时（`Sat: 8pm, 7pm`，下一行 `doors open`），这个时间
  会算一场。说明哪天没有演出的一行（`No show on Sat, 17 Apr 2027`）不会读，所以范围或星期几
  里的那一天仍有一场。还有四种，例子在 #797：`Opening hours: 10am - 6pm` 加 `Sat: 9am - 8pm`
  只有星期六；`7.30pm` 下面的日期没写钟点、演期又比这几天长时，演期里每天都有；每天一场又没写
  结束钟点（`8pm`）的活动，最后一天抓取时不写；旁边有一天是别的钟点时，每天都有的活动可能用
  那个钟点开始。

**关键文件。**
- `lib/occurrences/occurrence-text-parser.ts` —— `parseOccurrenceText`（统一
  解析器）。
- `lib/occurrences/occurrence-classifier.ts` —— `shouldGenerateOccurrences`。
- `lib/occurrences/pending-occurrences.ts` —— `attachPendingOccurrences`（上面
  流水线到 `generateOccurrences` 为止的部分，供 luma、meetup、esplanade、
  sportshub 和 eventbrite 使用）和 `buildPendingOccurrences`（它的最后一步：文本
  没写的日期和时间用这一行自己的）。描述里已经列出场次的 eventbrite 活动直接用
  那些场次，不走这条流水线。
- `lib/occurrences/occurrence-generator.ts` —— `generateOccurrences`（把
  schedule 描述符展开成有日期的行）。最多展开 366 天：更长的演期取从今天起的
  日子，而不是最前面的 366 天；否则去年 12 月开始的演期今后一个场次都没有，
  网站上完全看不到它（#267）。第一天和最后一天由 `scheduleDays` 给出，sistic
  也用它；sistic 的行把没有时间的日子写成 00:00 UTC，所以时间由它自己读。

### 2.7 LLM 兜底 —— DeepSeek 子系统

**职责。** LLM 后端兜底，闭合所有自愈循环。同一模型，四种用途
（date / category / price / occurrence），全部在抓取期间内联调用 ——
没有 post-scrape cron。

#### 调用点地图

```
┌──────────────────────────────────────────────────────────────┐
│ INLINE —— 单源（在源文件里，upsert 之前）。                    │
│ 携带相关上下文（event_date + event_date_notes、               │
│ 多日 midnight 信号等），是通用 helper 模型不了的。             │
│                                                              │
│  sources/sistic.ts:fetchDetailTime()                         │
│   触发：parseMultiSessionNotes + parseEventDateExplicit       │
│         都失败 AND event_date_notes isScheduleText            │
│   调用：callDeepSeek("sistic", event_date + notes)            │
│                                                              │
│  sources/eventbrite.ts（per-event 描述抓取）                  │
│   触发：daysDiff > 2 + 标题/描述含 recurring 关键词，          │
│         OR start_time 是 midnight UTC                        │
│   调用：callDeepSeek("eventbrite", title + desc)              │
│   上限：MAX_DESC_FETCHES = 50/run，先读先开始的               │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│ INLINE —— 通用兜底，每种一个模块。                              │
│ 按"主路径漏掉"的逐行信号触发。                                  │
│                                                              │
│  applyDateAutoFix(event, source)                             │
│   所在文件：lib/autofix/date-backstop.ts                     │
│   被调用方：gbtb, nparks, sportshub, sistic                   │
│   触发：    extractDateTime 返回 null（gbtb/nparks/            │
│             sportshub）OR per-run needsAutoFix Set            │
│             （sistic —— 在 insertion 时填，detail              │
│              页恢复后裁剪）                                    │
│   raw_date_text 为空时短路                                    │
│   → processAutoFix → callDeepSeek                            │
│   → 把高置信度规则持久化到 date_format_rules                  │
│                                                              │
│  applyPriceAutoFix(event, source, snippet)                   │
│   所在文件：lib/price/price-backstop.ts                      │
│   被调用方：stb (visitsg), mandai                             │
│   触发：    硬编码抽取器 + tryPricePatterns 都漏；             │
│             snippet 来自 extractPriceProse                    │
│   snippet 为空时短路                                          │
│   → processPriceAutoFix → callDeepSeekPrice                  │
│   → 把高置信度规则持久化到 price_patterns                     │
│                                                              │
│  applyOccurrenceAutoFix(event, source)                       │
│   所在文件：lib/occurrences/occurrence-backstop.ts           │
│   被调用方：upsertEvents (lib/store/upsert.ts)                      │
│   触发：    is_recurring=true AND _pendingOccurrences         │
│             数组为空                                          │
│   → callDeepSeek 单次，不存规则                               │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│ 抓取结束时 —— 分类修复。                                      │
│ 所有 source 跑完后、摘要邮件之前执行一次。                      │
│                                                              │
│  lib/category/category-fix-buffer.ts:flushAll()                       │
│   ← runScrapers                                              │
│   → lib/category/category-batch.ts:processBatch()                     │
│   → 20 一批 → 每批 1 次 callDeepSeekCategory()                │
└──────────────────────────────────────────────────────────────┘
```

#### 为什么有些源直接调 DeepSeek 而不走 `applyDateAutoFix`

两个源（sistic / eventbrite）在 `sources/<source>.ts` 内有
自己的内联 DeepSeek 调用点，而不是走 `applyDateAutoFix`。两种风格
都是内联，区别在于上下文形态：

1. **不同上下文。** `applyDateAutoFix` 只携带 `(source,
   event.raw_date_text)`（单个字符串作 dedup 键）。单源调用点会传
   *相关* 上下文，helper 装不下 —— sistic 把 `event_date`（"Mon, 22
   Dec - Thu, 30 Apr 2026"）和 `event_date_notes`（"every second
   Saturday at 8pm"）粘在一起；eventbrite 传 per-event 抓回来的
   描述。
2. **不同触发器。** 单源调用点按业务信号触发
   （`isScheduleText(event_date_notes)`、`daysDiff > 2 +
   RECURRING_PATTERN`）。`applyDateAutoFix` 唯一
   的闸门是 `!!event.raw_date_text` —— 它是个泛化的"我们有 raw
   text 就试 DeepSeek"兜底。

`sistic` **两种风格都用**：单源调用点处理主要失败模式，
加上 `applyDateAutoFix`（通过 `needsAutoFix` Set）兜住主路径没救
回的行。

Eventbrite 是唯一一个完全自己拥有内联 DeepSeek 调用点的源
（直接设 `review_status="auto_resolved"`，从不走
`applyDateAutoFix`）。

#### `fetchDeepSeekJsonWithUsage` —— 单一汇聚点

每个入口（`callDeepSeek` / `callDeepSeekPrice` /
`callDeepSeekCategory` / `extractOnSale`）都把自己的调用写成一个
`DeepSeekCallSpec`，交给 `lib/deepseek/deepseek-call.ts` 里的
`askDeepSeek`，后者最终调 `lib/deepseek/deepseek.ts` 里的
`fetchDeepSeekJsonWithUsage`。这个函数是横切关注点的居所：

```
fetchDeepSeekJsonWithUsage(body, apiKey, tag)
  for attempt in 0..maxRetries:
    ① acquireThrottleSlot(minIntervalMs)         ─── ★ 限流
    ② AbortController(timeoutMs).fetch(API_URL)  ─── 超时
    ③ if 408 / 425 / 429 / 5xx → 指数退避，         ─── 重试
       sleep(retryBaseMs · 2^attempt), continue
    ④ 否则返回解析后的 JSON 或 null，以及 token 数
```

限流闸门管的是请求的**发起时刻**，而不是完成时刻：`acquireThrottleSlot`
只等一个间隔轮次，之后 fetch 在闸门之外执行。这正是下面「有界并行的 autofix
循环」既可行又安全的原因。

#### 有界并行的 autofix 循环

此前每个兜底调用点都是 `for await` 循环，因此第 N+1 个事件的
DeepSeek 调用必须等第 N 个返回才开始。在 300s 截止时间 + 超时永不重试的组合下，
一个含 9 次完全超时的分组会烧掉 **45 分钟**墙钟时间，且期间**没有任何日志输出**
（2026-08-09 的运行记录）。这些调用按事件彼此独立，串行没有换来任何东西。

`lib/fetch/map-with-concurrency.ts` 的 `mapWithConcurrency(items, DEEPSEEK_CONCURRENCY, worker)`
现在驱动全部 7 个调用点：

| 调用点 | helper |
|--------|--------|
| `lib/store/upsert.ts` | `applyOccurrenceAutoFix`（扇出最大 —— 批次里每个 recurring 事件）|
| `sources/sistic.ts`、`sports-hub.ts`、`nparks.ts`、`gardens-by-the-bay.ts` | `applyDateAutoFix` |
| `sources/stb.ts`、`mandai.ts` | `applyPriceAutoFix` |

失败是**返回而不是抛出** —— 单个坏事件绝不能拖累它的兄弟事件（与 `upsert.ts`
里逐事件 try/catch 同一理由）。结果按**输入顺序**返回。

**为什么有界而不是 `Promise.all`：** 无界扇出会同时持有几十个 5 分钟的
AbortController/fetch 对，并重现限流本来要阻止的 429 级联（2026-05-02 的
`--with-deepseek` audit 就是这样卡死的：每批命中 429 → 7s 退避 → 下一批重复）。

**为什么最坏情况仍然安全。** 各 source 本来就在 `Promise.allSettled` 下并行。
15 个 source 都可能走到 DeepSeek 循环，因为场次兜底在 `upsertEvents` 里；同一个
source 的几个循环是一个接一个跑的。所以最坏情况是 15 × 5 = 75 个在飞。
那是 75 个**在等待**的 socket，而不是 75 RPM 的压力：因为发起时刻被串行化为间隔
1s，**有效 RPM 始终被 `DEEPSEEK_MIN_INTERVAL_MS` 钳在 60，与扇出无关**。稳态在飞数
为 `min(callers, ceil(fetch / interval))` —— 用复现该 promise 链的探针实测：25 个
排队调用者、间隔 100ms、每次调用 500ms，在飞峰值自限为 5。**切勿同时调高
`DEEPSEEK_CONCURRENCY` 并调低 `DEEPSEEK_MIN_INTERVAL_MS`**：循环扇出之后，间隔
是唯一约束 RPM 的东西。有一个 guard 测试锁定 `acquireThrottleSlot` 仍被 await、
且链条仍然赋值 `throttleChain = slot.catch(...)`。

**gbtb 是例外：** 它的调用位于循环中间、`inserts.push(event)` 之前 —— 所以阻塞
在那里会连**后续分页**一起卡住，而不只是后续事件。现在需要 autofix 的事件在分页
期间收集进 `autoFixTargets`，分页结束后再扇出，仍在详情页补全和 upsert 之前，
从而保留原先循环内调用所保证的「同一 tick 落库」顺序。

#### Scrape-session DeepSeek dedup

`lib/run/scrape-session-dedup.ts` 在一次 scrape 内对正在飞的
DeepSeek 调用做 dedup。Sistic 的 `Promise.all(batch=5)` 和连续跑的
源都会让共享 `raw_date_text` 的事件烧掉重复 DeepSeek HTTP 请求。
dedup map 的键是 `(source ‖ rawText)`；第一个调用方的 promise 会
被同 session 内后续所有调用方共享。在 `runScrapers` 顶部调
`clearScrapeSessionDedup()` 重置。

Dedup 是 **per-session 不持久** —— `date_format_rules` 负责跨 cron
缓存。Session 内部，rejected promise 也会被共享（不重试 ——
throttle 的指数退避已经处理过瞬时错误）。

#### 环境变量

每次调用都重新读取，方便测试覆盖：

| Env | 默认值 | 作用 |
|-----|--------|------|
| `DEEPSEEK_API_KEY` |（无）| 未设时所有入口立即返回 `null` —— 不发 fetch、不计数 |
| `SKIP_DEEPSEEK` | unset | 设为 `=1` 时所有入口在计数前短路返回 `null` / `[]`，所以 stats 保持 0 |
| `DEEPSEEK_TIMEOUT_MS` | `300000` | 提取 / 价格 / 分类调用的单次 fetch 截止时间（`AbortController`）。2026-08-10 从 `30000` 提高：heritage-fest 的文案（`"9, 16, 23 May • 03:30pm"`）即使关掉规则生成也会超时，导致活动**完全拿不到日期** —— 而提取正是决定活动有没有日期的那一次调用。代价由取消超时重试来支付（见 `DEEPSEEK_MAX_RETRIES`），所以卡死调用的最坏情况是 60s → 300s，而不是 600s |
| `DEEPSEEK_LEARN_TIMEOUT_MS` | `300000` | 仅规则学习（phase-2）调用的截止时间 |
| `DEEPSEEK_MAX_RETRIES` | `2` | 408/425/429/5xx 上首次尝试之外的额外重试次数。**超时永不重试**（`TIMEOUT_MAX_RETRIES = 0`），与此值无关：超时重试会重发一个字节完全相同的请求，属于确定性失败。Actions 日志显示重试只救回 9 次超时中的 2 次，却多烧了 14 个计费请求 —— 而在 300s 截止时间下，一次重试还要再花 5 分钟，而 job 上限是 90 分钟 |
| `DEEPSEEK_RETRY_BASE_MS` | `1000` | 指数退避基数（1s → 2s → 4s） |
| `DEEPSEEK_MIN_INTERVAL_MS` | `1000` | **进程级限流** —— 链式 promise 闸门，强制相邻 DeepSeek 请求**发起**间隔 ≥ N ms。默认 ≈ 60 RPM，安全低于 DeepSeek 免费层上限；在 autofix 循环扇出之后，它是 RPM 的**唯一**约束（见「有界并行的 autofix 循环」）。`vitest.config.ts` 锁定 `0` 给单测 |

`SKIP_DEEPSEEK=1` 只在 **一个** 地方强制：发出每一次调用的
`askDeepSeek()`（对 `extractOnSale()` 只拦模型兜底；免费的正则那一步
照常跑）。`fetchDeepSeekJsonWithUsage` 自身**不**检查 —— 别的模块一旦直接调它，
`tests/lib/deepseek-call-spec.test.ts` 就会失败。

#### 计数 + 报告

`lib/deepseek/deepseek-stats.ts` 维护四个进程内计数器
（`recordDateCall`、`recordPriceCall`、`recordCategoryCall`、
`recordDateCacheHit`）。两个消费方读它：

- **邮件摘要。** `runScrapers` 在发邮件前
  快照 `getStats()`，然后 `resetStats()`。Cache 命中以独立的
  "Date cache hits (saved): N" 行呈现，让运维看到 cache 阻挡了
  多少次实际调用。
- **审计报告。** `audit.ts` 在每条终止路径写
  `dumpStats(tmp/deepseek-stats.json)`；audit skill 的 Phase 5 从
  这个 JSON 渲染"DeepSeek Calls"区段。

##### Phase 2 学规则单独计账

`learnRule: true` 的调用复用日期端点，但它是另一件事、价格差一个
量级，所以单独记为 `kind: "learn"`，并用自己的成功判据。

起因是 2026-08-14 的 fast 摘要：sistic 的 `dollar0926` 和
`love0926` 各出现两次，都标成 `date → resolved`（889 / 9,888 tok
与 1,151 / 5,514 tok）—— 实际是 2 次抽取加 2 次生成规则，却报成
4 次日期调用。sistic 17,442 tok 里有 15,402（占该源 88%，占整轮一
半以上）被归到抽取名下，而抽取真实只花了 2,040。

三个相互配合的部分：

1. **`logCall` 里的 `kind: "learn"`**，让 `token_usage_by_source`
   和逐条调用日志把两个阶段分开。`date_calls_by_source` 仍然故意计入
   learn 调用 —— `total_api_calls` 读它，而 learn 调用确实是一次计费
   请求，去掉它只是把一个少报的 bug 换成另一个。改为在摘要的
   "Date (N calls)" 行里直接标出 learn 的份额。
2. **这些行用 `learnOutcomeFor` 而非 `outcomeFor`**。`confidence` 是
   模型对**日期**的信心，跟有没有产出规则无关；以前 `rule: null` 的
   响应仅仅因为顺带重算的日期很有信心就被打成 `resolved`。这里只要
   返回了规则就算 `resolved`，即便随后被安全闸门否掉 —— 那是关于
   规则的另一个事实，不是关于这次调用的。
3. **`recordLearnOutcome` → `learn_outcomes[]`**，渲染成摘要里的
   "Rule learning: N of M saved" 区段。拒绝原因逐条列出，绝不合并成
   单个 "rejected" 计数：`failed-validation` / `no-rule` 出现在 sistic
   的 prose 上是**预期**的常态（那些文本基本都是一次性的），而
   `unsafe-body` / `unsafe-regex` 意味着生成的 JS 或正则试图逃出沙箱。
   合并计数会把后者埋进前者里。

**每次 learn 调用都必须上报。** 发出它们的只有 `learnDateRule`
(`lib/rules/date-rule-learning.ts`,经 `applyDateAutoFix`),它把自己的闸门
映射到这套 `reason` 词汇。"incl. N rule-learning" 这个标签按 `kind` 统计,
由 `callDeepSeek` 打上;区段则按 `learn_outcomes` 统计。曾经有两个调用点而
只有一个上报,同一轮就打印出了两个互相矛盾的数字。

**响应为 null 意味着根本没发出请求。** 在 `SKIP_DEEPSEEK=1`
(`audit-local.sh` 的默认值)或缺少 API key 时,`callDeepSeek` 会在 fetch
之前短路,因此不得为它上报 —— `learnDateRule` 因此先看响应
对象本身,再看它的规则,而不是用 `?.rule ?? null` 把它压平:否则一个幽灵 `no-rule` 行会把
"拒绝"写进 `tmp/deepseek-stats.json`,而那一轮确定性审计其实一次调用都没发。
真正花掉了调用但没产出的情况,返回的是 `rule` 为 null 的响应对象;那一种
是要上报的。

上报包在 try/catch 里,因为遥测不能让活动丢掉日期。catch 里会打
`console.warn` 而不是留空:静默丢弃会让学规则的上报在毫无信号的情况下停止,
而那正是本节要消除的盲区。调用之前的闸门(confidence、`rule_feasible`、已有
启用中的规则能读这段文本)不上报任何东西:那里没花掉调用,把免费跳过也记
下来只会把真正花钱的行淹没。

**已知限制 —— null 返回值承担了两种含义。** `callDeepSeek` 在两种互不相关
的情况下都返回 null:请求根本没发出(上面那些短路),以及请求回来了但答案
不能用:调用失败或被截断、没有 `extracted`,或者 `rule` 少了字段、字段类型
不对。`learnDateRule` 把 null 读作"没花掉调用",所以第二种没有 `learn_outcomes`
行,也不算进 "Rule learning: N of M"。但它没有丢:发出去的每次调用都由
`askDeepSeek` 记下来,摘要的调用记录里有它的一行 `failed`,带 token 数。

这是两种错误里较轻的那个:另一种做法(把所有 null 都报成 `no-rule`)会往
`tmp/deepseek-stats.json` 里写入幽灵拒绝记录,而那轮 `SKIP_DEEPSEEK` 审计
其实一次调用都没发。日期字段和置信度的检查(见 `docs/data-pipeline.md` §2)
不用于 phase-2 调用:它们只读 `rule`。

没有第 3 部分时，被拒的规则只能在 Actions 日志的 `console.warn` 里看到
—— 与那个让 `/admin/rules` 报告 244 条"活跃"规则、而其中没有一条能执行
的裸 `catch {}` 是同一种失效形态。

测试：`deepseek-learn-accounting.test.ts`、`auto-fix.test.ts`、
`email-learn-section.test.ts`。

#### phase 2 允许在哪里运行，以及由什么闸门把关

一次学规则的调用值得发出之前，必须同时满足两个彼此独立的条件。这两个
条件都曾在生产上被违反，而且是以相反的方式。

**(1) 可达性 —— 结构性的。** 规则必须训练在 `tryRules` 未来会交给该源的
同一个文本流上，否则它在构造上就不可达，那次调用纯属白花钱 —— 无论模型
当时多有信心。全系统只有四个源真正执行规则（`extractDateTime`），而这
四个读的都是最终存进 `raw_date_text` 的那个值：

| 源 | 传给 `extractDateTime` | 存为 `raw_date_text` |
|---|---|---|
| nparks | `event.raw_date_text` | 同一个 |
| sportshub | `event.raw_date_text` | 同一个 |
| gbtb | `infoText` | `raw_date_text: infoText` |
| sistic | `ev.event_date` | `raw_date_text: ev.event_date` |

`processAutoFix` 永远训练在 `event.raw_date_text` 上，所以把学规则统一
走 `applyDateAutoFix` 能让可达性变成**结构性保证**，而不是每个调用点各自
必须做对的事。其余的源不执行任何规则，因此也不该学任何规则。

sistic 和 eventbrite 也直接调 DeepSeek，这些调用**有意不学**规则。2026 年
8 月它们学过，用的辅助函数已经删掉。`inline-rule-learning-text.test.ts`
保证它们不再学：

- **eventbrite** 挖的是每个事件独有的自由文本 description，而它的
  `raw_date_text`（`"YYYY-MM-DD HH:MM"`）在规则运行之前就被
  date-handler **Layer 0** 解析掉了 —— 构造上不可达。
- **sistic 的 inline 调用**是从 `event_date_notes` 的 prose 里挖**时间**
  （日期已经由 `event_date` 给出；`isScheduleText` 是成本闸门，不是
  正确性闸门）。而规则执行在 `event_date` 上，实测 16 个线上事件中该字段
  携带时钟时间的有 0 个。所以 prose 不可达，`event_date` 可达但给不了
  这个调用点想要的东西。sistic 仍然通过 `applyDateAutoFix` 学规则。

那四次提交的完整历史 —— 包括一次把"可达字段"换成"不可达字段"的中间修复，
以及同一天一个把最终版本学到的三条规则全部停用的维护脚本 —— 记在那个
测试文件的头注里。

**(2) 可行性 —— 唯一能在花钱之前生效的闸门。** phase 2 的闸门是 phase 1
返回的 `rule_feasible`，不是 `is_reusable`。phase-1 prompt 的 TASK 3 问的是：
对于共享同一格式的其他事件，一个机械的文本解析器能否**仅凭原始文本**
同时还原出日期**和**时间。`is_reusable` 回答的是另一个问题 ——"这个格式
是否一致"—— 而一个格式完全可以既一致、又无法被表达（日期在相邻字段里、
年份靠上下文隐含、只写了星期几却没有日期）。这些都会回答 `true`，然后
要么拿不回规则，要么拿回一条死在 `validateRuleBeforePersist` 的规则 ——
而这都发生在钱已经付掉之后。

其他每一道闸门（`isRuleBodySafe`、`isRegexPatternSafe`、
`validateRuleBeforePersist`）都作用在一个已经买下来的响应上，所以
`rule_feasible` 是唯一能在花钱之前拒绝的那道。它是模型自己的乐观自评：
它降低浪费，但不消灭浪费；那三道调用后的安全闸门必须原样保留且强制执行，
因为学到的 `extract_function` 会在此后每一次抓取里被 `tryRules` 执行。

对 prompt 本身的两条约束：

- **字段缺失时回落到 `is_reusable`。** 旧版部署的 prompt 的响应里没有这个
  字段；把"缺失"当作 false 会在那个 prompt 还在线的整段时间里停掉所有
  规则学习，而且没有任何测试会失败来提示这件事。只有显式的 `false` 才拦。
- **phase 1 不得提到正则或函数体。** 仅仅是**要求生成代码**就会把这次调用
  变成推理任务 —— 那是实测中导致真实 prose 超时、并让事件彻底拿不到日期
  的原因。`deepseek-split-rule-learning.test.ts` 钉住了这一点，这也是
  TASK 3 用"mechanical text parser"这个措辞的原因。phase 1 同样不得索取
  任何代码不读的字段：曾起草过一个 `rule_blocker` 字段并因此删掉 ——
  每次调用都买下又丢掉的输出 token，和一条不可达的规则是同一种缺陷，
  只是便宜一些。

测试：`auto-fix.test.ts`（`rule_feasible` 门槛）、
`deepseek-split-rule-learning.test.ts`（phase 1 的 prompt）、
`inline-rule-learning-text.test.ts`。

#### 跨 cron 答案缓存（日期）

`lib/deepseek/deepseek-cache.ts` + `deepseek_date_cache` 表 —— 跨 cron
存活的 memoization 层。没有它的话，bypass 调用点
（eventbrite、sistic，以及 2026-05-20 删掉之前的 onepa）每次 scrape
都会向 DeepSeek 问同样的问题——它们的 prompt 含相关上下文（title + description），
`is_reusable` 永远 `false` → 不存规则 → 下次 Layer 1 不命中。
两次相隔 3 小时的 fast scrape 记录到完全相同的 19 个调用
（onepa 10 + sistic 5 + eventbrite 4）—— 这就是"零衰减"模式。

机制：

```
caller (2 个 bypass 点 + askDate,两种兜底都经过它)
    │
    ▼ getCachedDeepSeekDate(source, rawText)
    │     SELECT … WHERE (source, sha256(source‖NUL‖raw_text))
    │     ├─ 行存在 + age ≤ 60 天 → 返回缓存答案
    │     │   （recordDateCacheHit、last_hit_at++ 遥测）
    │     └─ 未命中 / 过期 → null
    │
    ▼ null 时调 callDeepSeek(source, rawText)
    │
    ▼ confidence ≥ 80 时 putCachedDeepSeekDate(source, rawText, answer)
          UPSERT ON CONFLICT (source, raw_text_hash) → 第一次见到
          此 raw_text 的 scrape 学到答案；下次 scrape 完全跳过
          HTTP 调用。
```

关键属性：

- **Hash 作键，不用 raw_text 当主键。** `eventbrite` 的 prompt
  截 description 后约 800 字符；hash 让索引保持紧凑。
  `raw_text_sample`（前 500 字符）保留给 admin 调试时肉眼查阅。
- **TTL = 60 天,读时强制。** 过期行视为 miss 让下次 scrape
  刷新;物理清理交给独立任务(或手动 SQL)。
  2026-08-14 从 30 天提高。这个缓存目前是唯一真正在阻止 DeepSeek
  重复付费的机制 —— 08-14 那轮 fast 从它命中 19 条答案(sistic 11、
  eventbrite 8),只发了 1 次真实调用,而上一轮是 9 次 / 27,302 token;
  同期 sistic 的 phase-2 学规则花了 15,402 token 却存下 0 条规则。
  保持有限期是因为活动日期**可能改变**:`raw_text` 变了会立即重新提问
  (它被 hash 进键里),但如果字符串没变而真实答案变了,否则就会永远
  返回过期答案。比 category 缓存的 365 天短是刻意的 —— 类型不会变,
  日期会变。
- **每次写入都显式写 `created_at`**，使重新回答能**重置** TTL 时钟。
  2026-08-10 修复 —— 与之前修过的 `deepseek_category_cache` 是同一
  缺陷，当时没有回头检查这个 cache。upsert 只设了 `last_hit_at`，
  而列默认值仅在 INSERT 时求值，所以命中冲突的 upsert 会保留首次
  写入的 `created_at`。又因为读路径按 `created_at` 判过期，一旦过期
  就**永远**无法复活 —— 无论 DeepSeek 重新回答多少次：生产 88/101 行
  （87.1%）已过期，且**相隔仅 10 分钟**的两次 fast 运行为同样 9 个
  sistic 事件重复付费。回填（`created_at := last_hit_at`）让存活行
  从 13 增至 27。
- **为什么拦住 sistic 重复付费的是 cache 而不是规则。** 这些事件的
  `raw_date_text`（`"Sat, 29 Aug - Sun, 30 Aug 2026"`）已被 24 条
  active 规则解析，但 DeepSeek 调用的触发条件是 `event_date_notes`
  散文，目的是挖出日期文本里**没有**的时间。因此再多的日期范围规则
  也无法消除这些调用。
- **Cache ≠ 规则。** 这是按 input 缓存答案，不是学到的 regex。
  `applyDateAutoFix` 在 DeepSeek 返回可复用 rule 时仍会调
  `saveRule` —— 见 §2.8 规则学习。
- **写入闸门 confidence ≥ 80。** 70-79 边缘答案应用到事件但**不**
  写 cache，避免噪声答案污染缓存。**例外 —— 只在 80 以上才应用的
  调用点**（occurrence backstop，以及 2026-12-04 起的 sistic
  `fetchDetailTime` 和 eventbrite 的 description enrichment）：这里 70-79 的答案哪里都不会被应用，不缓存就
  意味着每次运行都为同一次拒绝重复付费（`cskypark2018`，约 2,100
  tokens × 3 次）。它们以 `floor: 0` 写入，并对缓存副本施加与新答案
  完全相同的 80 门槛。
- **错误不致命，但会进摘要邮件。** Cache 读/写失败时，这一轮或下一轮
  会多一次 DeepSeek 调用。每个来源的每个步骤在"Database step failed"
  下有一行（`recordAnswerCacheFailure`，#702）。邮件的"⚠️ Rule Save
  Failures"区段在 `saveRule` 失败时仍独立报告。

#### 跨 cron 答案缓存（分类）

`lib/deepseek/deepseek-category-cache.ts` + `deepseek_category_cache` 表 ——
按事件粒度的 memoization 层，与 §2.5 分类标注 / §2.8 规则学习中
描述的 keyword sticky learning 互补。Keyword 学习能命中**标题**
与历史修正有 token 重叠的事件；缓存覆盖长尾：(a) 标题与已学
关键词没重叠的事件，(b) DeepSeek 给出 multi-category 但只有部分
类别能产生可用关键词的事件。生产摘要显示连续 scrape 中"91/91"和
"10/10" events fixed/keywords saved，但同一批顽固事件每个 cron
都重新进 batch —— 这就是和日期一样的"零衰减"模式。

缓存形态与接线：

```
键   : (source, source_id)         ← 事件身份
值   : categories[] + 遥测字段

upsertEvents recompute → suspicious 行？
    │
    ▼ getCachedDeepSeekCategory(source, source_id)
    │     ├─ 行存在 + age ≤ TTL → UPDATE events.category，recordCategoryCacheHit，跳过 enqueue
    │     │    └─ UPDATE 失败？→ digest 里一行 "Database step failed"，同样跳过 enqueue
    │     └─ 未命中 / 过期 / 错误 → 像往常一样 enqueueSuspicious
    │
    ▼ 抓取结束时 flushAll → processBatch
    │
    ├─ 答案 CHANGED 了分类？
    │     ├─ events.category UPDATE
    │     ├─ category_keywords UPSERT（现有 sticky 学习）
    │     ├─ deepseek_category_cache UPSERT
    │     └─ UPDATE 失败？→ 上面两次写入照常执行；打日志 +
    │        digest 里一行 "Database step failed"，不计入 fixed
    │
    └─ 答案 CONFIRMED 了分类？
          ├─ 不做 events UPDATE（没有变化），也不计入 fixed
          └─ deepseek_category_cache UPSERT  ← 仍然写缓存；见下
```

关键属性：

- **确认型答案同样要写缓存。** 到 2026-08-10 之前,`processBatch` 在
  DeepSeek 答案与当前分类相同时提前 `continue`,把缓存写入和(本应
  跳过的)UPDATE 一起丢掉了。于是该事件永远保持 suspicious,**每次**
  scrape 都被重新发送 —— 278 个 fast-group 可疑事件中 247 个(89%)
  没有缓存行,约等于每次运行 13 个纯重复 batch,一天两次。这恰好就是
  这个缓存要消灭的"零衰减"模式:所谓顽固事件,正是 DeepSeek 反复确认
  "本来就对"的那些。现在两条路径都通过共享的 `cacheAnswer` 写缓存。
  只缓存"有变化"的答案是 bug,不是优化。

- **键是 per-event 不是 per-batch。** 分类 DeepSeek prompt 把 ≤ 20
  个事件混在一起；batch 组成每次 scrape 都不同，所以"batch prompt
  hash"几乎永不命中。自然的缓存键是事件身份 `(source, source_id)`，
  它稳定。
- **`confirmed` 的活动和其他活动一样参与（#402）。** 运营者确认的是活动的
  时间，不是分类。2026-12-24 之前这里会跳过它，它就一直留在 `others`。
- **TTL = 365 天，读时强制。** 过期行视为 miss 让下次 scrape 刷新；
  物理清理交给独立任务。`putCachedDeepSeekCategory` 显式写入
  `created_at`，所以重新纠正会重置计时（该列只在 insert 时取默认值）。
  2026-08-10 从 30 天提高：生产环境 1,150 行里有 857 行（74.5%）已过期，
  年龄中位数 58 天，其中 763 行属于 fast 组 —— 导致 fast 跑重复付费于
  已经答过的 batch（flush 了 7 个 batch / 140 个事件，而真正可疑的
  fast 事件只有 26 个）。活动的**类别**不会变，所以与日期缓存不同，
  30 天计时在这里不保护任何正确性。保持有限（非无限），这样未被发现的
  错误分类仍会过期。
- **缓存 ≠ keyword 规则。** 两层互补 —— `category_keywords` 按
  title token 泛化，缓存按事件身份。两者由同一次 `processBatch`
  写入；下次 scrape 时 `categorize()` Step 0（关键词）先跑，可能
  已经能产生健康分类，那这行不算可疑，缓存也不会被查。
- **错误不致命。** 缓存读错误回退到 buffer 路径；摘要邮件中
  既有的 keyword 保存失败警示与之独立。
- **缓存命中后 `events` UPDATE 失败，不再重新提问（#409）。**
  2026-12-23 之前它会落到 buffer，数据库出问题时每个已缓存的答案都要
  再付一次钱，而且只有一行 console 日志。现在事件保留计算出的分类，
  失败记为 `kind: "database"` 告警，下一轮再应用缓存里的答案。
- **`events` UPDATE 失败时答案照样保留（#282）。** 2026-12-23 之前
  `processBatch` 遇到它直接 `continue`：不打日志、digest 里没有，
  已付费的答案既不缓存也不学成关键词，下一轮同一事件再发一次、再付一次。
  现在缓存和关键词规则照常写入（两者都不按这一行做键，而 `upsertEvents`
  的缓存命中路径从不学规则），失败以 `kind: "database"` 告警进 digest，
  每个 source 一行并带计数。同时失败的关键词规则另起一行，因为没有
  fix 条目替它把错误带进 digest。

### 2.8 规则学习 —— 自愈闭环

闭环在抓取期间内联完成 —— 没有 post-scrape cron 介入。三条担保
框定整套系统：

- `saveRule` 在 Supabase 出错时抛异常，所以持久化失败会大声暴露
  （不会被静默丢失）。
- 日期规则要么以启用状态存下，要么不存（2026-08-10 起）：把握不足的
  答案不会去要规则，被拒的规则写进摘要邮件，不入库。只有价格规则在答案
  把握不足或格式是一次性的时候以 `is_active=false` 存下，等人在 admin UI
  里提升。
- 活跃规则数作为可观测性指标在每封摘要邮件里导出。

#### 闭环全貌（日期）

```
源页面文本
    │
    ▼  ① 单源 scraper 跑主路径
    │     ├─ 流水线成功 → review_status = null，跳过 ②
    │     └─ 流水线漏掉 → ② applyDateAutoFix
    │
    ▼  ② applyDateAutoFix (lib/autofix/date-backstop.ts)
    │     raw_date_text 为空时短路；否则：
    │
    ▼  ③ processAutoFix (lib/autofix/auto-fix.ts)
    │     askDate(DATE_POLICY, source, raw_date_text)
    │     ├─ 没有日期，或 confidence < 70        → review_status = "needs_review"
    │     ├─ confidence 70-79，或一次性格式      → 解析事件，不要规则
    │     ├─ confidence ≥ 80 且 rule_feasible    → 解析事件，然后 ④
    │     └─ 没有答案（SKIP_DEEPSEEK、没 key，或调用失败）
    │                                           → no-op，review_status 维持 null
    │
    ▼  ④ learnDateRule (lib/rules/date-rule-learning.ts)
    │     第二次调用；已有启用的规则能读这段文本时不调用
    │     ├─ 规则通过所有闸门                    → saveRule({ is_active: true })
    │     ├─ 没给规则，或被闸门拒绝              → 不入库，摘要 "Rule learning" 里
    │     │                                       写 "rejected (原因)"
    │     └─ 调用失败，或规则格式不对            → 不入库，调用记录里是 `failed`
    │     被拒的规则和写库失败还会列在 "⚠️ Rule Save Failures" 区段
    │
    ▼  ⑤ 下次 scrape —— extractDateTime Layer 1 命中新规则
    │
    └─ 闭环关闭。新格式从此对解析器是原生的。
```

价格闭环形状一模一样（`processPriceAutoFix` → `savePricePattern` →
`price_patterns` 表 → 下次 scrape `tryPricePatterns` 命中）。

分类闭环形状一模一样（`runCategoryFix` → `buildKeywordRules` →
`category_keywords` 表 → 下次 scrape `categorize` Step 0 命中）。

#### `review_status` 取值

`events.review_status` 只接受四种值：

| 值 | 含义 | 谁写 | 谁处理 |
|----|------|------|--------|
| `null` | 默认 —— 走通 happy path 或自动解析无须人工介入 | scraper happy path / inline autofix | 下次 scrape 如果回归就重新走 inline autofix |
| `auto_resolved` | DeepSeek 修复成功 | `auto-fix.ts`（被 `applyDateAutoFix` 调用） / `eventbrite.ts` 直接写 | 跳过 —— 无须再修 |
| `needs_review` | DeepSeek 修不掉，需要人工 | `auto-fix.ts` | 在 `/admin/review` 暴露 |
| `confirmed` | admin 验证过时间 | admin UI | 时间不变，其他内容跟着来源更新（§2.2）。AI fix 和 AI audit 跳过它（#124） |

#### 进程级 autofix buffer

`lib/autofix/autofix-buffer.ts` —— 进程级的 autofix 输出 buffer，每次
scrape 排干一次，让摘要邮件反映这次 scrape
真正发生了什么。每个 helper 在成功时记一笔（`recordDateAutoResolved`、
`recordDateNeedsReview`、`recordCategoryFix`、`recordPriceFix`、
`recordTotalProcessed`）；`runSources()` 调 `drainAutoFix()` 原子地
快照并重置状态。

为什么用 buffer 而不是返回值：`applyDateAutoFix` /
`applyPriceAutoFix` / `runCategoryFix` 的调用点很多（单源 scraper、
`upsertEvents`、scrape 结束时的 flush）。把返回值穿过每个调用点会动
> 10 个文件；进程级 buffer 让每个 helper 的签名保持稳定。

Buffer 也会按行捕获 `ruleSaveError`，这样当任何 DB upsert
（`date_format_rules` / `category_keywords` / `price_patterns`）
静默失败时，摘要邮件的"⚠️ Rule Save Failures"区段会触发。没有
这个的话，运维拿不到信号，下次 scrape 还会再花一次 DeepSeek 调用
学同一条规则。

### 2.9 跨源去重

**职责。** 折叠多个源中重复的事件（例如一个 Sistic 列出的演唱会
也在 Eventbrite 上）。

**文件。** `apps/scraper/src/dedup.ts` —— 由 `runDedup()` 在 scrape
之后、同一进程里调用的 `dedup()` 函数（独立于 `upsertEvents`
内部的单源 dedup）。它读取各行、写入状态；藏掉哪些行由
`lib/dedup/plan.ts` 的 `planDedup()` 决定，只凭这些行和 `scraper_runs`
里最近的运行，不做 I/O。

**策略。** 不同源的两行在两种情况下算同一场活动：规范化后的 URL 相同
（不限日期）；或者在同一个 SGT 日里（#183）`areDuplicates`
认为标题相同，并且 `whyApart` 找不到反对的理由（两个函数都在
`lib/dedup/dedup-utils.ts`）。反对的理由有两条（#728）：

1. **地点不同。** 每一行的 `venue_id` 都是 NULL，dedup 从标题结尾
   （`@ X`、`at X`）或来源得知地点：来源是场馆自己的网站
   （`VENUE_PLACE`）。和这样的场馆比较时，onePA 的活动算在社区中心。
   两边的地点都已知，并且没有一个名称对得上时，两行都保留。标题没写
   地点、来源又什么地方都列的，和任何地点都对得上。多数描述里也写着
   地点，但这一步比较不读描述。
2. **社区活动有自己的开始时间。** onePA 列出的是邻里自己的聚会，以及去
   别人的节庆的包车出游。onePA 的一行只有在两边同一时刻开始时，才算是
   别的源的那场活动。

`areDuplicates` 比较两个标题的拉丁字母，`é` 和 `e` 算同一个字母。两个标题
都还含别的文字时，例如中文或泰米尔文，这部分也要对得上（#781）：国家
图书馆的两场导读，共同的可能只有 `Read Chinese`。只有英文的标题，和双语的
标题仍然算同一场活动。同一场活动的中文有两种写法时，例如简体和繁体，
网站上会有两张卡片。

日志里，每做出一次判断就有一行：`Duplicate` 写明藏掉了哪一行，
`Kept both` 写明保留的理由。如果其中一行已经被别的配对藏掉，这一对
直接跳过，不打日志。摘要邮件不列出它们，因为邮件在 dedup 之前就已发出。

同一个源的两行是另一个问题，由单独的一轮（`sameSource`）处理，排在
比较 URL 之后、比较标题之前。两种情况下藏掉其中一行：标题只差同一个地点的
写法（"Workshop @ Novena Square" 和 "Workshop @ Velocity Novena Square"），
或者主办方把同一场活动发布了两次。它们在同一个 UTC 日期内比较，也就是 SGT 08:00 到次日 08:00。换成 SGT 日
会多藏掉一些独立的场次，例如清晨 5 点场会藏掉同一天的 9 点场。
这一轮藏掉的行不再参加比较，所以不会再藏同一个源的别的行（#768）：
三巴旺公园的 "Mid-Autumn Festival" 和每个社区的中秋活动标题都相近，但
这些社区的活动彼此并不相近。

**两个地方各办各的就是两场活动，网站上都显示**（#852）。所有者在 2026-12-25
决定：五家图书馆的讲故事就是五张卡片。同一个源里，不管标题多相近，下面几种
情况都让两行分开：

- 标题写着两个地点，在 "@" 或 "at" 后面："Workshop @ Tampines" 和 "Workshop @
  Novena"。地点到括号、竖线或破折号为止，日期不算。主办方名字里的地点也算：
  "PAssion Wave @ Sembawang"。
- 或者由两家图书馆主办（nlb）。大多数标题不写图书馆，所以从介绍的开头读：
  "📍 Yishun Library — …"。那里写着 "Others" 或 "N/A" 时才看标题，竖线后面的也算。
  馆名必须完全相同：Jurong 和 Jurong West 是两家图书馆。
- 或者由两个社区主办（onepa）。只有两页的介绍也一样时才算同一场：至少有 30 个
  词相同，占全部的八成，而且不同的词里没有任何一方社区的名字。2026 年 10 月的
  Family Sports & Health Fiesta 有 14 个报名页，其中 13 个就这样合成一张卡片。两个
  社区各自的中秋晚会，或者两个没写介绍的环球影城出游，是两场。
- 或者两个 onePA 页面的 📍 地点都带数字（组屋号或巴士站号），而且没有一个相同。楼层和房间的号码不算：
  同一个民众俱乐部的 “Level 4” 和 “#04-01” 可能是同一间。
  介绍一样的两处烧烤位，一处在 "Blk 75 and Blk 76"，一处在 "Blk 121 and 124"；同一个
  俱乐部的两辆车从两个地方出发。"Void Deck of Blk 841" 和 "Void Deck Blk 841" 是同一处。

拿不准时两行都显示：多一张卡片看得见，藏掉的活动没有人知道。

标题相近但写明的语言不同，就是两场活动，同一时刻开始也一样（#837）：国家
胡姬花园 09:00 有 `Tour` 和 `Japanese Tour`，各有自己的页面。一个标题写了
语言、另一个没写，也算不同。两个源之间不看这个词：图书馆的
`PlayNow Tabletop Games Club 桌游活动 | Read Chinese`，在 Meetup 上就没有后面
那部分。"Chinese New Year" 里的 Chinese 也不算语言。

标题完全相同、开始时间不同的两行是两个场次，两行都保留（#789）：国家
图书馆的 `原来我也很厉害！` 同一天 12:00 和 15:00 各有一场。但是源站更换 id
时也会留下这样的两行，其中旧的那行必须一直藏着（#60）。源站在同一次运行里
列出过这两行，并且没有哪一行停止列出超过一天半，才算两个场次。替换旧行的
新行，总是在旧行最后一次被列出之后才存入。藏掉一行的那次写入也会更新
`updated_at`，所以对藏着的行，`updated_at` 落在这个源的某次运行期间，才是它
最后一次被列出的时间。为此 dedup 要读 `scraper_runs` 里最近的 100 次运行。

**标题不同的同一场活动只留一张卡片**（#742）。`lib/dedup/one-event.ts`
里的规则负责找出 `areDuplicates` 漏掉的那些。每条规则都写明在哪些源上核对过，
因为判断错了会藏掉一场活动，而且没有人会知道。

| 规则 | 源 | 什么情况下两行算同一场活动 |
| --- | --- | --- |
| 分开报名的几页 | onepa | 同一个社区，或者介绍相同的几个社区（见上文）；去掉社区名、日期和 "celebration" 这类词之后标题相同；时间有重叠，开始时间最多差一小时，结束时间最多差两天 |
| 活动旁边的报名页 | onepa | 同一个社区、同一个开始时间，其中一个标题只多出 "Photobooth"、"Flea Market"、"For Vendors Only" 之类的词。保留活动本身，除非活动页已取消、售罄或撤下，而报名页还开放 |
| 同一个会议的几种票 | eventbrite | 开始时间、结束时间和描述都相同，并且 `\|` 或 `(` 之前的名称相同。保留最便宜的那张 |
| 演出的售票页 | esplanade 和 sistic | 开始时间相同，并且一个标题包含另一个标题的所有词。连演几天的后几场（#876）见下文 |
| 博物馆的售票页 | sistic、visitsg | 这张票看的是 ArtScience Museum 的展览，而且每个展览都有自己的卡片：VisitSG 的那张；一张票看几个展览时，也可以是它们各自的售票页 |
| 两家都在卖的同一晚 | sistic | 开始时间、结束时间、场地和最低票价都相同。两个标题都写着场地，去掉 "live"、"night"、"social" 这类词之后相同（#896） |
| Eventbrite 上也在卖的聚会 | meetup 和 eventbrite | 开始时间和结束时间相同。这个小组我们知道的聚会全是同一个标题，并且至少有两天。Eventbrite 的标题里有小组的名字，也没有聚会里没提到的内容，它的描述是聚会描述的缩写（#896） |

- onePA 的描述以主办社区结尾。在同一个社区里，开始时间不同就是另一场。
- 两个标题的编号不同就是两场（"Z1 National Day Decoration" 和 "Z4 …"），日子不同也
  一样。同一天可以有几种写法（"20270116"、"16 January 2027"、"16 Jan 27"）。没写日子的
  标题按开始那天算：18 日开始的 "Christmas Party" 不是 "Christmas Party (19 Dec)"。
- 两个标题里的中文词不同就是两场。
- 有些差别不管标题多长都让两行分开：写明给谁参加的词（"Seniors"、"Beginner"、
  "Mandarin"），以及不是日期的数字。
- SISTIC 把博物馆写在展览名称前面："ArtScience Museum at Marina Bay Sands ® - Es Devlin: A Memory
  Palace"（#849）。比较标题之前先去掉它，因为它以前被当成标题结尾的地点，同一天开始的所有展览都算成
  了一场活动。不管哪一天都留 VisitSG 的那张卡片：它有第一天和最后一天，售票页两个都没有。售票页最后
  一次被列出时已经结束的卡片，不藏任何东西。
- Esplanade 连演几天的节目一直保留首场的开始时间，SISTIC 会把开始时间挪到下一场。所以从
  第二天起，两边不在同一天开始，网站上各有一张卡片（#876）。SISTIC 那一行从演期里靠后的
  某天开始、又在演期的最后一天结束时，用 `areDuplicates` 或上面那条规则和它比较。结束得更
  早的只是其中一部分，例如艺术节的通票。用上面那条规则时，只有一两个词的标题还要写明就是
  它：在 SISTIC 的标题里，它在 `:` 或 `\|` 之间单独成一段；或者 SISTIC 的标题以
  "Esplanade Presents" 开头，并且名字前面没有 "with"、"by"、"featuring"。"Jazz Insights
  with Gabrielle Cavassa" 是讲座，不是她的演唱会。
- 同一场爵士夜，酒店和主办方在 SISTIC 上各有一页："The Lobby Lounge: Live Jazz Night" 和
  "The Jazz Social at The Lobby Lounge"（#896）。一间画室会在同一时间、以同一价格开几个工作坊
  （"Mini Tingkat Painting Workshop"、"Batik Painting Workshop"），所以名称必须相同。
  价格未知时也不算同一场。场地的词也要相同："Studio 1: Jazz Night" 不是 "Studio 2: Live Jazz"。
- Meetup 小组的名字在活动网址里：`meetup.com/loungeasia/…` 就是 Eventbrite 标题里的
  "Lounge Asia"（#896）。较短的描述至少要有五分之三的词、且不少于十个，出现在另一边。不比较价格：
  主办人写在正文里的收费，Meetup 没有字段。保留 Eventbrite 的那一页。
- 一个小组可以给所有活动用同一段描述，每一页的标题里也都有小组名。同一时间的 "Beginner Badminton @
  Bedok" 和 "Intermediate Badminton @ Bedok" 是两场，看不出 Eventbrite 的那一页是哪一场。所以只有
  小组里已知的聚会全是同一种时才用这条规则（`holdsOneKind`），例如 Lounge Asia 的 26 场。两个标题的
  编号、级别、给谁参加和地点也要相同（`isItsPage`）。缺了任何一条，这场活动就显示两次。
- 同一次徒步在 Meetup 和 Eventbrite 上各有一页、而 Eventbrite 的标题没写小组名字时，两边的描述
  不同，没有规则能把它和两次不同的徒步分开。它会显示两次。
- 同一个源的两行由单独的一轮（`oneEventOfSource`）比较，范围是同一个 SGT 日。
  它按优先顺序处理各行：读者能去的在前，然后是最后被列出的，再是现在显示的，
  最后是排在前面的。所以一行只会藏在一张显示着的卡片后面，再跑一次也不会有变化。
  已取消、售罄或源站已经撤下的排在最后，只给某个小区居民或会员的排在它前面
  （`unfitness`）。
  源站同时列出两行时，`sameSource` 也用这个顺序。
- 同一个会议的几种票里，显示最便宜的那张（#866）：参会者的票比供应商的便宜。
  Clinical Trials Festival 以前显示 4,895，那是供应商的价格，参会者付 2,595。免费票按
  0 算。售罄或源站已经撤下的票仍然排在最后。价格未知或两张票币种不同时，保持上面的
  顺序。只按 id 读这几行、以及可能是同一晚的那几页的价格：2026-12-25 是 27,206 行里的
  16 行，0.4 KB。给每一行都加一个价格列，每次运行要多传 45 KB。
- 两个源之间的比较和标题比较一起进行，`whyApart` 仍然可以让两行都保留。
- 描述是另外读取的，只读 `DESCRIBED`（onepa、nlb、eventbrite、sistic）。其他源的描述共
  2 MB，没有规则用得到。时间和小组都与 Eventbrite 某一页相同的聚会，按 id 单独读
  （2026-12-25 有一行）。

### 2.10 运行报告 —— 邮件摘要

**职责。** 每次 scrape 一封邮件，包含：处理事件数、
date/category/price 修正、DeepSeek 调用拆分、活跃规则基线、
规则保存失败。

**文件。** `lib/digest/send.ts` —— `sendScrapeDigest(digest, label)`，
通过 Resend HTTPS POST。

**章节。**
- 主题行：`Sg Today scrape digest — {label} — N events, M
  DeepSeek calls`。
- 日期修正 —— auto-resolved / needs-review 数 + 样本行。
- 分类修正 —— 修复数 + 样本行。
- 价格修正 —— 修复数 + 样本行（旧 → 新）。
- DeepSeek API —— 总数 + 单源 date + 分类 batches/events + 单源
  price。
- DB 中活跃规则数：N 条覆盖 M 个源（可观测性基线）。`date_format_rules`
  读失败时，这一行写明读失败并附上错误，不再写 0 条覆盖 0 个源（#275）。计数分页读取，
  越过 PostgREST 每次 1,000 行的上限，不会停在 1,000 条（#343）。
- ⚠️ Rule Save Failures —— 暴露任何捕获到的 `ruleSaveError`。
- ⚠️ Scraper Health —— 失败和无数据的源（带连续无数据天数）、解析器
  结构变化、列表截断、被拒绝的抓取、404、预期为空的源，以及（自 2026-12-20
  起）执行抛错的已学日期规则和价格规则（#91、#130），读取失败的已学日期规则、价格规则和分类关键词（#134、#243、#253），读不到的连续无数据天数（#238），`scraper_runs` 没有记下的运行（#156），以及 Eventbrite 清理的计数和失败的数据库调用（#116）。自 2026-12-08
  起，每条告警还带上它的历史（`lib/health/health-history.ts`，存在
  `scrape_health_snapshots` 表里）：`NEW since the last run` 或
  `N days running`（自 2026-12-16 起，中间隔过正常运行又回来的信号写
  `RECURRING: reported on N of the last M days`，不再写 NEW，间歇性的
  封锁不会每次都被当成第一次出现）；抓取失败会标出 URL 的增减（新增的排在前面，标
  `[new]`）；另有一段 "Cleared since the last run" 列出已消失的告警。
  不过滤任何告警；历史读不到或存不进去时，邮件里会写明。自 2026-12-15
  起，这一节先给摘要：每个信号一行大白话（坏了什么、看到了什么、持续多久、
  怎么修），分在 `⛔ Needs action` / `⚠️ Watch` / `✅ No action needed`
  三档之下；选择器、样本和 URL 放到后面的 "Details"。`Needs action`
  恰好就是会让邮件标题变成 ACTION REQUIRED 的那些信号。详见
  `docs/data-pipeline.md` §2。
- `hasContent` 闸门跳过沉默运行，免得空运行也塞满收件箱。

### 2.11 运营后台 —— Admin UI

只读浏览器 + 手动触发，位于 `apps/web/app/admin/`：

| 页面 | 用途 |
|------|------|
| `/admin/scrapers` | 单源最近一次运行时间戳 + 手动触发 |
| `/admin/rules` | `date_format_rules` 浏览器 —— 拆分计数、状态过滤、`is_active=false` 的"needs review"徽章 |
| `/admin/category-keywords` | `category_keywords` 浏览器 —— 同样形状；按行展示 `source_event_count` + `created_at` + `last_used_at`（未命中则显示 "never used"） |
| `/admin/price-patterns` | `price_patterns` 浏览器 —— 同样形状；按行展示 `match_count` + `last_matched_at` |
| `/admin/review` | 标 `needs_review` 的事件 —— 提升到 `confirmed` 或人工修复。表单一开始填的是库里的时间，点 "Use these times" 才换成 DeepSeek 读到的。会去掉场次的时间，保存前先问（§2.2） |

### 2.12 影子环境审计 —— 隔离的本地 Supabase

**包装器。** `apps/scraper/scripts/audit-local.sh`。

**做什么。** 启动 Docker 隔离的 Supabase，从生产复制
`date_format_rules`，对本地 DB 跑完整的 scrape 流水线，把事件
快照到 `tmp/audit.db`，导出 recurring + occurrence sidecar，
然后拆掉（或 `--keep` 保留）。

**不变量。** 零生产写；可复现基线（默认 `SKIP_DEEPSEEK=1`）；
分支感知（审计在当前 checkout 的分支上跑）。

**常用 flag。**
- `--with-deepseek` —— 导出 `SKIP_DEEPSEEK=0` 让 DeepSeek 跑；
  仅在验证规则学习闭环关闭时使用。
- `--source mandai,nparks` —— 缩到指定源做 ~3 分钟 smoke 测试。
- `--keep` —— 审计跑完后保留本地 Supabase。
- `--skip-seed` —— 不再从生产复制 `date_format_rules`。

**输出。** audit skill（`/sg-today-event-audit`）Phase 5 跑完后
得到 `docs/audits/event/YYYY-MM-DD.md`。

**对比两份报告。** `cd apps/scraper && pnpm run audit:diff
2026-05-01.md 2026-05-02.md`（不是绝对路径时在
`docs/audits/event/` 下解析）。

---

## 3. 注释与怪癖（按源）

15 个活跃源分成 4 个工程上的群组：

1. **API-first 确定性** —— 有结构化 JSON API 给出权威
   `start_date` + `start_time` + `timezone`。
2. **API-first 多会话** —— API 返回的是系列开始而不是下一次会话。
   需要 detail 页 enrichment。
3. **HTML + JSON-LD** —— detail 页带 schema.org `Event` JSON-LD。
4. **HTML + 抓散文** —— date/time/price 只在可见正文里。最难
   长期维持正确。

### 参考表

| 源 | 群组 | 列表端点 | Detail enrichment | 主要日期信号 | 价格信号 | 显著 risk-tag |
|----|------|----------|-------------------|--------------|----------|--------------|
| **eventbrite** | API-first 多会话 | POST `eventbriteapi.com/v3/destination/search/` 两次 —— 先 `places: ["85632605"]`（新加坡），再 `q: "Singapore"`，各 5 页 × 50（`MAX_PAGES`，**chosen** 截断，每次 run 都报，#807），按 id 合并；请求体 `"expand.destination_event": ["primary_venue"]` —— 随后 `isSingaporeEvent` 丢弃非新加坡的行 | `GET /v3/events/{id}/?expand=ticket_classes` 读每个付费活动的价格和售罄状态（#865）；08:00 开始和多日 recurring 的描述，先读先开始的（`MAX_DESC_FETCHES` = 50/run，更多 = **budget** 截断，#819），随价格一起返回，只有免费活动才另外请求（#827） | `start.utc` + `start.local` + `timezone` | 在售票种的 `ticket_classes[].cost.value` | 多日 midnight-UTC 行的 per-event 内联 `callDeepSeek`；直接设 `review_status="auto_resolved"`。**不**走 `applyDateAutoFix`。高置信回答 memoize 到 `deepseek_date_cache`，下次相同输入跳过 HTTP 调用。 |
| **sistic** | API-first 多会话 | `cms.sistic.com.sg/sistic/docroot/api/events` | `cms.sistic.com.sg/.../api/event-detail?code={alias}` 拿 `event_date_notes` 排期 + `ticket_pricing` 票档列表（cap `MAX_DETAIL_FETCHES=1250`、`MAX_PAGES=40`）。详情里 `alias` 和 `event_date` 都没有时记结构警告（#575）；`{"data":[],"header":[]}` 是 SISTIC 对已撤下的活动的回答，和无需处理的 404 算在一起。一轮里超过一半、且至少 5 个详情是这种回答或 404 时，说明接口换了地址，标题升级（#601）；其他失败有一次就升级 | `event_date_notes`（EXPLICIT/RECURRING/GROUPED） → DeepSeek 内联 → `event_date` 时间-only 回退 | listing `min_price` / `max_price`；`price_min` 借 detail `ticket_pricing` 跳过仅限轮椅的票档上调（`src/lib/handlers/sistic-price.ts` 的 `publicPriceFloor`，只升不降，不超过 `price_max`） | 当 extractDateTime AND parseDateField 都漏、详情页也没有同时给出日期和时间时，通过 per-run `needsAutoFix` Set（在 `enrichWithDetailTimes` + 过期过滤之后）调 `applyDateAutoFix`。每源 DeepSeek 答案 memoize 到 `deepseek_date_cache`。 |
| **onepa** | API-first 多会话 | `onepa.gov.sg/-api/carousels/recommendation-commerce-tile`（匿名 token，每页 48 条，读到 `Meta.TotalPages`，最多 `MAX_PAGES` = 20 页：这是 **chosen** 截断，每次 run 都报，#733）。`TotalPages` 偏小时记结构警告。token 回答里没有 `access_token`，或某页没有 `Items` 列表时记结构警告；超过 `Meta.TotalPages` 的页除外（#575） | 无 | `xp.StartDate` / `xp.EndDate`（SGT 钟点，偏移写成 `+00:00`） | `xp.MinPrice` / `xp.MaxPrice`，两个都是 0 才是免费。`MinPrice` 是 0 而 `MaxPrice` 更高时，最低价按未知存（`price_min: null`）：这个 0 是幼儿、长者或居民的价，或者根本没有理由，列表不说是哪一种（#869） | 日期没有。没有行会标成 recurring。 |
| **visitsg** (STB) | HTML + JSON-LD 带 venue 跳转 | `visitsingapore.com/whats-happening/all-happenings/` | `enrichFromVenueJsonLd` allow-list 7 个 venue（Esplanade、GBTB、NatGallery、Sentosa、Kempinski、Mandai、MalayHeritage）；`ENRICH_FETCH_LIMIT=50`；venue 页加载失败 → `recordSweepFailures`，记在 `visitsg` 名下（除非被封，否则记 `scattered`，#126） | STB API `eventStartDate` → venue JSON-LD → 标"Date:"散文（最后兜底） | `cardPillCategory` "Free*" → 关键词 regex → 文案中含 `S$X` 时负向短路 | 当硬编码抽取器 + tryPricePatterns 都漏时，内联跑 `applyPriceAutoFix`。可疑分类 end-of-batch 也 memoize 到 `deepseek_category_cache`。 |
| **gbtb** | API-first 确定性 | `gardensbythebay.com.sg/.../row_listing_multi.model.tag.../page.p{N}.json`。某页既没有 `items` 列表也没有 `searchResults` 列表时记结构警告并停止翻页；第 1 页写明总数是 0 时除外（#575）。只有 `searchResults` 时改读它，并说明（#710）。超过 `MAX_PAGES` = 5 页 = **budget** 截断（#262） | Detail 页拿 "Admission From $X" / "Activity Fee $X" 散文；加载失败 → `recordSweepFailures`，这一行保留库里的票价（#574） | `info` HTML span（日期范围）→ `parseDateRangeDetailed` | Detail 页散文 | extractDateTime 返回 null 时内联跑 `applyDateAutoFix` |
| **natgallery** | Sitemap + JSON-LD | `nationalgallery.sg/sitemap.xml`，过滤到 event/exhibition 路径 | 单 detail 页 Event JSON-LD 解析 + ticket-information 块取价格 | JSON-LD `Event.startDate`（已是 SGT） | `lib/handlers/natgallery-ticket.ts` 从 "Ticket Information:" 块抽数字价格 | 长跑占位范围（`endDate − startDate ≥ 365d`）按 `unverifiable` 处理 |
| **sentosa** | Sitemap + 活动页；API 和列表页兜底 | `sitemap.xml` → 所有 `/en/things-to-do/events/<slug>/` 页（2026-12-25 有 74 页，其中 51 个未结束），每次 3 页并发，两批之间停 3 秒（平均每秒一个请求，见 `legal-compliance-audit.md`），每页请求一次。本页自己的活动在 `__JSS_STATE__` 的 `sitecore.context.pageData.dataSourceFields`（`lib/handlers/sentosa-page.ts`）；同一份 state 里的 `associatedEvents` 是**别的**活动。遇到 403 / 429，或一批全部读不到，就停止抓取；失败的页走 `recordSweepFailures`。每次运行都拿列表页的 `resultCount` 和这些页核对：列表数得更多就记 structure warning，并跳过 abandoned 检查。活动页不带 GUID，所以按网址找库里已有的行（`loadStoredRows`；读库失败则整次运行失败），新活动用 slug 作 id。活动页换了网址时仍用原来的行（`followMovedPages`，#858）。**兜底**（没有任何活动页给出活动时）：先是 API `apim.sentosa.com.sg/event/v1/eventlisting` POST，当月 + 下月，每页 9 条，按 `resultCount` 翻页（最多 `MAX_PAGES_PER_MONTH` = 10 页；更多 = **budget** 截断），至少从 2026-09-27 起它对所有未签名请求都回 HTTP 200 `{code: 500, success: false}`；再是列表页，只内嵌 `eventsResults.resultCount` 的前 9 条（**budget** 截断，#97）。每个 `success: false` 回答（第 1 页或之后的页）都记为 fetch failure（`error`，没有 HTTP 状态码）；某月各页加起来不足 `resultCount`、某页没有 events 列表、`resultCount` 缺失/非数字（API 或 JSS）、或后备页缺少状态脚本、`EventListing` 或活动列表（#710）都记为 structure warning | 无 | 活动页的 `startDate`、`endDate`（`parseSentosaDate`、`parseSentosaEnd`，只取日期）；早上 6 点前结束的算前一晚。已结束的活动只在要结束站上仍显示的行时才写。兜底路径用 API / JSS 的 `startDate`、`endDate`，由同样两个函数读取；API 给的日期不带时区，是午夜占位，日子不变 | 页面写有 "Free entry" / "Free admission" / "No ticket required"，或 `hoursDetails` 里某一段、某一项只写着 "Free" 而整页没有写价格，且不卖票；兜底路径用 `SENTOSA_FREE_ADMISSION_REGEX` | 读不出名称或开始日期的页不入库，由 `reportMissingFields` 列出。没有结束日期的页照样入库并列出，库里已有的行保留原来的结束日期。过期行清理只在 API 抓取后运行；清理的 UPDATE 失败记一条 `kind: "database"` 的结构警告，归在 "Database step failed" 下（#237） |
| **nparks** | HTML 表单编码 | `nparks.gov.sg/visit/events/EventList/`（POST form），每页 9 条，读到翻页器的最后一页，最多 `MAX_PAGES` = 30 页；更多 = **budget** 截断（#262） | 只补价格：卡片写 "Free" 或没有金额的活动都读 detail 页，每次 run 最多 `MAX_DETAIL_FETCHES` = 300 个（更多 = **budget** 截断）；加载失败 → `recordSweepFailures`（除非被封，否则记 `scattered`，#346），遇到 403 或 429 就停止读 detail 页 | `event-card-particular` 块 + `parseDateRange` | `event-card-type-cost` pill（`$X` 金额或 "Free"），再看 detail 页的票价栏（`extractNparksDetailPrice`） | 卡片无可解析日期时内联跑 `applyDateAutoFix` |
| **sportshub** (Kallang) | HTML | `thekallang.com.sg/en/things-to-do/events.html` 里的 `cardListing` JSON blob；读不到 blob 的那轮什么都不写（#293） | 每个 detail 页：日期和时间、票价、开票文字 | blob 的 `dates[]` → detail 页的 Dates 面板 → 页面上带标签的时间 | `extractKallangPrice`（锚定"Price"标签）→ `extractKallangPriceTable` | 流水线失败时内联跑 `applyDateAutoFix` |
| **esplanade** | Sitemap + `__NEXT_DATA__`（JSON-LD 兜底） | `esplanade.com` sitemap → `selectDetailUrls`：跳过结束超过 7 天（且 30 天内写过）的行，年份新的优先，`MAX_DETAIL_FETCHES` = 1200；可读页数超过上限 = **budget** 截断（会升级标题）。2026-12-06 之前上限是 200、按 sitemap 顺序截取，`/whats-on/2027/` 和 festival 页全部被静默丢掉（12 月只剩 6 个未结束的行） | 单 detail 页 | `__NEXT_DATA__` 的 `DateScheduleByDays` / `DateAndTimeItems`（ISO 瞬间）；旧版 JSON-LD `Event.startDate` | 单页（blob 分档价格 → HTML 表格） | 无。页面加载成功但没解析出活动 → structure warning（`explainEsplanadeMiss`），`[CANCELLED]`/`[POSTPONED]` 且没有场次的页面除外（只写日志） |
| **nlb** | API + JSON-LD | `nlb.gov.sg/main/api/Event/EventFilter`（POST）。回答里没有 `Results` 列表时记结构警告，`Total` 是 0 时除外；没有活动而 `Message` 不是 `API call success` 时也记（#575），某页没有 `hasNextPage` 而 `Total` 说还有更多时也记（#710）。每个月最多 `MAX_PAGES` = 40 页、每页 20 条；更多 = **budget** 截断（#262）。遇到 403 或 429 后不再请求下个月 | 无 —— API 给出权威字段 | API `eventDate.startDateTime` | `eventCharges` 数字 | 无 |
| **mandai** | HTML + 结构化 | `mandai.com/en/discover-mandai/events.html` | 单 detail 页 enrichment 取价格，通过 `lib/handlers/mandai-price.ts` | `parseMandaiDateLabels`（单日期 / 范围 / 离散 `&` / Daily）；存 `raw_date_text` | Detail 页 $ 金额（跳过 fee-context 短语） | 当硬编码抽取器 + tryPricePatterns 都漏时，内联跑 `applyPriceAutoFix`。可疑分类 memoize 到 `deepseek_category_cache`。 |
| **activesg** | HTML | activesg.gov.sg sitemap-style | 单页 | 单页 | 单页 | 无 |
| **meetup** | GraphQL | `api.meetup.com/gql-ext`（POST）—— `recommendedEvents`，每页 20 条，最多 `MAX_PAGES` = 5 页：**chosen** 截断，每次 run 都报，#807（原 `www.meetup.com/gql2`，2026-11-28 起 403） | 在线活动读自己的页面取时区，没有场地的活动读页面取国家（#893） | API `dateTime`（gql-ext 带群组的时区；gql2 盖 `+08:00`）：在线活动按时刻换算，页面 JSON-LD 相差 30 min 及以上时以页面为准；在新加坡举办的直接取钟点（#893） | `feeSettings`，没有时看描述文本 | Cloudflare 403/503 → `permanently_unverifiable` |
| **luma** | hydration JSON，只读 HTML | `luma.com/singapore` → `__NEXT_DATA__` 的 `props.pageProps.initialData.data.events`（精选热门活动，只有前 20 条）+ `CATEGORY_SLUGS` 的 12 个分类页 `luma.com/discover/singapore/<category>` → `props.pageProps.initialEvents`（每页前 25 条；地点由 URL 固定，与 IP 无关），按 `api_id` 合并。**不调 discover API：** 2026-10-20 加入的 `api.lu.ma/discover/get-paginated-events` 翻页已于 2026-12-05 删除，原因是 Luma 服务条款只允许“公开支持的接口”，而该接口不在官方文档中（`legal-compliance-audit.md` §8a）。任何页面条数达到页面上限，每次 run 都记一条 **upstream** 截断（2026-12-05：热门页、ai、tech、arts）——digest 里单独成节，不升级标题。分类页非 OK / 网络错误 → `recordFetchFailure`，缺 `initialEvents` → structure warning；热门页失败仍然 throw。分类列表按坐标 + 半径筛选 → `filterOutsideSingapore` 排除 `country_code` 不是 SG 的活动（实际出现过新山、巴淡岛）。2026-12-05 luma.com/ai 上有 75 个新加坡活动，其中 63 个不在库里；改动后 luma 每次 run 从 33 个增加到 111 个 | `enrichFromDetailJsonLd` best-effort 覆盖（展示窗口防护），先读最近开始的活动，每次 run 最多 `DETAIL_FETCH_LIMIT` = 80 页，每页隔 1.5 秒（**chosen** 截断，每次 run 都报，#835：读到第 98 页时网站回了 429）；这里或分类页遇到 403 或 429，或连续五页没有回应，就停止；页面加载失败 → `recordSweepFailures`（除非被封，否则记 `scattered`，#126） | `event.start_at`（绝对 UTC 瞬间 —— 直接用，不做时区重建） | `ticket_info.price.cents`。没有价格时看活动自己的页面（`takeFee`，#891）：正文里只写费用的那一行（“Class Fee: $45”），因为钱直接付给主办方时票写的是免费；售罄的活动列表不给价格，就读页面的 `ticket_types`。爽约费、押金、酒水的价格不算这种行。正文同时说活动免费、或者钱会退还时，两样都不写，digest 会说明。页面没读到的活动不写成免费：保留库里已有的费用，没有就留空（`_feeUnread`） | series 父容器（`event_type==="series"`）丢弃，只留子事件。只为以后的活动登记名字的页面不是活动：`dropPagesForNames` 不写入，digest 逐个列出（`kind: "no-event"`）。标题里有 waitlist 或 interest 的免费活动只是候选，先读它的页面。谁都还能登记、并且正文前 200 个字符说明了登记做什么（“this is an interest check”、“hear when new dates are announced”），才不写入。满员后开候补名单的活动保留，“Building a Waitlist That Converts” 也保留。页面没说明时，活动保留，在 Watch 里有一行。去重优先级 `luma > eventbrite > meetup`。 |

**源站把字段改名（#710）。** nlb、onepa、gbtb 和 sentosa 把整份列表交给
`reportMissingFields`（`lib/health/missing-fields.ts`），由它数出多少个活动没有
id、标题或开始时间。这样的活动不入库；以前 nlb、gbtb 和 sentosa 会把它放在抓取
当天。每个字段一条结构警告：`44 of 44 listed events have no usable
eventDate.startDateTime`。超过一半说明字段改名了：标题升级，这一行还列出那个位置
现在有哪些字段名。一半及以下进 Watch，列出活动名。字段还在、只是读不出时，带上它的
原文；超过一半时写明是格式变了，例如 sentosa 的 `startDate`（#736）。sentosa 的活动
`endDate` 用不了时照样入库，只是没有结束时间，这一行会这样写；它的活动页也这样数。
visitsg（#264）和 mandai（#594）用同一条线。库里的数据离它很远：nlb 3,739 行里没有一行缺日期，gbtb 116 行里有
2 行（2026-12-23）。

### 单源文件地图

```
apps/scraper/src/sources/{source}.ts        ← 顶层 scraper（fetch + 编排）
apps/scraper/src/lib/handlers/{source}.ts   ← 单源 date/time 解析器
apps/scraper/src/lib/handlers/{source}-price.ts  ← 非平凡时单源价格解析器
apps/scraper/tests/sources/{source}.test.ts ← scraper 测试
apps/scraper/tests/lib/handlers/{source}.test.ts ← 解析器测试
```

### 单源怪癖

#### eventbrite

- **ToS §3.1（清理过期事件）。** 每次 fast scrape 后跑
  `purgePastEventbriteEvents()`，删除活动已结束的行，不看 `status` 和
  `review_status`：§3.1 对 owner 确认过的行没有例外。有结束时间的行，
  `end_time < now` 就算结束。结束时间正好是当天零点的行，可能只是写了最后一天、
  没写几点，所以先读出来由 `isEventOver` 判断：到 12 点结束的派对删掉，今天是最后
  一天的活动留到明天（#182）。没有结束时间的行在 #580 之前永远不删，现在按网站
  自己的规则判断，即 `packages/types` 的 `isEventOver`：开始后过了
  `DEFAULT_EVENT_DURATION_MS` 算结束；从新加坡时间零点开始的行表示不知道几点，
  永远不算结束。它的 `event_occurrences` 也必须全部结束，因为 `start_time` 可能
  只是很多场里的第一场。仍标着 recurring 却没有存任何场次的行保留；这种行很少，
  因为同一轮在 purge 之前就清掉这个标记（`demoteOrphanRecurring`），之后按它的开始
  时间判断。
- **404 巡检。** `pruneCancelledEventbriteEvents()`
  软取消公开 URL 已 404 的行。只有 404 才取消；这次 HEAD 检查遇到其他
  非 2xx 或网络错误时，记为 `eventbrite` 的 fetch failure（url 是 `/e/…`
  活动页），所以出口 IP 被封会出现在 digest 里，而不是被当成"还在"。
  巡检最多 HEAD 500 个页面，零星几个失败只是网络抖动：记为 `scattered`，
  列在 Watch 里，不升级标题。只要有一个 403，或失败超过已检查页面的 10%，
  就当作被封，标题变成 ACTION REQUIRED（`lib/health/fetch-failure-stats.ts` 的
  `recordSweepFailures`，luma、meetup、visitsg、nparks、gbtb 的详情页和 sentosa 的
  活动页也用它）。
  巡检每轮最多 HEAD 500 行（`PRUNE_LIMIT`）。它先数 active 的未来行
  （`count: "exact"`）；超过 500 时按 id 排序、每 500 行一个窗口，每个
  新加坡日历日查下一个窗口，最后一个窗口不满时从排序开头补满，所以每轮都查
  500 行。总数不变时，一行最多等 `ceil(总数 / 500)` 天。id 是随机 uuid，
  窗口边界前面增删一行会让后面的行整体移位；总数跨过 500 的整数倍时轮转会
  重新开始：这时一行可能要多等几轮。这一轮还会记一条 `truncation: "budget"`
  结构警告（"404 sweep budget of 500 a run: checked 500 of N active future
  rows"），标题升级，但在 digest 标题行里排在 zero events 之后，因为总数超过
  500 时它每轮都在（#288）。以前读的是数据库随便给的 500 行，每天大多是
  同一批，其余的行一句不提。
  超过一半、并且至少 5 个页面答 404 时，是网站变了，不是真有这么多活动被删：
  这一轮一条都不下架，digest 标题升级，门槛和详情页的巡检相同（#490）。
  两步里数据库调用失败（purge 的读取和删除、巡检的读取、取消写入）不算 fetch
  failure：作为 `EventbriteCleanupFailure` 返回，带持续天数列在 Needs action
  里，标题升级（#116）。以前只进运行日志，purge 被数据库拒绝和"没东西可删"
  看起来一样。purge 把有结束时间的行和没有结束时间的行分开删：一边失败，另一边
  照样执行，digest 里既有已删除的行数，也有这次失败。
- **描述里写的日期。** 每周读法或按日期的读法读到东西时，`parseListedSessions`
  用描述里**逐个列出**的日期取代它，每个日期是一场（#266）。列表必须在描述开头，首尾
  正好是 API 的 `start_date` 和 `end_date`，标题、摘要和列表后面的文字都不能说活动是
  每周的。限制：日期**区间**保留原来的读法，即其中的一个周六或最后一天（#420，未修）；
  前面有标题行的列表也保留。
- **没读到描述的那一天保留时间（#827）。** 请求可能失败、被拒绝，或者超过上限。
  这时活动只有列表的时间，`_descriptionUnread` 把它写成文本。已存的 `raw_date_text`
  以读到描述那天列表的开始和结束开头（"2026-08-01 08:00 | to 2026-08-15 12:00 |
  desc: …"）。两个今天都没有变，`planUpsert` 就保留已存的开始、结束和场次。已存的
  时间过去之后改用列表的时间：否则活动还在列表上，purge 就会把这一行删掉。
- **一行的结束不早于它的最后一场（#612）。** 每周读法把行的结束写成下一场的结束，而每日的
  purge 按结束时间删行。“Every Saturday (5 Dec, 12 Dec, 19 Dec)”的场次是全的，所以现在
  行的结束是 API 范围内最后一场的结束。
- **`eb.timezone` 不一定是 SGT。** `toISOTimestamp(date, time, tz)`
  用 `Intl.DateTimeFormat` 把非 SGT 正确转 UTC。这里出错会以
  60-150 分钟的 wrong_time 形式暴露。
- **`q: "Singapore"` 是关键词匹配，不是地点过滤。** 从 CI runner
  的出口 IP 搜，每次约 1/3 是海外活动 —— America/Toronto 时区的
  SimpliAxis SAFe 课程在周末页面上显示成新加坡时间晚上 9 点到凌晨
  2 点；还有伊利诺伊州的麻将社、柔佛新山的展会。本地跑同样的查询
  几乎只返回新加坡活动，所以在笔记本上复现不出来。`isSingaporeEvent()`
  按信号强弱依次判断：`locations` 里的国家 → `primary_venue.address.country`
  （部分新加坡线下活动的 `locations` 是空的，例如时区填成 Asia/Jakarta
  的 Pulau Hantu 导览）→ `timezone`（线上活动唯一的信号）。2026-10-02
  用 4,966 条活动回测，没有误删新加坡活动。`expand` 必须放在请求
  **体**里 —— 这个接口会忽略 URL 上的 `?expand=`。如果一次抓取里没有
  任何结果带位置信息，会记一条 structure warning（说明过滤已悄悄退化成
  只看时区）。过滤上线前已入库的行：
  `pnpm --filter @sg-today/scraper retire:non-sg-eventbrite`（默认预览；
  `--apply` 软取消）。
- **关键词搜索的结果按调用方 IP 定位，地点搜索不会**（2026-12-01）。
  从 CI runner（美国出口）搜 `q: "Singapore"`，结果已经漂移到只剩线上
  webinar 和海外课程：digest 报 "none of 250 search results carried a
  location"，留下的 53 行全是没有场馆的线上活动；而同样的请求从新加坡
  IP 发出，返回的是线下活动（The Clifford Pier 等）。`events_found`
  从 9 月的 150 一路滑到约 53。所以 scraper 先搜
  `places: ["85632605"]` —— 新加坡的 Who's On First id，也就是每条
  新加坡结果 `locations` 里的 `country` 项 —— 这是显式过滤：从新加坡
  IP 发美国的 place id，只返回美国活动。实测 250 条里 247 条位于新加坡，
  线上 0 条。关键词搜索仍然作为第二个搜索保留，因为地点搜索不返回线上
  活动，而 `isSingaporeEvent` 是有意保留新加坡时区的线上活动的。如果
  地点搜索里没有任何一条位于新加坡，会打 error 日志并记一条 structure
  warning（`event_search.places=85632605`）；"没有结果带位置信息" 的
  告警仍然按两个搜索合起来判断。
- **多日 recurring 检测。** `daysDiff > 2` AND
  `(RECURRING_PATTERN | MONTH_IN_TITLE)` 触发描述抓取 + 解析器/
  DeepSeek 兜底。DeepSeek 调用直接在 `sources/eventbrite.ts` 里。
  高置信度回答 → 行被内存内重写 + `review_status="auto_resolved"`。
  持续失败的行保留原 midnight-UTC `start_time` 且没有 flag ——
  这条没有结构性验证兜底。
- **描述里跨午夜的场次结束在第二天（#344）。** 解析器路径改写这一行时，
  `sessionEndIso`（`lib/occurrences/occurrence-generator.ts`）把 "Every Friday, 10pm -
  2am" 的结束放在周六，规则和 `lastSessionDate` 读回它时用的一样：结束早于
  08:00 且早于开始，就是过了午夜。以前结束落在开始那天，比开始早 20 小时，
  抓取之后紧接着的 ToS 清理（`end_time < now`）在活动当天 03:00 那一轮把这一行删掉。
- **给没有钟点的活动读出开始时，去掉它 08:00 的结束（#551）。** 这种活动的开始和
  结束，接口给的都是同一天的 SGT 08:00。描述里读出的开始（解析器、DeepSeek 或
  缓存）都经过 `applyDescribedTimes` 写入；结束仍是这个 08:00、又不晚于开始时，
  结束存成空。以前它会留下：19:00 的活动在开始前 11 小时就结束，当天 08:00 起就
  显示为已结束。多日活动保留接口的结束，除非读出的开始就在最后一天：那天的 08:00
  也是占位。结束带钟点的活动保留它的结束。读出的结束不是时间（"26:00"）时，当作
  没有读出。
- **读出的开始晚于这次活动的最后一天时不用它（#581）。** 描述里的日程按当前时间推算
  下一场。活动快结束时，"Every Saturday" 推出的是活动结束之后的周六，已经结束的活动
  又显示成还没开始。不管开始是解析器、DeepSeek 还是缓存读出的，只要晚于最后一天，
  活动就保留接口给的开始和结束，也不生成新的场次，已存的场次不动（#612）。最后一天是指最后一场开始的那天
  （`lastSessionDate`）：在周六 02:00 或 00:00 结束的活动，最后一晚是周五。结束早于开始时
  不设这个限制，因为接口没有结束时间时给的是 00:00；开始和结束都是 00:00 的活动，最后
  一天整天都算。DeepSeek
  的答案达到 80 分却因此没有用上时，仍会写进缓存，所以只买一次；买的那一轮，digest
  把它列在 "Needs review" 里。DeepSeek 读出的日期早于第一天时照旧采用：这时错的
  可能是接口。
- **标题里的日期范围在开始之前就结束时，不当成这次活动的（#582）。** 接口只给一天时，
  最后一天从标题里读，例如 "(22-25 June 2026)"。2026 年的活动标题里写
  "(22-25 June 2025 cohort)"，说的是别的事。以前它让活动在开始前一年就结束，ToS
  清理在每次抓取之后把这一行删掉。现在保留接口给的结束。那个月没有这一天时也一样：
  "Ages 25-35 June 2026" 以前会抛错，那一轮的活动一行都没写入（#611）。
- **每个搜索读 5 页，这是有意选的（#807）。** 2026-12-22 地点搜索有 35 页。
  每个活动最多还要两个请求（图片和价格），而 API 限制每小时回答多少个。
  digest 每次 run 都写明每个搜索读到哪里，不升级标题。搜索还没完，某一页却走不
  下去时（空页、全是已见过的活动、没有 `continuation`），这个搜索停下并升级标题
  （`cursorCheck`）。
- **每个付费活动都会去问价格。** 2026-12-22 上限是 250 个，310 个里有 60 个
  没有价格。两个搜索合起来最多 500 个活动。遇到 403 或 429 就不再问，digest
  写明问到了多少个，其余活动保留已存的价格。
- **显示的价格是现在还能买到的（#865）。** `ticket_classes` 列出活动有过的每一种票。
  价格范围只看 `on_sale_status: "AVAILABLE"` 的付费票；一种都没有时（还没开售、
  已截止、全部售罄）才看所有付费票。`2004018833277` 以前显示 "From $390"，那是已经
  停售的一小时辅导，活动本身要 1,580。捐款和隐藏的票从不计入。加购项
  （`category: "add_on"`：停车、餐食、"Meet and Greet"）只在入场票都没有价格时才
  计入。校验器（`lib/audit/price-verify.ts`）调用同一个函数。
- **免费票和付费票同时在售时，范围从 0 开始（#869，所有者 2026-12-25 决定）。**
  有一种不要钱的入场票（`free: true`）在售，上面那个范围里的付费票（包括加购项）也
  在售时，这一行写 `price_min: 0`、`price_max` 为最高价、`is_free: false`。
  `2006239306773` 的页面写着 "Free entry"，以前却显示 $10 到 19。网站显示
  "Free – $19"（中文页 "免费 – $19"），免费筛选不包含它。免费票已售罄或不在售时不算，
  免费的加购项也不算。只给少数人的免费票也不算，按票名判断（`handlers/eventbrite.ts` 的
  `FOR_A_FEW`）："register your interest" 和 "waitlist"（之后会收到付款请求）、
  "Company Sponsored / Apply for training grant"、"H&W Subsidy (Age 60+)"、"Volunteers"、
  "LES Singapore Member"、"TVC Individual Students"、"Kids (4+)"。2026-12-25 有免费票在售的
  25 个活动里，11 个只有这种票。每个词都来自其中一张票，所以别的说法仍会通过：
  "Wealth Manager Attendee" 算免费票。全部的票都只是登记意向（"Interest Only"）时，API
  仍说活动免费，但存成没有价格（#895）：票价以后才公布。只剩免费票时，价格仍是付费票的。所有显示价格的地方都问
  `paidBesideFree`（`packages/types/src/price.ts`），它只对 Eventbrite 说"是"：别的来源的
  0 可能是幼儿或居民的价。
- **售罄也从票种读（#865）。** 2026-12-25 的 419 个搜索结果都没有
  `ticket_availability`。有一种票是 `AVAILABLE` 就写"在售"，所以票放回来时已存的
  "售罄"会结束；全部是 `SOLD_OUT` 就写"售罄"，价格保留。捐款（"Buy me coffee!"）
  和加购项不能入场，所以只剩它们时活动不算在售。其余情况什么都不说，已存的状态不变：还没开售、
  已截止、请求失败。回答里一种票都没有时，已存的价格也不动。超过一半的回答没有带
  已知销售状态的票时，structure warning（`ticket_classes on_sale_status`）说明 API 变了。
  搜索标为免费的活动不去问，状态仍是未知。
- **详情请求失败会被记录，不再读成"没有"（#289）。** 图片
  （`/v3/media/{id}/`）、票种价格（`/v3/events/{id}/?expand=ticket_classes`）
  和描述（`/v3/events/{id}/`）三个请求，以前遇到非 2xx 或网络错误直接
  返回 null，429 读起来就是"没有图片 / 没有价格 / 没有描述"，digest
  看不到。现在每次失败记成一条 `eventbrite` 的 fetch failure，一次 run
  的三种详情请求各自按一个 `recordSweepFailures` sweep 判断，这样一个
  接口全部被拒时不会被另外两个的请求数稀释：少量失败记 `scattered`，
  放在 Watch 里；任何 403，或者失败超过这一种页面数的 10%，标题升级。几个活动共用的图片只算一个页面，请求几次都一样。404 进 dead-links 一节；但一轮里超过一半、且至少 5 个页面都是 404 时，说明网址规则变了，标题也升级（#442，所有调用 `recordSweepFailures` 的来源都一样）。记录的 url 不带 `?token=`（API
  key），错误文本里的 key 也会被替换掉。价格请求失败时，这一行不带
  价格字段，`upsertEvents` 因此保留已存的价格和它的币种，不再用 null
  覆盖（不带价格字段的行不再补 `SGD` 默认值）。超过价格上限的行仍然写
  null。返回 200 但 body 不是 JSON、或者结构不是读取时预期的那样，说明
  请求本身通了，所以记成 structure warning（selector 为 `image_sizes`、
  `description.text` 或 `is_free|ticket_classes`），不记成 fetch
  failure。下载这个 body 时超时或连接断开，说明请求没有通，和响应头
  之前的失败一样记成 fetch failure。多个 sweep（三种请求、404 巡检）里
  同一错误的 scattered 行会合并，合并后的行把各个 sweep 的
  pages checked 相加。

#### sistic

- **CSR 外壳 HTML。** WebFetch 拿不到有用 body。永远走
  `cms.sistic.com.sg/.../api/event-detail?code={alias}` 拿
  date/time AND price。
- **列表可能重复一个活动、漏掉另一个。** 开始日期相同的活动，每次请求的
  排序不一样；并列刚好跨页时，会有活动不出现在任何一页（2026-12-24 的
  `life0227`）。某页出现重复活动时，会以该页边界为中心再读一次。仍有 id
  缺失时跳过废弃行检查，因为漏掉的演出可能还在售。
- **只列新加坡的演出（#872）。** SISTIC 也卖日本、澳大利亚、新西兰、马来西亚、印尼和泰国的演出，而网站上
  看不出演出在哪里。地点由 `placeOf`（`src/lib/handlers/sistic-place.ts`）判断，取下表里第一条符合的：

  | SISTIC 怎么写 | 2026-12-25 的活动数 | 在哪里 |
  | --- | --- | --- |
  | 场馆的国家是 15（SISTIC 给新加坡的 id）或者没写，并且地图坐标在新加坡，或者名字里有 "Singapore" | 278 个 | 新加坡 |
  | 场馆是别的国家，或者 id 以 `axs-` 开头，或者标签是 `Japan`、`AUS & NZ` | 7 个：日本 4 个，新山 1 个（id 和普通活动一样），"Various Venues" 2 个 | 国外；场馆文字有一行写到 Singapore 时算巡演 |
  | 场馆文字有一行既有日期、又有国外的城市 | 没有 | 另有一行写到 Singapore 时算巡演；每个有日期的行都是国外城市时算国外；否则算不清楚 |
  | 场馆文字的其他词里有国外的城市，或者地图坐标离新加坡很远 | 没有 | 不清楚 |
  | 其他 | 7 个 | 新加坡 |

  - SISTIC 写明了，才算新加坡或国外。标题不算，因为日本和韩国的艺人也来新加坡演出。
  - 光看国家不够：FOO FIGHTERS 在澳大利亚和新西兰巡演，场馆 "Various Venues" 的国家也是 15，只是没有
    地图坐标。
  - 巡演只列新加坡的那几站，不管场馆的国家是哪个。新加坡的站，就是写着 Singapore、又没有国外城市的那一行；
    日期、时间和场馆都取自那一行。票价和说明只认以 "Singapore:" 开头的行，所以不会显示别的城市的票价。
  - 不清楚的都在 Watch 里写出来，附上 SISTIC 写的那一行。地点不清楚的演出，照 SISTIC 列的样子留在网站上。
    读不出新加坡是哪一天的巡演不列。有一站读得出、另一站读不出的，列读得出的那一站。
    **录下来的活动里没有含新加坡站的巡演，也没有不清楚的**，所以这几部分用编造的例子测试。
  - **SISTIC 给新加坡换了 id 时**，几乎所有演出都会被当成国外的。所以一次抓取里，没有写明在新加坡的演出超过
    15 个（`src/sources/sistic.ts` 里的 `MOST_ABROAD`）时，一个都不去掉，也不改。摘要邮件在 "Needs action"
    下用一行写明有几个、各是什么国家和标签，标题也会升级。2026-12-25 有 7 个；之前八个月存下的 1,121 行里
    有 17 个。如果改动只影响少数几个演出，它们会从网站上消失，只能从摘要邮件里的名字看出来。
  - 摘要邮件在 "No action needed" 下写明没列的有几个，并逐个写出名称和场馆。
  - 这些 id 仍然算列表里有的，所以已存的行不会被报成废弃行。已存的 active 行没人更新，还留在网站上，
    所以 Watch 里有一行写出它，直到它变成 `cancelled`。
    `supabase/maintenance/20261225-sistic-overseas-shows.sql` 处理 2026-12-23 为止存下的 17 行。
  - **已知限制：** 在新加坡演好几晚、又没写钟点时，存成一段演期，中间没有演出的日子也算在内。id 普通的国外
    新演出，如果当天读不到它的页面，会照列表写进库；下一次抓取不再列它，由 Watch 里关于已存行的那一行写出。
    抓取不会把 `cancelled` 的行改回 active，SISTIC 用同一个 id 加了新加坡的场次也不会，摘要邮件也不提示；
    把这样的行改回来的那一句 SQL 写在脚本里。
  - 城市名用的是 `FOREIGN_VENUE_TOKENS`（`src/lib/handlers/foreign-places.ts`），也就是社交帖子的那份清单；
    帖子自己仍然会检查每个场馆。城市名要是完整的词，并且不是街名："Parish Hall" 和 "111 Penang Road"
    都在新加坡。
- **`event_date_notes` 多会话。** 三种格式：EXPLICIT
  （`Sun, 5 Apr, 2pm`）、RECURRING（工作日模式 + 范围）、GROUPED
  （多个日期组）。EXPLICIT 有一种每个演出日一行的写法
  `Sat, 01 Aug 2026: 9.30AM, 11.30AM & 2.30PM`；
  `parseMultiSessionNotes` 先于 RECURRING 读它，否则 RECURRING 会把
  `Sat,` 当成"每周六"并丢掉日期（#133）。只有当每一行带时间的文字都是
  这种行、日期真实存在、没有第二个日期、也没有票务字样（`Ticket sales
  open`、`booking closes`）时才这样读；只要有别的行，就仍按 RECURRING /
  GROUPED / EXPLICIT 读，除非整段只有日程（§2.3）。`<li>` 和 `<div>` 也算换行，结束时间取最后一场的。
  RECURRING 和 GROUPED 在一行的第一个冒号处把星期（或日期）和时间分开；如果这个冒号
  在时间里面（`Saturdays, 4:15PM`、`3 Jan 7:00pm`），时间从它自己的第一个数字开始读，
  所以 `4:15PM` 不再读成 `15PM`，即 27:00（#332）。`Session 1:10am` 仍读成编号加 `10am`：
  冒号后面是 01 到 12 时，前面的数字只有跟在星期、日期、标点或 `at` 这类词后面才算小时。
  开始时间没有冒号的区间（`10am - 12:30pm`），只要结束时间自己带 am 或 pm，就从开始时间读起。
  `730pm` 读成 19:30，`13.30PM` 读成 13:30；小时大于 23 或分钟大于 59 的不算时间。
  顺序：
  1. `parseMultiSessionNotes`（共享解析器）
  2. **`parseEventDateExplicit`** 对 `event_date` —— 处理 preview-day
     vs first-show-day 不一致：SISTIC 的 listing API 经常把
     `start_date` 设成预售/preview 日，但 `event_date` 散文承载
     权威的首演日。受 `!isScheduleText(event_date_notes)` 闸门保护，
     带宽多月 + 复杂 matinee 散文还是回到第 3 步。
     没写年份的日子以后面第一个写了年份的日子为参照，后面没有就用前面那个，
     再由它自己写的**星期**选出年份（`yearBesideDay`）。SISTIC 只在区间末尾
     写年份："Wed, 30 Dec - Sun, 14 Feb 2027" 从 2026 年开始，"Thu, 04 Dec -
     Sat, 30 Jan 2027" 从 2025 年开始。2026-12-23 存着的 1,119 个这样的开始日，
     星期全部选对。区间最多往前找六年；列表里的日子彼此相距不超过一年，顺序不限
     （"Sat, 20 Jun & Sat, 9 May 2026"）。没写星期，或没有一年对得上时，区间取能保持
     先后顺序的最近一年，列表取写出的那一年，除非相邻的那一年更近。
     星期写错会选中另一年（"Thu, 05 Jun - Sun, 14 Jun 2026" 选中 2025 年），所以
     列表的 `start_date` 也算数：取星期或 `start_date` 指出的最近一年。以前所有日子都取
     字符串里最后一个年份，会把开始排到结束之后，于是进行中的演出 `start_time`
     被挪到演期最后一天（#268），而在 `parseOccurrenceText` 的 RECURRING 边界上，
     跨年的每周活动一个场次都生成不出来（#267）。"16 May 2030hrs" 不含年份，
     "2026at 8pm" 含年份，"01 Dec 2023 - 31 Dec 2026" 也不会被读成
     12 月 23 日到 31 日（#270）。
  3. DeepSeek 内联（当 `isScheduleText` 启发式匹配时）
  4. 从 `event_date` 字段取时间-only fallback
- **`is_recurring` 保守** —— 只在 `parseOccurrenceText` 成功时设，
  避免 `is_recurring=true` 但没有 occurrence 的孤儿行。
- **场次可能写在 `event_date` 里（#531）。** 说明文字没写哪一天时，`parseDatedSchedule` 把这个
  字段和说明文字合起来读："Sat, 23 Jan 2027" 加上 "3pm & 8pm" 就是两场（#849）。只有全是写明日期的
  场次时才读。这个字段也写整段演期（`Wed, 8 Apr 2026, 7.30pm - Tue, 28 Apr 2026, 7.30pm`），
  `parseOccurrenceText` 会把它当成两场。连演两晚的音乐会，页面写成两行，`event_date` 却丢了中间的换行：
  "Fri, 8 January 2027, 7.30pmSat, 9 January 2027, 7.30pm" 是两晚各一场（#862）。只有钟点后面紧跟着
  日期时，才当成另起一行。
- **一天两场就是两个场次（#849）。** SISTIC 把这样的活动列在一天，库里以前只有第一场的时间，所以到了
  中午，页面就说晚上那场已经开始了。
- **一个活动的演期，由 listing 和详情页一起决定（#826、#844、#849、#863）。** 只演一晚的演出和演六周的
  音乐剧，listing 都写成一天，只有详情页分得出来。全部由 `pageRun` 按这张表决定：

  | listing | 详情页 | 演期 | 摘要邮件 |
  | --- | --- | --- | --- |
  | 一天 | `Daily`，开售比那天早两年以上（`asmfw2021`，listing 写 2030-12-31） | 从开售那天起 | |
  | 一天 | `Daily`，页面在那天之后还挂两年以上，最新的图片比那天早两年以上（`digitallightc`） | 从今天起 | 说明里有 closed 或 opens 时写出 |
  | 一天 | 其他 `Daily`，售票按钮写着月份，"Jan 2027" 和 "Feb 2027"（`asmmth2026`、`asmed2027`） | 从第一个月到最后一个月，并且页面还挂着；开售的下一个月不算 | 过了以后写出；开幕日不确定时写出；listing 那天在这些月份之后时、说明里有 closed 或 opens 时也写出 |
  | 一天 | 其他 `Daily`，没有写月份 | 用 listing 的，只有那一天 | 写出 |
  | 一天 | 一段演期，包含那天，或者离那天最多 7 天（`moulin0427`、`kidsfest0227`） | 用页面的 | 那天不在里面时写出 |
  | 几天 | 一段演期，和 listing 有共同的一天，但结束更晚（`khufu2027`） | 到页面写的结束 | |
  | 几天 | 只写了月份，"Jan - Dec 2027"（`cespw1116`） | listing 的演期里属于这些月份的日子 | 一天都没有时写出 |
  | 都可以 | 并列的几天，说明文字里的场次一直到最后一天 | 当成一段演期，按场次列出 | |
  | 都可以 | 别的日子，而且有疑问 | 用 listing 的 | 写出 |
  | 已经结束 | `Daily` 或 `Ongoing` | 用 listing 的 | 写出 |

  - 有疑问是指：离那天超过 7 天，或者和 listing 的演期没有一天相同；结束是同月同日、只有年份不同；
    listing 只写一天而页面超过一年；写的星期和日期对不上；不是一段演期（"21 Nov & 10 Jul 2027"）；
    页面在结束之前就下架（`publish_end_date_time`）。`wizard1226` 的下架时间晚了一年，所以光有它
    不能证明什么。
  - 没有一个字段写展览哪天开幕、哪天闭幕。listing 写的那天可能比开幕早几个星期（`asmmth2026`），也可能是
    最后一个有票的日子（`asmed2027`，写的是 2027-02-28）。所以售票按钮上的月份就是它的展期（#863）。
    展览可能在第一个月的中间才开幕：`asmed2027` 12 月 23 日开售，按钮上有一月，1 月 23 日才开幕。所以网站从
    开售（`on_sale_date`）后的第二个月列起，这里是 2 月 1 日，digest 会写出来。按钮上没有这样的月份时，用
    listing 那天。**已知限制：** 展览的头几天不会列出；提前好几个月开售的展览，会从第一个月的 1 日就列出。
  - 以月份开头、后面还有别的字的按钮读不出来，例如 "January 2027 - Special Shows"，digest 会写出来。
  - 展期到最后一个月的月底为止，SISTIC 加了下一个月，展期就跟着延长。有三个多半已经结束的展览，
    2026-12-25 的页面还写着 `Daily`，按钮上最后的月份是 2026 年 4 月和 5 月。
  - 已经开了好几年的景点，按钮只写接下来几个星期的票，不拿它们当结束。
  - 这两种活动最多存 32 天的场次（`OPEN_RUN_DAYS`），从今天或者从第一天算起，和 gbtb 的常设景点一样，
    没有 `end_time`。
  - `kidsfest0227` 的页面写了每部戏在星期几演，没写是哪几个周末。每部戏自己有一行
    （`kidsfest0227a` 到 `e`），所以艺术节用它们的场次（`showsOfFestival`）。有一部戏的页面没读到时，
    艺术节也算没读到。
  - 这不多花请求，因为 listing 没有钟点，每个详情页本来就要读。
- **详情页读不到时，库里的那一行保持原样（#844、#849）。** 光凭 listing 没有时间，也没有场次，有的活动
  连日子都不一样。所以它只能写新的行，库里已有的行一律不动，摘要邮件在 Watch 里用一行写出它们。
  页面已经没有了（404，或者 `{"data":[]}`），而 listing 还列着时，也算没读到。listing 也说已经结束时，
  这算是回答，库里那一行就结束（#127）。演期有好几天的活动，同一次抓取里会再请求一次详情页。
- **演期从下一场开始（#849）。** 以前取的是下一个有演出的星期几的时间，于是星期四晚上 8 点首演的
  音乐剧，在星期六那次抓取里变成下午 2 点开始。
  - `intan2026` 的 listing 从开售那天算起，比演出早一个月。页面的日期写的就是场次时（“Mon, 28 Dec
    2026, 9am to 11am & 3pm to 5pm”），从其中的下一场开始（#868，`isDatedByShows`）。
  - `lite_batiktotebag03` 的演期从星期四算起，而它是 “Every Friday 8PM - 9.30PM”。开始时间已经过去、
    带着钟点、那天却没有场次时，改成下一场（#903）。
- **一行到最后一场结束（#868，`endByShows`）。** 以前结束时间用的是下一场的钟点：“11AM - 12.30PM,
  2PM - 3.30PM & 5PM - 6.30PM”，最后一天到 12.30pm 就算结束了。
  - 最后一场没写结束时间时，只存日期。
  - 最后一场早于 listing 的最后一天时，仍用 listing 的日期。页面的日期写的就是场次时，到最后一场
    为止：`marklee0127` 演 1 月 8 日和 9 日，listing 列到 10 日。
- **只有个别页面用的写法，先改写再读（#868）。** `spellSchedule`
  （`src/lib/handlers/sistic-spelling.ts`）只管 SISTIC，公用的解析器不动。没有这些写法的页面，
  一个字也不改：

  | 页面上写的 | 读成 | 出现在 |
  | --- | --- | --- |
  | “10.am - 2pm” | 10am - 2pm | `letsgoeast`、`letsgosentosa`、`letsgowest` |
  | “1PM - 3PM & 4PM & 6PM” | 4PM - 6PM，条件是页面在 6pm 下架（`publish_end_date_time`） | `lite_potterypainting1` |
  | “Sun, 28 Jan”，那天是周四，演期到 Sun, 28 Feb 为止 | 演期的最后一天；摘要邮件在 Watch 里写出它 | `ans0227`、`sa0227`、`sd0227` |
  | 每个日期正上方有一行标题，没有别的行（例如 “Postponed”） | 只读日期行 | `1724160` |
  | “Door opens 1 hour before show start” | 去掉 | `piece0127` |
  | 星期几和时间写在 `event_date`，没有说明文字 | 当成说明文字 | `nila0327` |
  | `event_date` 写 “Every Sat & Sun”、“From Oct - Dec 2026: 2pm”，日期在说明文字里 | 每行日期加上年份和 2pm | `cruise0227` |
  | `event_date` 写 “Every Wed & Thu, from Jan - Jun 2027”，说明文字写时间和 “Blocked out dates” | 这些星期，去掉停演的日子 | `chinatown2027` |
- **每周的演出，有名单时按名单的日期（#899）。** 爵士现场的介绍里会有名单：
  “8 & 9 Jan – Nesia Ardi”、“• 05 December - Nesia”。只看 “Every Friday & Saturday”，四个
  活动在 2027 年 1 月 1 日都上了网站，而那天一场也没有。从今天到名单的最后一个日期，
  只留名单里的日期（`src/lib/handlers/sistic-line-up.ts` 的 `byLineUp`）。
  - 确定名单就是全部演出时，才去掉名单外的场次（#903）。否则照说明文字，每周都留着：

    | 页面 | 例子 |
    | --- | --- |
    | 每周开放超过三天 | 展览，介绍里有 “30 December – Artist Talk” |
    | 没有哪个月有两行日期 | “14 Feb – Valentine's Special” |
    | 某个月的场次里只写到一场，这个月就不动 | 一月的名单上面有一行 “31 Dec – Countdown” |
    | 某个星期几写了不到三个日期，或者不超过名单首尾日期之间场次的一半 | “9 Jan – Album Launch”、“16 Jan – Special Guest” |
    | 这样写到的星期几不超过一半 | 四个周六有嘉宾，另有一行 “Every Friday: resident trio” |
    | 有一行日期读不懂，或者别的行里提到要去掉的那天 | “15 & 16 Jan (TBC)”、“James Flynn – 15 & 16 Jan” |
    | 有一个日期不存在，或者和写的星期几对不上 | “30 Feb – Nesia”；16 日是周六，却写 “Fri, 16 Jan” |
    | 写了其他晚上也有演出，或者这几个星期几由驻场乐队演 | “All other nights: The House Band” |

  - 名单没写到的星期几，场次照旧保留：“Every Sunday – Open Jam”。“2 Jan – Sold out” 说明那天有
    演出，但不算名单里的日期。
  - 这些都按整段演期来看，不看今天还剩几场。否则 1 月 15 日那场到 8 日为止还在网站上，从 9 日起就没了。
  - 摘要邮件在 No action needed 里用一行写出去掉了哪些场次；在 Watch 里写出哪一行让名单没有用上，
    以及名单里哪个日期没有每周的演出（这天不加场次）。
  - 订票日历里也有日期，但它在排队页后面，抓取时读不到。
  - **已知限制：** 只在周六演的活动，写了三个特别场就会被当成名单（“2 Jan – New Year Special”、
    “16 Jan – Anniversary Night”、“30 Jan – Closing Party”）。没写年份的名单在页面上留了半年以上，
    会被当成下一年的。
- **年份写错的场次不要（#834）。** `lite_believermusicguitarcajon0605feb2026` 演到
  2027-03-31，页面却有一场写成 "Wed, 09 Dec 2029"，于是网站会一直列到那一天。比演期晚半年
  （183 天）以上的场次不存，也不用来定结束时间。没有别的场次时，活动就没有场次，按整段演期列出。
  摘要邮件在 Watch 里写出它。演期的结束取 listing 的 `end_date` 和 `event_date` 里较晚的一个，
  因为错的也可能是 listing。没有晚这么多的，就是页面和 listing 说法不同，以页面为准（#426）。
- **只有日期、没有时间的，不给场次写时间（#438）。** 说明文字没写每周场次的
  开始或结束时间时，场次用整段展期自己的时间。listing 往往只给展期的日期，而
  `parseSisticDate` 把日期写成 UTC 零点，也就是新加坡时间 08:00，于是每场 13:00 的
  Esplanade 导览都存成 08:00 结束。`clockTime` 把这种日期读成“没有时间”。从文字里
  读到的时间都带 `+08:00`，所以真的 08:00 会保留。
- **详情页只写了时间，不等于读到了日期（#443）。** listing 读不出日期的行先放在占位日期
  （抓取当天的 UTC 日期）上，并进入 `needsAutoFix`。`enrichWithDetailTimes` 记下每个
  详情页给出的内容，只有详情页给了日期，这一行才移出名单。以前占位日期加上 19:30
  看起来像真的开始时间，这一行就写在占位日期上，也不问 DeepSeek。读到的时间不会被
  回答冲掉：DeepSeek 只答日期时，`keepPageTimes` 把时间放到那一天上。在那之前这一行
  没有 `end_time`，因为占位日期上的结束时间会被当成已过期。详情页只写一个单独的日期
  （"Sun, 10 Jan 2027"）不算给了日期，日期列表或 "From …" 才算。DeepSeek 也读不出
  日期时，新的行写在占位日期上等人审核；库里已有、网站还列着的行保持原样，并记一条
  结构警告。`confirmed` 的行会照常写入：它的时间本来就不会变（#401），价格和票务信息可以更新。
- **per-event `upsertOccurrences` 包了 try/catch**，单事件
  occurrence 写失败不会拖死整批。这个写失败，或读该事件行 id 失败，
  记一条 `kind: "database"` 的结构警告，归在 "Database step failed" 下（#273）。
- **最低价跳过仅限轮椅的票档。** listing 的 `min_price` 是**所有**
  票档的最小值，包括只卖给轮椅用户的无障碍票档 —— dino2026 的
  listing 给出 38（即 `Wheelchair : S$38` 票档），而公众最低价是
  S$52，网站于是印出 "from $38"。`publicPriceFloor`
  （`src/lib/handlers/sistic-price.ts`）从 detail 的 `ticket_pricing`
  中排除这些票档后重新取最低价。只升不降：仅当 API 最低价**正是**
  受限票档的价格时才替换 `price_min`，绝不调低、绝不超过
  `price_max`；其他情况（或本轮没有拿到 detail 的事件）保留 listing
  的数值。
- **最低价是一个成人今天能单独买到的票（#892）。** `ordinaryFloor` 检查
  前面几步得出的数。如果它是儿童、学生、长者、会员、套票或狗的价格，是
  已经结束的早鸟价（“Early Bird until 20 Dec 2026”，或者日期写在价格上面一行），
  或者页面上根本没有这个数，最低价就改成页面上其余票里最便宜的一种。
  只抬高，绝不超过 `price_max`。
  - 页面没有别的票时不变：两张一套（`cnyws0127a`）、只有会员价
    （`lite_travelsketchingworkshop01`）。
  - 只看票名来判断谁能买：“Child (Weekday)”、“S$9 - Child / Student”。价格后面的
    说明不算，例如 “Cat 2: S$28 (children below 2 need no ticket)”。
  - 其余票里最便宜的那种也可能只卖给一部分人时，不变（#903）：一行里写了
    “Standard: S$30 / Students: S$20”、“Kids Trial Class”，或者可能是两个人一起的
    “Adult & Child”。那种票是给几个人的，或者不只是看演出时，也不变：家庭票、
    双人票、整桌、套餐、VIP。摘要邮件在 Watch 里写出这样的活动。
  - 票名里的 fee、voucher、deposit 说的是票价含什么，不是谁能买：“General Admission
    (incl. booking fee): S$25” 不变。课程套票是一个人买的：“Package of 4 sessions”。
    只有写明 early bird、promotion、super saver、introductory 的价格会随日期结束。预售、
    优先购票、持卡人专场结束之后，票向所有人开放。
  - 贵一倍以上的票，票名要写明是成人票。和 “Child: S$12” 并列的 “Family Room:
    S$45” 不是一个人的票。
  - `nyecruise1226` 在 listing 里是 S$295 到 S$315，没算 10% 服务费和 9% 消费税；页面上
    儿童票 S$353.71，成人票 S$377.69。最便宜的票正好等于 listing 最高价加上这两项
    （精确到分）时，就用这个价格，最高价也跟着算上：80 到 100 就是 S$95.92 到 S$119.90。
  - 视线受阻的座位算普通票。该不该算，由仓库所有者决定（#69 的 D35）。
  - **已知限制：** 一个活动只有一个价格范围，所以 `lite_coolcats12` 只有
    两晚卖的 S$48 会出现在每一晚上。
- **页面写 “Free Entry” 的活动算免费（#892）**，前提是 listing 没有价格：
  `lite_chinesechoralfestival9` 的最高价是 0，最低价没有写。票价那一栏不能再写别的：
  有 “Free entry for children” 或 “a complimentary drink” 时不算免费。
- **上限：** `MAX_DETAIL_FETCHES=1250`、`MAX_PAGES=40`、batch=5
  并发 detail 抓取。`PAGE_SIZE=30` 是 API 自身上限 ——
  `limit=50` 与 `limit=100` 都返回空 body。**两个上限都会自我
  告警**（`recordStructureWarning`，selector 为
  `listingPagination` / `detailFetchBudget`），因为退出一个有界
  循环与"抓全了"在日志上无法区分：`MAX_PAGES` 原本是 11
  （= 330 个事件），而上游报 `total_records: 346`，于是每轮静默
  丢掉 16 个事件、持续时长未知；而 `first=330&limit=30` 证明它们
  一直可达 —— 打头的是 "Moulin Rouge! The Musical"（实测
  2026-09-03，#60）。两条都归为 **budget** 截断：digest 的建议是
  调高上限，而不是去修选择器（#340）。listing 那一条只在翻页真的走到
  `MAX_PAGES` 时才出现：在那之前失败的页有自己单独的一行（#447）。
  不管是什么状态码，那一行都会升级邮件标题。listing 页返回 404 时记的是
  structure warning（selector 为 `events API page`，`kind: "listing-404"`），
  写明读了多少条，归在 "Listing page missing" 下，因为共用的 404 规则会把它
  说成“活动已下架，不用处理”；detail 页的 404 仍按那条规则处理。detail 那一条
  只数需要抓 detail 却没抓到的行；一行都没有时不告警（#341）。生成场次的那一步也不再请求这些行，所以超过上限的活动只用
  listing 的数据写入，没有场次日期。已入库的行如果是定期活动，而且还有今天
  （SGT）或以后的场次，就仍然是定期活动，并保留已入库的场次
  （`keepStoredRecurring`，#447）；一场都不剩时按普通活动写入，否则网站上
  看不到它。这次读取失败时，所查的活动本轮不写入，因为标记一旦存成 false，
  以后的运行也找不回来。
- **`total_records` 不可用**（缺失、不是数字，或小于第 1 页自己的行数，
  比如 30 行却写 0）时翻页不会停：在 `MAX_PAGES` 之内一直读到第一个空页，
  或第一个没有带来新活动的页，并记一条 structure warning（selector 为
  `events API total_records`），写出上游给的值和字段名（#446）。不满一页
  不会让翻页停下，因为后面可能还有。如果是 `MAX_PAGES` 让翻页停下，budget
  截断也会同时上报。废弃行检查会跳过，因为没有总数就无法证明整个列表都读
  完了。一行都没有的 0 就是真的 0。
- **`on_sale_at` / `is_sold_out_known`（#60）。** detail payload
  带 `on_sale_date`（SGT 墙上时间，**无 offset**）与
  `soldout_status`，是真实的售罄状态，而不是硬编码的
  `false`。`parseOnSaleDate` 先校验**形状**再解析，因为
  Luxon 的 `{ zone }` 只是**默认值**：带 offset 的字符串仍然
  `isValid`，但会偏 8 小时。无法识别的形状会触发 structure
  warning；字段缺失是非票务活动的正常情况，保持静默。
  `mapDetailToTicketFields` 永远返回全部三列。整批还是一个 upsert
  请求时，部分对象会污染其 `columns=` 并集，`is_sold_out not null`
  因此拒绝**整批**；#186 起 `upsertEvents` 按键集合每组发一个请求，
  部分对象只会让这批拆成多个请求。
- ⚠️ **增量门控（`loadKnownOnSaleIds`）在本源上目前省不下任何
  请求。** listing API 返回的是无时间的日期**范围**
  （`"Mon, 01 Sep - Mon, 28 Sep 2026"`），所以内存里的
  `start_time` 恒为占位值、`sisticNeedsDetailTime` 对几乎每个事件
  都为真 —— 时间补全已经选中了全部目录，门控只是它的子集。
  连续两轮都发出 330 次 detail 请求，而其中 319 个开票时间已入库
  （2026-09-03）。保留该门控是因为机制本身正确；要让它真正生效
  需收窄 `sisticNeedsDetailTime`，那是对一条已挡住两个真实日期
  bug 的规则做 MODIFY —— 作为 #60 的后续项跟踪。读已入库开票时间
  失败时，本轮会抓每个活动的 detail 页，并记一条 `kind: "database"`
  警告（#447）。

#### onepa

- **只有一个 API，不读 detail 页。** 先取匿名 token，再从
  `/-api/carousels/recommendation-commerce-tile` 读前 `MAX_PAGES=20` 页，
  每页 48 条，间隔半秒。2026-12-22 时整份列表是 39 页。这个上限是有意选的
  （`docs/data-pipeline.md` §2），所以 digest 每次都写明读到了哪里，但不
  升级标题（#733）。
- **顺序是 `TicketEndDate`**，也就是报名截止的时间，所以后面几页的活动会
  自己往前移，进入读取范围。每次都会核对这个顺序：有活动排反了、没有这个日期，
  或某一页只是重复前面的页时，这个上限改记为 `budget` 截断并升级标题（#805
  审查）。20 页大约覆盖两周，一个几个月的课程在结束前
  两周左右上网站；2026-12-24 之前只读 6 页，要到最后一周。
- **报名一截止，活动就离开列表**，有些在举办前几天就截止，所以本次没看到
  的行不报为 abandoned。
- **时间是 SGT 钟点，却带 `+00:00`。** `sgtFromUtcSlot` 把偏移改成
  `+08:00`，钟点不变。
- **价格就是 API 的 `MinPrice` / `MaxPrice`。** 两个都是 0 表示免费。
- **日期不调用 DeepSeek。** `start_time` 和 `end_time` 就是 API 的
  `StartDate` / `EndDate`。没有行会标成 recurring，所以 occurrence
  兜底也不会运行。
- **`xp.Cancelled` 是唯一的售罄信号（#404）。** 取消的活动写成
  `is_sold_out: true, is_sold_out_known: true`，于是 JSON-LD、静态
  列表和 markdown 跟卡片一样显示 "Sold out"。未取消保持未知（不声称
  InStock：列表不说还剩多少名额），但该行带 `_soldOutObserved`，
  所以 `upsertEvents` 会清掉之前存下的取消状态，而不是保留它。
- **描述以地点开头（#853）**，也就是 `Venue`，以主办社区 `Outlet` 结尾：
  "📍 Westwood Bowl (The Frontier CC) — … (The Frontier CC)"。社区会在别处
  办活动，而有正文的活动以前在网站上只写了社区。地点是给读者看的：分类、
  分类 prompt 和查重都先把它去掉（`handlers/onepa-description.ts` 的
  `withoutPlace`）。"Function Hall"、"Food Centre" 说明不了活动是什么。

#### visitsg (STB)

- **Body 文本日期不可靠。** STB 文章引用的是*公告*日期
  （如 "released 14 January 2026"），那不是事件日期。信任顺序：
  1. STB API `eventStartDate`
  2. 通过 `ctaUrl` allow-list 取 venue JSON-LD（Esplanade、GBTB、
     NatGallery、Sentosa、Kempinski、Mandai、MalayHeritage、
     NHB —— Asian Civilisations Museum / Peranakan Museum、
     Eventbrite、SISTIC）。页面上唯一的 schema.org 子类型节点也算活动，
     例如 Eventbrite 的 `SocialEvent`（#448）。有多个子类型节点时，是连演
     或巡演的各场，一个都不读。`EventSeries` 取其中新加坡的 `subEvent`。
  3. 标 "Date:" 散文仅作最后兜底
- **`ENRICH_FETCH_LIMIT = 50`** 每次运行最多读 50 个场馆页（失败的也算），
  10s 超时；失败静默跳过。超出上限的页以 `budget` truncation 进 digest（#96）。
- **描述是放在属性里的 HTML（#636）。** 先还原页面的实体、读出卡片 JSON，
  再由 `htmlToText` 去掉描述里的标签，并把描述自己的实体还原一次。
- **页面一张卡片都读不出就抛错（#120）。** all-happenings 页总会列出活动，
  所以 200 却读不出任何 `"cardTitle_t":` 卡片（改版、空壳页，或所有卡片都解析失败）
  时，本次运行以 `0 of N cards read from a B-byte listing` 失败，不再静默返回
  `found: 0`。abandoned-row 检查不运行。
- **读不出开始日期的卡片不入库（#264）。** 缺 `eventStartDate`，或它不是
  `MM-DD-YYYY` 时，以前会把抓取时间存成开始时间，卡片每次运行都显示为"今天开始"。
  它指的是日历上不存在的日子时，也算读不出；以前会顺延到下个月（#269）。
  `ctaUrl` 命中白名单场馆（`VENUE_PATTERNS`）的卡片先读场馆页，JSON-LD 给出开始
  时间就写入。其余的卡被跳过，并在 Watch 里列出（`N of M cards have no readable
  eventStartDate`，带标题和原始值；不升级主题行）。被跳过的卡超过一半时，说明 STB
  换了日期格式、只剩少数卡可读，这一行改为升级。它的 id 仍算作 seen，并作为
  `unwritten` 传入，所以它已存的 active 行会单独有一条 Watch，写明存储的开始日期，
  无论在过去还是未来，直到活动结束为止：旧代码按抓取时间存的行开始时间在过去，若有未来的
  `eventEndDate`，网站上显示为进行中。页面上没有任何一张卡能读出开始日期时（STB
  换了日期格式），本次运行以 `0 of M cards have a readable eventStartDate` 失败。2026-12-22 的线上页面
  （录制页）用的是 `MM-DD-YYYY`；手写 fixture
  `listing-embedded-cards-2026-06-21.html` 里的 ISO 日期在线上从未出现过。
- **读不出结束日期的卡片照常入库（#269）。** `eventEndDate` 超过当月天数
  （`04-31-2027`）时取该月最后一天：没有结束日期的话，演几个月的节目只会在第一天列出。
  连月份都不成立的（`15-04-2026`）没有结束日期。两种都在 Watch 里列出
  （`N of M cards have no readable eventEndDate`），除非场馆页给出了结束时间；
  超过一半的卡如此时改为升级。
- **`source_id` 是 `ctaUrl` 路径的 slug，不含网站域名。** 已存的行
  依赖它，所以保持不变。有两种链接会让不同网站的卡拿到同一个 id，
  第二张随后被 upsert 的批内去重丢掉（#263；2026-12-22 的 D23
  Asia）：链接路径里没有 ASCII 字母或数字的卡，例如链到网站首页的卡
  （id 为 `""`），现在用网站域名作 id（`d23asia-com`）；两个网站的卡
  路径相同时，一张保留原 slug，另一张在前面加上域名。原 slug 归库里那一行
  所属的活动，不随当天的列表顺序变（#453）：每次运行先读这些 id 已存的
  `source_url` 和 `title`，读不到就让这次运行失败。先看列表里有没有那一行
  原来那个网站的卡；没有时，标题和那一行相同的卡算同一个活动换了网站，沿用
  原来的行。库里还没有行时，第一张卡拿走原 slug。以域名开头存的活动
  （`b-com-events`）只要网站不变就沿用这个 id；换了网站会新建一行，旧行按
  “被弃用的行”报出。没有 `ctaUrl` 的卡用标题。
- **Body 文本价格 fallback** —— 当 venue 页 JSON-LD 没 `offers` 时，
  `extractBodyPrice()` 沿用 audit 的 `observeGenericHtml()`
  （`lib/audit/price-verify.ts`）模式：og:price meta tag
  → tier-anchored（"$12 for Singaporeans / $25 for Foreign
  Residents"）→ "Tickets from $48" → free-admission 标记 →
  孤立 `$X`（带 noise-phrase guard 排除 "minimum spending of $50"）。
  永远不覆盖 JSON-LD 给出的价格。"$5 off"、"$5 off your ticket" 是折扣不是价格，
  但 "$20 off peak"、"$15 off Broadway" 是价格。这条读法只属于抓取，所以同一个
  页面审计脚本和抓取可能不一致（#449）。页面上任何地方写着 "Free admission" 都
  读成 0，包括只有儿童或会员免费、或只有停车免费的页面（#449，仍未修）。不要再加
  “判断这句话说的是谁免费”的规则：试过的每一条，遇到下一种写法都会把免费活动读成
  收费。代码类 `<script>`
  先去掉：SISTIC 活动页不显示价格，内联脚本里的 RSC 引用 `"$1"`、
  `"$17"` 曾被存成 SGD 1-17（#345）。JSON 数据脚本仍然读：录制的
  Sentosa 页面在 `__JSS_STATE__` 之外没有正文。
- **`isVisitSgFree()`** 用 3 个信号按优先级：
  1. `cardPillCategory` 含 `Free Programmes` / `Free Events`
  2. 关键词 regex（`free`、`complimentary`、`no charge`、`foc`）。
     `free-roaming`、`free-flow` 不算；"free and ticketed programmes"
     只有一部分免费，也不算（#478）
  3. **负向短路** 当标题或描述显式含 `S$X` / `SGD X` / `$X` →
     返回 `false`。#511 之前，前面是空格的 `$` 读不到（"Free gift with
     every $50 ticket"）。"$2 off drinks" 和 "Win $1,000 in prizes" 不算价格
- **Upsert 价格优先矫正。** DB 中非零价格永远战胜乐观的 free flag。

#### gbtb

- **单边 "Until X" 检测。** `parseDateRangeDetailed.kind === "until"`
  保留 DB 中历史 `start_time`；如果 DB 没行，就坍缩到结束日
  让重复 scrape 幂等。这次读取出错时，整次运行在写入任何数据之前
  失败（#95）：把出错当成"没行"，一次超时就会用结束日覆盖真实的
  开始日，之后每次抓取都会保留它。
- **全称月份。** 每种语法（range、until、from、single）都能读
  "31 March 2026"，也能读 "31 Mar 2026"。读不出时文本会落到共享
  解析器，它把区间或 "Until" 的结束日当成开始日。
- **日历上不存在的日子（#598）** 从文本里去掉，在 Watch 里列出，再读文本里的下一个
  日期。没有别的日期时，行留在今天等 `applyDateAutoFix`，不生成场次：否则场次会从
  今天开始。这种文本，以及从所写年份的前一年开始的范围（#599），由 scraper 直接问
  `handle()`，不走 pipeline（`GbtbDateResult.settled`）：为 gbtb 学到的规则排在
  前面，其中一条会把最后一天的年份给第一天。
- **写错的年份（#868）。** "Sat, 26 Dec - Sun, 27 Dec 2027" 的两个星期几都是 2026 年的，
  所以 `inYearOfWeekdays` 在读文本之前先把年份改成 2026，存下的 `raw_date_text` 也是
  2026。每个这样的活动都在 Watch 里列出。星期几也可能是从去年的页面留下来的，这时改到
  前一年，活动就从网站上消失了。所以档期在前一年已经结束超过 30 天，或者写的那一年离今天
  更近时，不改年份。
- **`info` 里没有任何文字（#710）**：活动不入库，已存的行算作 `unwritten`，不算
  abandoned。以前它每次运行都被改到当天。
- **`info` 里没有日期，也不是下面几种写法**（"Ongoing 9.00am - 9.00pm
  18 Marina Gardens Drive"，kind `"fallback"`）：`handle()` 把它放在抓取当天
  的 SGT 日期，带上营业时间，每次抓取重新计算。它不进 `applyDateAutoFix`：DeepSeek
  只能按当前时钟回答，而答案缓存 60 天会一直重放那一天，第 2 天行
  就又结束了（sistic 的 `hasCalendarDate` 门是同一个教训）。#88 之前
  它被写成 UTC 日期，03:00 SGT 抓取时就已经结束。
- **`info` 里有解析器读不出的日期**（"Sat, 13 Mar"，没有年份；kind
  `"fallback"`）：`handle()` 返回 null，条目继续走共享解析器，再进
  `applyDateAutoFix`。在它给出答案之前，行落在 SGT 今天的 SGT 零点，
  没有结束时间。
- **文字里写着周期的展期，它的 `is_recurring`** 通过
  `shouldGenerateOccurrences` → `parseOccurrenceText` →
  `generateOccurrences` 生成 occurrence。
- **没有结束日的每周活动**（`Every Thurs 7.30pm`、`Ongoing Wed - Fri: 4.00pm …`）：
  `parseDateRangeDetailed` 给出 `weekdays`，`showsAhead()` 给出从今天起 32 天里的
  每一场，每次抓取重新写。以前只有下一场，更后面的几周网站上看不到（#689）。只有整段
  文字都由 `WEEK_WORDS` 组成时才这样：星期几、钟点、园区里的地名。旁边还有日期、
  “fortnightly”、“No shows on Mondays” 或新地名时，只留下一场，日报的 Watch 一栏
  会引用这段文字：那个词如果不限制场次，就把它加进去。下面的 "Daily" 也按这条规则。
- **某段时间改用别的钟点的每周演出**（Borealis：`Every Sat, Sun & Mon
  8.00pm - 8.30pm From 27 Nov 2026 - 3 Jan 2027: 9.05pm - 9.20pm`）：
  解析器把这段时间作为起止返回，对所有源都一样，里面每一场都用这段时间的
  钟点。以前这段时间的最后一天被读成唯一的一场（#662）。后面还有别的日期时，
  不算这种写法。
- **只写 "Daily" 或 "Ongoing" 和钟点、没有日期**（Garden Rhapsody；Cloud Forest 的
  `Ongoing 9.00am - 9.00pm`，kind `"daily"`）：网站上每天都有它，其中 "Ongoing" 是
  所有者 2026-12-24 的决定。行从今天开始，整个活动没有结束日，
  `showsAhead()` 给它从今天起 32 天的每一场，和 mandai 一样
  （`OPEN_RUN_DAYS`：首页日期选择器能选到的最远一天，#709），每次抓取
  重新写。文字里写了星期几时，"Ongoing" 不等于每天："Ongoing 10.00am - 5.00pm Tue - Sun
  Flower Dome" 一周六天，和 "Ongoing Wed - Fri: 4.00pm" 一样。"Additional show(s) at …" 前面的日期是加场的日子，`ADDITIONAL_SHOWS` 在读
  任何日期之前先把它们去掉。以前第一段加场日期被读成整个起止，这段日期一过活动就从
  网站上消失（#681）。`showsAhead()` 把加场放到各自的日子上（#868）；日子读不出的加场在
  Watch 里列出。星期几不看，没写年份的日子用它前面最后写出的年份。
- **非免费事件的 detail 页价格 enrichment**（cap 100/run）。
  免费事件跳过（省带宽）。

#### natgallery

- **Sitemap + JSON-LD 流水线**（无列表 API）。把 sitemap.xml 过滤到
  `/sg/en/(exhibitions|talks|workshops|festivals|guided-tours)/[slug].html`，
  然后单 detail 页过 `lib/jsonld/jsonld-extractor.ts` 取 Event JSON-LD。
  艺术节的 `/festivals/[slug]/programmes/*.html` 子页也读：Light to
  Night 2027 的主页没有 Event JSON-LD，子活动页才有。
- **只收新加坡的活动（#895）。** 美术馆也会列出在国外办的展览。这种页面的
  `location.name` 写着场馆（"Shanghai Art Museum, …, Shanghai, P. R. China"），
  下面的地址却是美术馆自己的，所以 `placeAbroad` 看名字，城市名单用
  `lib/handlers/foreign-places.ts`。名字里有美术馆、它的两座楼（City Hall、
  Supreme Court）或 Padang 时，就是在馆内，哪怕展厅以某个城市命名。
  这种在国外的活动放进 `leftOut`，digest 会列出它。
- **子活动另有自己的页面时只写一次**，以自己的页面为准：标题和开始日期
  相同；自己的页面已结束被跳过时，看 slug 是否相同。艺术节页写出的场次会
  交给自己的页面那一行（#864）。以前按子活动存下的
  那行不再更新，digest 会把它列在 Watch（"repeat an event that this run
  wrote under another id"），直到活动结束或那行被隐藏。
- **已结束的活动不再重读。** sitemap 保留所有过去的活动（2026-12-23
  的 262 页里有 223 页），所以库里那行已结束的页面会跳过
  （`loadEndedRowIds`，每 30 天重读一次）。没有 `end_time` 的行是仍在
  展出的展览，多场次活动的 `end_time` 只是第一场的结束时间，这两种每次
  都读。
- **被拒就停。** 2026-12-24 全部 262 页失败（253 次 HTTP 429），当时
  仍在继续请求。现在遇到第一个 429，或整批都没加载成功，就暂停 60 秒，
  再次被拒则 120 秒（站点给了 `Retry-After` 就按它，最多 180 秒），
  然后重新请求没读到的页面。0 个活动一律算抓取失败，不算"平静的一天"；
  sitemap 答 200 却没有一个活动页地址（验证页、网址改版）也一样。
  CI 日志那一行带有拒绝响应的响应头，用来区分是 Cloudflare 还是
  Adobe CDN 在限流。
- **JSON-LD 无 `offers`/价格。** `lib/handlers/natgallery-ticket.ts`
  从 "Ticket Information:" 块抽价格（单一金额或范围、单一 OR
  free admission/foc/no fee）。块缺失时，**tier-anchored 回退**
  扫渲染后的 body 找 "$28 Group Discount" / "$30 Concession" /
  "$35 Standard" / "$100 per participant" 这类模式 —— 锚定
  tier 词汇，让无关的 `$5 off` 优惠券不会污染价格。
- **占位范围。** 很多事件 JSON-LD 给出年级长范围（"ongoing"）。
  审计检测 `endDate − startDate ≥ 365d` 并标 `unverifiable` 而
  不是 `wrong_date`。爬虫会清空这种 `end_time`
  （`looksLikePlaceholderEnd`），除非页面自己的 "When:" 一栏把日期
  范围收在同一个 SGT 日（"9 Jan – 14 Mar 2027"）：那就是真实展期，
  保留结束时间（#429）。结束时间被清空的行，开展第二天起就从网站上
  消失。年份 ≥ 2099 的，即使写在 "When:" 里也照样清空。
- **每周导览。** 开始时间是占位（SGT 午夜，或展期首尾都是 08:00
  或 23:59），并且
  "When:" 写了星期和钟点时，这一行存成系列活动。场次从今天排起，还没
  开展的从开展日排起（#508），排到展期结束。展期结束前已经没有场次的，
  保留最后那一场（已过去），导览就不会一直显示到展期结束（#435）。
  开始是 08:00 或 23:59 占位、一场又超过 4 小时，那是展览的开放时间，仍
  存成一行。首尾都是 23:59 又仍是一行的，开始存成第一天的零点，表示钟点
  未知；结束不动，只有年份 ≥ 2099 的照上面清空（#774）。
- **钟点写在单独一栏（#864）。** 艺术节的页面把 "When:"（"16, 23, 30 Jan
  2027"）和 "Time:"（"8–9pm"）分成两块，JSON-LD 只有第一天和最后一天。
  `readProgrammeSessions` 给每一天的每个钟点各生成一场；这一行从第一场开始，
  到最后一场结束为止。每天都开放的装置作品（"Mon–Thu, 10am – 7pm | Fri–Sun,
  10am – 11pm"）写的是展览的开放时间，和上面一样保持一行；有几天不开的才保留
  各场。两段文字都要能读到底，而且互相一致；否则这一行仍是一段没有钟点的日期，
  digest 在 Watch 里写出它。"All day" 不算钟点，也不写进 digest。节目页上找不到
  这两块时是 structure warning（`programme hours`）：页面标记变了。

#### sentosa / esplanade / nlb / activesg

- 标准 JSON-LD 或 API 驱动源。少有问题。
- nlb：表单编码 POST API；给出权威 `eventStartDate` + `eventCharges`。
  描述是 HTML：先由 `htmlToText` 去掉标签、还原实体，再截到 500 字（#636）。
- esplanade：每个 detail 页读 `__NEXT_DATA__` 活动节点（JSON-LD Event
  兜底），按需从 STB 的 `ctaUrl` allow-list（指向 Esplanade 时）触发
  enrichment。每次 run 跳过已结束的行、年份新的优先；旧的 200 页上限为什么
  藏掉了 2027 和 festival 页，见 `docs/data-pipeline.md`（"Esplanade's
  detail budget"）。页面列出的每一场都存成场次，各有日期和
  钟点；两天以上的，这一行就是系列活动（`showsOf`，#503）。只有一天的也写场次，
  这样取消的那晚会从网站上消失。展览也按天列出，但是全天，或每天超过 6 小时，
  仍存成一行，不写场次。某一场的日子在日历上不存在时，只丢掉那一场；页面没有别的
  开始时间时，这一页不入库，在 Watch 里列出（#598）。sitemap 里没有一个
  `/whats-on/<年份>/` 网址时，这一轮算失败（#734）：那是维护页，或网站搬了活动页，以前
  只当成 0 个活动。
- sentosa：2026-12-25 起读 sitemap 里的活动页。在那之前约三个月，API
  开始拒绝未签名请求，每次运行只看到 51 个活动里的 9 个。不要从活动页的
  `associatedEvents` 取日期：那是别的活动。
- sentosa：活动页换了网址时，活动仍用原来的行（#858）。sitemap 里可能还是旧网址，
  打开后跳转到新网址。不跳转时，按标题和开始日期去找：只有恰好一个没有行的页面和一个
  没有页面的行两者都相同，而且站上正显示这一行，才沿用。拿不准时写新的一行，旧的那行
  报为 abandoned。新活动用了别的行搬走后留下的网址时，它的 slug 可能已经是那一行的
  id，这时 id 用 slug 加一个数字，例如 `zumba-2`。
- sentosa：没有后备会再读它的日期，所以 `startDate` 在日历上不存在的活动不入库，在
  Watch 里带标题列出（#598）。`startDate` 写的不是日子时也不入库，例如 `TBC`，或没填
  日期时的 `0001-01-01`：由 `reportMissingFields` 带原文列出（#736）。以前这样的活动
  从抓取当天开始，每天往后挪。它的 id 仍算见过，清理旧行时不动已存的行。`endDate`
  缺失或写的不是日子时，只丢结束时间：活动照样入库，也用同样的方式列出。没有结束时间
  的活动，网站只在第一天显示，所以已经开始的活动会从网站上消失，以前没有任何提示：
  2026-12-24 还没结束的 31 行里有 29 行已经开始。所以活动没有结束日期时，库里已有的行
  保留原来的结束日期，走兜底路径时也一样（`onStoredRows`，#858）。

#### nparks

- **表单编码分页 POST。** 需要 `X-SF-ANTIFORGERY-REQUEST: 1` 头。读到翻页器
  写明的最后一页（2026-12-22 是 17 页），每页间隔半秒。
- **日期 + 时间只看卡片**：都来自 `event-card-particular` 块。日子在日历上不存在的
  卡片和读不出的一样，留在今天等 `applyDateAutoFix`（#598）。
- **卡片的属性是 HTML（#636）。** 标题和图片地址都取自属性，所以要把其中的
  实体还原一次（`decodeEntities`）。以前网站显示 "Coco &amp; Friends
  Programme"，图片地址里 `&#39;` 的 `#` 会把网址截断。没有路径的卡片用标题
  生成 `source_id`，仍用页面上的原文，所以已存的 id 不变。
- **detail 页纠正价格。** 卡片上的 "Free" 有时是错的（"June School
  Holiday Programmes" 实际 $60-$72），所以卡片写 "Free" 或没有金额的
  活动都会读 detail 页，由 `extractNparksDetailPrice` 从票价栏取费用。
- **detail 页加载失败会被记录（#346）**，经 `recordSweepFailures` 记为
  `nparks` 的 fetch failure：除非是被封（有 403，或失败超过页面的
  10%），否则记为 `scattered`。以前详情页全部被拒的一轮，看起来和“没有
  一页写着费用”一样。这时卡片的 "Free" 也不会清掉之前存下的费用：行带
  `_feeUnread` 标记，`upsertEvents` 保留已存的价格、币种和
  `is_free: false`。没有存过费用的活动，在页面加载成功之前仍然写卡片的
  "Free"。遇到 403 或 429，这一轮就不再读 detail 页；列表页遇到时，一个
  detail 页都不读。没去读的活动，和超过 `MAX_DETAIL_FETCHES` 的活动，都
  同样打标记。
- **页面打开了但没有票价，同样算没读到（#441）。** 每个活动页都有票价栏
  （2026-12-23 实测 49 页全有）；票价栏里既没有费用也没有 "Free" 的，是
  用 200 返回的 "Page not found" 或维护页。这一行同样打标记，结构警告在
  Watch 里列出这些页面；超过一半时升级标题，因为那说明页面改版了。卡片
  完全没写价格时，之前存下的“免费”也会保留。
- **`parseTime` clamp。** NParks 列表偶尔会浮出 `30:00PM` 这类
  畸形时间。Postgres 拒收 `T30:00:00`；scraper 把它 clamp 到
  `[0, 23]`。
- **`extractNparksCostPrice`** 读第一个 `event-card-type-cost`
  pill —— 在 `normalizeEventType` 剥掉之前保留 `$55.05` 风格金额。
- **`parseDateRange` 读不出日期的卡片**（"Ongoing 09:00AM -
  05:00PM"）：`parseDateRange` 返回 null，`handle()` 返回 null，条目
  进 `applyDateAutoFix`。在它给出答案之前，行落在 SGT 今天，带上卡片
  的时间。#271 之前解析器返回 UTC 今天，`handle()` 把开始日等于它的
  当成“没有日期”。03:00 SGT 抓取时 UTC 日期还是昨天，所以前一天开始
  的活动被交给共享解析器，按每周读法写坏；读不出日期的卡片落在昨天，
  已经结束。

#### sportshub

- **卡片文本 + JSON-LD detail。** 卡片给出日期 + venue；
  `parseDateString` 处理 "31 Jan 2026 - 2 Feb 2026" / "4 Apr
  2026" 格式。
- **detail 页同时 enrich 价格 AND 时间。** 卡片 `dates[]` 里的一天没有
  钟点，存为 SGT 午夜（#183；以前存 UTC 午夜，网站显示成 8:00 am）。
  读完日期栏后开始时间仍是午夜时，按下面的顺序问页面的其余部分，第一个
  钟点算数（`lib/handlers/sportshub-time.ts` 的 `STRATEGIES`）：JSON-LD →
  “Event Time” 卡片写出连演各晚时取第一晚 → “Event Time” 卡片 →
  **页面带 `tkg-text-card` 卡片时到此为止** → 正文里的 "Show Time: 7.30PM" →
  "Doors open time" 之后的第二个钟点（钟上没有的钟点会让查找到此为止）→
  每日营业时间 → "held/scheduled/happening at … at 8pm"。该文件开头列出了
  写入 `start_time` 的每一步。
- **`extractKallangPrice`** 锚定字面量 "Price" 标签 —— 忽略 body
  里 $10 这类金额（那是 Stadium 的标准 non-refundable fee，不是
  门票价格）。它先于座位类别的票价表。"Ticket prices starting from $148"
  没写最高价，所以放在票价表之后最后才问，记作 148 到 148。
- 🚨 **任何读取器都看不到页尾其他活动的卡片（#836）。** 每个活动页的末尾
  都有一个 `div.cardcarousel`（"You May Also Like"），里面是另外三场演出
  和它们的票价、钟点。`kallangOwnPart` 在读取任何内容之前先把它切掉。
  2026 年 12 月其中一张卡片是 ENHYPEN 的 "priced from $168 to $388"，
  列表上的 23 场演出全都存成了这个票价。
- **页面里没有这个块时，一句正文都不读（#836）。** 这时页面标记变了，或者
  页面只是空壳，那些卡片可能在任何位置。只读卡片里绝不会有的东西：票价表、
  日期栏、“Event Time” 卡片。库里的票价和开票时间保留，digest 要求处理
  （一条 `div.cardcarousel` 结构警告）。在录下的 32 页上把这个块改名后，
  没有一个日期、钟点或票价来自那些卡片，也没有丢掉任何钟点。
- **页面没写票价时，清掉库里的旧票价（#836）。** 不带票价键时 upsert 会
  永远保留旧值，所以 `applyPrice` 写 `null`：表示票价未知，不等于免费
  （`is_free` 来自卡片的 `priceType`）。三种情况保留库里的票价：页面没抓到；
  页面里既没有 `div.cardcarousel` 也没有票价表；或者 "Ticket Prices" 下面
  有金额但没有读取器认得，这时记一条 `Ticket Prices` 结构警告。
- 🚨 **上游 2026-08-24 改了 slug 生成口径，遗弃了旧行。** 新口径把
  标点**逐字符**替换、不再折叠连续标点，所以 `'Arirang'` 产生两个
  连字符：`bts-world-tour-arirang-singapore` 变成
  `bts-world-tour--arirang--in-singapore`。由于
  `UNIQUE(source, source_id)` 把 slug 当作永久身份，upsert 建了
  **新行**、旧行再也不会被碰 —— 而旧行仍是 `status: "active"`、
  `start_time` 仍在未来，于是继续对外展示、永不更新。2026-09-03
  实测有 9 行（BTS 已 71 天未更新，日期还与实时列表差一天），且是
  **偶然发现**的，没有任何告警提到过。现在每轮读到 AEM blob 的
  sportshub 抓取结束都会由 `reportAbandonedRows` 报进 digest；读不到
  blob 的那轮跳过检查并记一条 Watch 行（#242）。修复用
  `pnpm --filter @sg-today/scraper retire:abandoned -- --source
  sportshub`。完整机理、安全属性、以及为什么这个修复不能写成
  maintenance SQL：`docs/data-pipeline.md` §5。
- **还没有日期的卡片是"仍在列表上"，不是"被遗弃"（#294）。**
  `dates` 为空（"To be announced"）的卡片不产出行，但它的 id 仍算作
  seen，所以库里对应的行不会被误报成 slug 变更。这一行也不会被更新，
  网站上仍显示旧日期：若它是 active 行且活动还没结束，digest 会在 Watch 下
  点名它并写出库里的开始日期（`N active rows are still listed, but
  this run read no start date for them…`），标题不升级。`readSportsHubLiveListing` 把
  这种卡片算作 seen，但从不交给 `pairAbandonedRows` 配对，所以
  `retire:abandoned` 不会为了一张从未写入的卡片去取消旧行。
- **不存在的日子或钟点不入库（#777）。** 卡片 `dates[]` 里日历上没有的日子
  会去掉，并在 Watch 里列出。一个真实的日子都不剩的卡片不产出行，和还没有日期
  的卡片一样，也不打开它的详情页。钟上没有的钟点（`45PM`、`11.75AM`）不采用。
  写在日期栏里时，日期栏就只有日子、没有钟点；写在正文里时，在 "Doors open
  time" 之后查找到此为止，在别处则接着问下一处。以前
  这样的开始时间会让整轮中断，或者让数据库拒收同一个请求里的所有行。
- **读不到 AEM blob 的那一轮什么都不写（#293）。** 该页面上的卡片，或者
  旧的 `/events` 页面上的卡片，仍然能说出有哪些演出（`showsOnCards()`），
  但旧列表页的 slug 是旧拼法，卡片的内容也比库里的行少。写进去就会给同一场
  演出多加一行，或者把库里的时间和票价冲掉。所以这一轮不打开活动详情页，
  found 为 0，算作断更的一天，并只记一条 Watch 行：卡片里有几场演出，其中
  哪些在库里没有（先按 id、再按标题比对）。这些演出等下一轮读到 blob 时写入。
  **绝不能两个列表页都写**：每场演出都会以两种 slug 各存一行。
- **多场次系列赛按场次各存一行（2026-11-06）。** 当 detail 页的价格表
  每个已标日期的场次占一列（Mizuho Blue Challenge：
  `Singapore VS Paraguay | Japan VS Brazil | …`）时，
  `splitKallangSeries`（`lib/handlers/sportshub-match-split.ts`）把
  系列行替换成每列一行：`source_id` = `<系列 slug>-<YYYY-MM-DD>`，
  标题 `<系列标题>: <对阵>`，开始时间取当天的 Event Time 条目，价格只取
  该列。列到日期的映射只认证据 —— 页面上以该日期开头并写出对阵的行，或
  表头里自带的日期 —— **绝不按位置**；票档列（`Early Bird | Regular`）
  和常见的两列 `Category | Ticket Prices` 表都不动。映射出的日期必须与
  Event Information 的日期完全一致，否则保留系列行并报 `matchSplit`
  告警。旧的系列行随之被遗弃：`reportAbandonedRows` 会报出它，
  `retire:abandoned` 会把它配对到某个场次行（它的实时读取器
  `readSportsHubLiveListing` 会抓 detail 页，因此能看到拆分后的 id）。
  要在**第一次写入场次行的抓取之后**再跑 retire。
- **日历行的行格式**（`lib/handlers/sportshub-dates-panel.ts`）。
  已覆盖：日期列表（`28 & 29 Nov 2026`、`17, 19, 20 & 22 Dec 2026`）、
  范围、前置星期、前置 `Label:`（`NCT 127: 18 Oct …`）、合并 `<p>`
  与 `<br>` 分隔的多行、结尾的 `, 12pm to 7pm` 时间对，以及
  2026-11-30 起的只有开始时间的 `, from 7pm`（结束时间留空；
  The Kallang Waterfront 跨年），以及 2026-12-15 起不带 `from` 的裸开始
  时间 `, 8pm`（Legacy Bumantara）；优先级：时间对 > `from` > 裸时间。开放窗口 `Label: Now till|until <date>`
  永远不会被展开成日期（那等于凭空造日子）。2026-12-01 起，如果窗口在
  该栏**第一个活动日之前**就结束，就判定为活动前的抽奖/报名窗口，跳过且
  不告警（Kallang Countdown Draws：`Fireworks Viewing Deck: Now till
  15 Dec 2026` 在 `The Kallang Pass: 31 Dec 2026` 之上）；如果窗口延伸到
  某个活动日，它可能就是活动本身的档期，所以仍保持 `unrecognised`；窗口
  是该栏唯一一行时，仍然报 "no date parsed"。
- **日期栏只有一天时，演出就是单场（#779）。** 卡片可能还列着已经过去或取消的
  日子，网站会在那些天列出演出，真正那天反而没有。现在会去掉卡片的场次，
  `raw_date_text` 也换成日期栏的那一天：没有钟点的演出会去问 DeepSeek，而它会从
  "6, 13 & 20 Mar 2027" 或 "6 - 8 Mar 2027" 读出旧的日子。日期栏读不出时，仍用
  卡片的几天。
- **连续多天、没有钟点的活动，结束时间是最后一天（#499）。** 日期栏写
  `8 - 10 Jan 2027`、没有时钟行时，存成 1 月 8 日到 10 日，首尾都是新加坡
  零点，也就是“只有日期”的写法。2026-12-23 之前最后一天只靠 DeepSeek 补，
  没有它的答案时，站点只在第一天列出这个活动。
- **连续多天、钟点不在日期栏里的活动，仍然是每天一场（#516）。** 日期栏写
  `29 & 30 Jan 2027`，钟点写在 “Event Time” 卡片里（`8PM`）或由 DeepSeek
  读出时，按列出的每一天各存一场，和日期栏自带时钟行的做法一致。结束时间带
  钟点的保持一条活动不变，那是每天的开放时间。结束时间是最后一天零点的，只
  表示日期，不算有结束时间。DeepSeek 读出的第一天或最后一天和日期栏不同时，
  保持 DeepSeek 的日期不动。2026-12-23 之前这类演唱会只存第一晚。
- **“Event Time” 卡片按日期写钟点时，这种连演的每一晚用自己的钟点。** 线上
  的三种写法都能读（`kallangRunClocks`）：日期在钟点上方（Mizuho 的
  `14 November 2026` / `6:15PM`），日期在冒号前（Jay Chou 的
  `9 & 10 Jan 2027 : 7:30PM`），日期在上一项的底部（Mizuho 的
  “Doors Open Time” 卡片）。卡片没有写到的那一晚存成 `00:00`，也就是
  “只有日期”。卡片上只有一个钟点、没有别的文字时（`8PM`），每晚都用它。
- **卡片要么整张读懂，要么完全不用。** `13th and 14th Nov` 能读，缺的年份取自
  档期，`TBC` 表示那一晚的钟点还没公布。只要有别的文字，整张卡片就算读不懂：
  `Day 1`、`Doors open`、`13 Nov & 14 Nov 2027`、`12 13 & 14 Nov`（少一个
  逗号）、档期以外的日子（多半是年份写错）、同一晚出现在两个标签下、钟点不晚于
  它上面的那一个、页面上有第二张时间卡片。读不懂时，第一晚保留按晚读卡片之前
  就有的钟点，也就是卡片上的第一个，其他晚只存日期。卡片按晚写钟点，而页面的结构化数据或
  DeepSeek 给第一晚的钟点和它不同时，也这样处理；卡片只写一个钟点时，每一晚
  都存结构化数据或 DeepSeek 的钟点。不要为其中某一种文字加
  特例：每一种只读一部分的写法，都曾让某一晚得到错误的钟点，或者丢掉正确的
  钟点。
- **卡片可以列出每天的场次，场次相同的日子写成一行（#868）。**
  `13, 14, 20 March 2027: 10:30AM, 2:30PM, 6:30PM` 和
  `18, 19, 21 March 2027: 10:30AM, 2:30PM`（Disney On Ice，"13 - 21 Mar 2027"）
  一共 15 场，3 月 15 日到 17 日没有演出。只有 `kallangRunClocks` 什么都没读出时才用
  `kallangShowsByDay`，而且要整张读完：写出档期的第一天和最后一天，其余的行都是时长
  （`Act One: 55 Minutes`）。
- **有几天关门更晚（#868）。** 时钟行写 `11AM till 9PM. Extended to 12AM on 17, 19, 20,
  22, 31 Dec` 时，这几天用自己的结束时间（`KallangDatesPanel.laterEnds`）。日子读不出时，
  它们和其他日子一样结束，这一行在 Watch 里列出。

#### mandai

- **`lib/handlers/` 下三个专用 handler：**
  - `mandai-filter.ts` —— 在插入前丢弃非事件卡片（PDF、venue
    出租、外部品牌页）
  - `mandai.ts:parseMandaiDateLabels` —— 单日期 / 范围 / 离散 `&`
    / Daily 格式（SGT 时区），存 `raw_date_text` 给重处理用。日历上不存在的
    日子在 Watch 里列出，只丢掉它自己（#594）：`28, 29 & 30 Feb 2027` 是
    28 Feb 一场，`1 Mar – 31 Apr 2027` 到 30 Apr 结束，和 visitsg 卡片一样。
    一个真实的日子都没有、范围的第一天不存在，或最后一天哪个月都没有
    （`32 Jun`、`0 Jun`）时，标签算读不出。读不出标签的卡片不入库，在 Watch
    里带标题列出；超过一半的卡片读不出时标题升级。它已存的 active 行单独有
    一条 Watch（#419）。列表里的一天没写月份或年份时，取它后面那一天的，年份
    和 sistic 的列表一样由 `yearBesideDay` 决定（#732）：`31 Dec & 1 Jan 2027`
    从 2026 年 12 月 31 日开始，`5 Dec 2026, 9 Jan & 13 Feb 2027` 保留自己写的
    2026。以前每一天都用最后一个年份，那个 12 月 5 日存成了 2027 年
  - `mandai-price.ts` —— 从描述抽 $ 金额和 free-admission 关键词，
    跳过 fee-context 短语
- **`is_recurring`** 用于 Mandai 每日/每周景点；occurrence 生成
  从今天起 `OPEN_RUN_DAYS`（32）天的窗口。

#### meetup

- **gql-ext GraphQL 端点，不是 HTML。** `recommendedEvents` 查询按
  lat/lon/city/country 过滤到新加坡，POST 到 `api.meetup.com/gql-ext`。
  原来的 `www.meetup.com/gql2` 从 2026-11-28 起对所有匿名 POST 返回
  Fastly 403（空 body）——住宅 IP 也复现，不是 CI 出口被封。查询相同、
  数字 event id 相同（`source_id` 不变）；唯一的 schema 差异是
  `Event.going` → `rsvps`，而请求一个不存在的字段会让**整个**查询
  校验失败，即 0 条事件。
- **读 5 页，这是有意选的（#807）。** 2026-12-24 列表约 29 页、563 个活动。
  前 5 页有 386 个新加坡活动里的 83 个，有 177 个线上活动里的 15 个，线上活动
  几乎都在国外举办。多读会改变首页最先显示的活动（`docs/data-pipeline.md` §2），
  仓库所有者 2026-12-25 决定不加。digest 每天写明读到哪里，不升级标题。第一页之后有一页
  失败时，翻页停下并升级标题，已读到的照常写入；如果是 403 或 429，也不再去读
  活动的 detail 页。列表还没完，某一页却走不下去时（空页、全是已见过的活动、
  没有游标），翻页也停下并升级标题（`cursorCheck`）。两页之间隔半秒。
- **在线事件时区检测。** gql2 不管真实主办方时区都盖 `+08:00`；
  gql-ext 实测带主办方真实时区（2026-11-30：97 条里 9 条非 `+08:00`），
  所以重抓现在是兜底。`enrichOnlineEventTimezones` 对 `eventType ∈ {ONLINE, VIRTUAL}`
  的事件重抓 detail 页，解 schema.org Event JSON-LD，当 JSON-LD
  与之差超过 30 min 时覆盖 `start_time` / `end_time`（DST 容忍）。
  每次运行最多读 50 个 detail 页（`DETAIL_FETCH_LIMIT`，失败的也算），10s 超时；
  超出上限的事件以 `budget` truncation 进 digest（#236）。
  页面加载失败（非 2xx、网络错误、读 body 超时）时跳过，
  并经 `recordSweepFailures` 记为 `meetup` 的 fetch failure：除非是被封
  （有 403，或失败超过页面的 10%），否则记为 `scattered`（#126）。遇到 403 或
  429 就不再读下去，digest 写明读到哪里（#807）。
- **时区在国外，不等于活动在国外（#893）。** 群组设在布里斯班、人在新加坡的主办方
  填的是晚上 7 点，API 写成 `19:00+10:00`。所以在新加坡举办的线下活动由
  `keepWallClock` 直接取钟点，丢掉时区。从越南办的线上活动，时间不变。
- **只收新加坡的活动（#893）。** 国家看 `venue.country`。线下活动在列表里没有场地时
  （2026-12-25 的 88 个里有 10 个），读它自己的页面取国家，和线上活动同一轮、排在
  它们后面。在别的国家举办的由 `dropAbroad` 排除，digest 在“不在新加坡的演出”那一行
  列出。页面读不到或没写国家时，活动保留，digest 报告这个页面。
- **拿不准就保留（#893）。** 在兀兰地铁站集合去新山的行程，是在新加坡的活动，所以正文写明
  在本地集合的聚会要保留（`MEETS_HERE`，地名用 `lib/handlers/singapore-towns.ts`）。国家
  不是两个字母、或者地点里写着 Singapore 的也保留。每一场在 Watch 里各有一行。一次运行里
  在国外的聚会超过 `MOST_ABROAD`（5）场时，多半是 Meetup 改了国家的写法：全部保留，digest
  升级标题。2026-12-25 的列表里没有一场的场地在国外。
- **Cloudflare 403/503 是永久的。** 同台机器重试永远失败。审计
  把这些标 `permanently_unverifiable`。
- **仅限成人（#895）。** 标题写着 "adults only"，或者完整的描述写明所有参加者必须年满
  18 岁时，活动带上标签 "Adults only"，由 `categorizeEvent` 读取：不会判成 `family`，
  哪怕正文提到 "your friends and family"。只有酒吧限成人、或者只写了买酒的年龄，不说明
  活动本身。存进库的描述只有前 500 个字符，常常还没写到年龄。
- **per-event 描述价格抽取。** 先看 `feeSettings`，没有时读描述
  （`lib/handlers/meetup-price.ts`）：带标签的金额；没有就取不是奖品或代金券的
  `$` 金额；再没有就看某一类人付多少，因为女士免费不等于免费（“Gents — SGD 20”，
  #893；金额要紧跟在冒号或破折号后面，也不能是他们筹到的钱）；最后才看表示免费的词。
  币种是群组的，但用 PayNow 付的是新元（#893）。写着“不收 PayNow”，或者正文写出群组
  自己的币种（“AUD 20 on Meetup, or PayNow S$18”）时，币种不变。
- **ToS §5.4 注意。** Meetup 禁止商业抓取；每天一次降低体量。

---

## 4. 附录

### 4.1 添加新源

1. 创建 `apps/scraper/src/sources/<source>.ts`。导出
   `scrape<Source> = defineSource({ source, listing, collect })`
   （`lib/run/source-run.ts`）。列表会列出所有还没结束的活动时用
   `listing: "complete"`：列表不再提到的已存行会被报成废弃行。搜索、feed、
   只覆盖几个月的列表用 `"partial"`。在 `docs/data-pipeline.md` §5 的表里
   加上这个源。
2. 在 `collect` 里抓列表端点，把每条 item 标准化成 `ScraperEvent`，返回
   `{ events }`；没有可写的就返回 `null`。complete 的列表如果不止一页，
   还要返回 `coverage`；列表提到、但你没写的 id 放进 `unwritten`；不该上网站的活动
   （例如东京的演出），id 放进 `leftOut`。不要自己
   调 `upsertEvents`，否则一个测试会变红。每个页面都用 `fetchTextRecorded` 或
   `fetchJsonRecorded`（`lib/fetch/fetch-recorded.ts`）请求，列表页带上
   `record: recordListingFailure`：被拒、网络错误、超时、body 中断，在你的
   代码看到之前就已经记进 digest，拿到 `ok: false` 时只需决定日志怎么写、
   接下来怎么办。源自己调用 `recordFetchFailure` 会让一个测试变红。记录的
   url 会随邮件发出，所以 url 里带密钥的请求（eventbrite 的 `?token=`）
   不能走这两个函数。我们自己的上限让一部分没读到时，用
   `lib/health/budget-cap.ts` 上报：`withinBudget` 截断一个清单，
   `reportPageCap` 用于翻页停在上限。要从每个活动自己页面的 JSON-LD 取
   开始和结束时间，调用 `overrideFromDetailJsonLd`
   （`lib/jsonld/detail-override.ts`），上限、停顿和失败上报它都包了。
3. **`ScraperEvent` 必填字段：** `title`、`start_time`、`is_free`、
   `source`、`source_id`（在源内唯一）。不要设 `category`：
   `upsertEvents` 会根据标题、描述和价格算出来。源如果有自己的分类
   标签（标签、genre、活动类型，不要只用场馆名），用 `_categoryHint`
   交给它。
4. 日期解析非平凡时，在 `lib/handlers/<source>.ts` 写 handler，
   通过 `registerHandler`（或 `lib/dates/date-handler.ts:sourceHandlers`
   静态 map）让 date-handler 链选到。
5. 每条 insert 都设 `raw_date_text`，让流水线漏掉时 DeepSeek 能看
   到原始格式。
6. 在 `lib/run/orchestrator.ts` 的 `ALL_SOURCES` 加一项，同时在
   `lib/run/scraper-schedule.ts` 的 `SCHEDULES` 加一行 —— 有测试把这两个
   清单钉在一起，漏掉第二个会让 CI 红，而不是静默地在
   /admin/scrapers 上少报一个源。
7. **必备测试：**
   - happy-path scrape（mock fetch → 断言 insert 形状）
   - 分页 / dedup
   - 日期解析边界
   - 空 / 错误响应：每个请求在 `PLACES`
     （`tests/sources/source-requests.test.ts`）里加一行，它会用 200、空
     body、403、404、429、500、网络错误、超时、中断的 body 各回答一次，
     记录源发了什么、打了什么日志、报了什么
   - 运行怎么收尾：在 `SOURCES`（`tests/sources/source-wrap-up.test.ts`）里
     加一行
   - **兜底覆盖：** 如果你的 scraper 引了
     `applyDateAutoFix` / `applyPriceAutoFix`，mock
     `lib/autofix/date-backstop.js` / `lib/price/price-backstop.js` 并断言：date / price 流水线漏掉时
     helper **被** 调用、happy path 上 **不** 被调用（参考
     `tests/sources/onepa.test.ts` 和 `tests/sources/sistic.test.ts`）。
8. 如有新约定就更新 CLAUDE.md → "Code Conventions" 节。

### 4.2 调试一个错误日期事件

1. 在审计报告（或 DB 里按 source + title）定位行。
2. 检查 `raw_date_text` —— scraper 看到的格式是什么？
3. 检查 `review_status`：
   - `null` —— 主日期流水线成功（不需要 DeepSeek），或
     `applyDateAutoFix` 因为没有 `raw_date_text` 可送而短路。
   - `auto_resolved` —— 内联 DeepSeek（gbtb/nparks/sportshub/sistic
     走 `applyDateAutoFix`，eventbrite 走单源路径）解决了。
   - `needs_review` —— DeepSeek 答了，但置信度低于阈值 ——
     需要人工看。
   - `confirmed` —— 时间是运营者定的，不是 scraper 写的。要改，就在
     `/admin/review` 再确认一次。
4. 手动跑 autofix：
   ```bash
   cd apps/scraper
   pnpm tsx -e 'import { processAutoFix } from "./src/lib/autofix/auto-fix.js";
                console.log(await processAutoFix("sistic", "Sun, 5 Apr 2026, 2pm"))'
   ```
5. 如果 `confidence < 70`，格式真的有歧义。考虑加单源 handler。
6. 如果日期解决了，`/admin/rules` 里却没有新规则，看摘要的
   "Rule learning" 一行，里面有被拒的原因。被拒的日期规则不入库，
   所以没有可以提升的东西。
7. 如果问题在入口（DeepSeek 永远看不到事件），核对 scraper 的
   risk-tag 接线是否对得上失败模式。

### 4.3 本地审计速查

一次性 setup：

```bash
brew install supabase/tap/supabase
cp .env.audit.example .env.audit  # 然后填 PROD_* keys + 第一次 `supabase start` 后粘贴本地 keys
```

跑一次审计：

```bash
apps/scraper/scripts/audit-local.sh
# Flags:
#   --keep                    审计跑完后保留 supabase
#   --skip-seed               不再从生产复制 date_format_rules
#   --with-deepseek           跑完整流水线包括 DeepSeek 学习。
#                             默认 SKIP_DEEPSEEK=1（确定性）。
#                             仅在验证规则学习闭环关闭时使用 ——
#                             准确度会变得不确定。
#   --source <name1,name2>    缩到指定源（如 --source mandai,nparks）。
#                             跳过跨源 dedup。~3 分钟 smoke 测试用。
```

对比两份审计报告：

```bash
cd apps/scraper && pnpm run audit:diff 2026-05-01.md 2026-05-02.md
```

### 4.4 社交媒体海报生成器（相关但独立）

- **必须通过 skill** —— `/sg-today-rednote`、`/sg-today-instagram`、
  `/sg-today-weekly-batch`。2026-09-30 起它们走 **direct design**
  （模型把每张 slide 写成 HTML，由 `social:render-html` 渲染并把关）。
  P×S 代码库 pipeline 作为 `-fixed` skill 保留在
  `.agents/skills/sg-today/legacy/`。永远不要调用
  `pnpm generate:social`。
- **完整细节**（主题、weekly-batch 各阶段、跨帖去重、输出目录结构、
  reel、R2 同步）：`docs/deployment-and-ops.md` §3。
- **不写 DB。** 纯读端。

### 4.5 相关文档

- `CLAUDE.md` → "Architecture in one page" / "Code Conventions"
- `docs/data-pipeline.md` §2 —— 日期/时间提取（自愈系统）
- `docs/deployment-and-ops.md` §2 —— 本地审计（shadow Supabase）
- `docs/data-quality-rules.md` —— 判定定义
- `docs/legal-compliance-audit.md` —— 单源 ToS / robots.txt 状态
- `docs/audits/event/YYYY-MM-DD.md` —— 历史审计报告
- `.agents/skills/sg-today/sg-today-event-audit/SKILL.md` —— audit
  skill 调用契约

---

## 5. 文档约定

### 5.1 读者

任何接触 scraper 层的人 —— 添加数据源、调试日期错误事件、评估
价格提取、设计新的自愈循环。本文档描述的是当前实现真相，不是
规划意图；每条声明旁注引用文件路径，让文档与代码保持同步。

### 5.2 双语同步规则

本文档与英文版 `docs/scraper-workflow.md` 是一对镜像文件。任一
文件被修改时，另一文件**必须**在同一次 commit 内同步更新 —— 不允许
只更新一份。结构、章节、表格行数严格一致，只有自然语言文字翻译；
代码片段、文件路径、标识符、shell 命令在两版中都保持英文原文。

### 5.3 标题风格

§2 子模块标题先写功能名（如"日期解析"），再用括号给实现提示
（如"date pipeline"）—— 让 §1.2 模块索引和 §2 正文在视觉上保持
关联。
