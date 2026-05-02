# Root Cause Analysis — 2026-05-01 Audit

聚合 5 个并行 root-cause agent(A–E)的发现,基于
[`event/2026-05-01.md`](./2026-05-01.md) 与
[`prices-2026-05-01.md`](../prices-2026-05-01.md) 的全部 mismatch 案例,把每个 source × dimension 的失败拆成 themes,标记**已在 PR #11 上修复**或**仍然 open**,并按 event-count 排出修复优先级。

详细的源码引用与 fix snippet 在每个 agent 的切片里:

- [`-rootcause-A.md`](./2026-05-01-rootcause-A.md) — meetup
- [`-rootcause-B.md`](./2026-05-01-rootcause-B.md) — natgallery
- [`-rootcause-C.md`](./2026-05-01-rootcause-C.md) — sistic + mandai
- [`-rootcause-D.md`](./2026-05-01-rootcause-D.md) — nlb + nparks + sportshub
- [`-rootcause-E.md`](./2026-05-01-rootcause-E.md) — onepa + eventbrite + gbtb + visitsg

## TL;DR

- **PR #11 已经处理了大约 1/3 的 mismatch**:meetup 全部 date+price、gbtb 全部 date+price、eventbrite 全部 date+price、onepa 全部 date+occurrences、visitsg 5/7 date、natgallery 全部 price(`67e693a`)、sportshub 全部 date+price、nparks 全部 price + 11/12 date(其中 11 是 audit-side false positive,已在 audit skill `cab8ac3` 修)。
- **真正剩余的高杠杆代码改动只有 6–7 个**(下表),覆盖估计 ~250+ events。其中最大的两个 —— NLB category overhaul + sistic occurrence-parser 退化 —— 各自一行级别的 fix 就能恢复 ~92 events。
- **约 80–100 个 audit row 是 audit-script 的 false positive**,不是 scraper bug。需要扩展 audit-skill 的 source-aware guardrail。
- **2 个 design 决策待 user 拍板**:GBTB 含门票内的 wrong_free 怎么标、meetup 外币事件 `is_free` 用 null 还是 true。

---

## 已 ship 在 PR #11 上的修复

| 改动 | Commit | 覆盖 |
|---|---|---|
| meetup non-SGT timezone via JSON-LD | `60bb5f0` | 9 wrong_time(全部) |
| meetup price 文本扫描(label-prose + bare-$) | `6f691c8` | ~27/29 IS_FREE_MISMATCH |
| natgallery 4-fallback ticket-block + wider label | `67e693a`(=`565d968`) | 8 DB_MISSING(audit) + ~76 event-audit DB_MISSING |
| sistic only mark recurring after parse succeeds | `6598be9` | 阻止新 occurrence_empty(2 旧的待 DB cleanup) |
| sistic colon-list grammar(注: 引入了新 bug,见下方 O2) | `6988dc2` | 部分 colon-list 模式 |
| sistic isolate per-event upsertOccurrences failures | `cef4934` | 防失败传染 |
| sistic widen occurrences unique key + dedup | `1757e9a` | 多 show 日的 INSERT |
| onepa detail-page sessions[] + recurring grammars | `57e182a` | 9/10 wrong_date + 6/6 occurrence_missing |
| eventbrite stable Intl-based timezone + price cap 250 | `09bdae2` | 4/4 wrong_time + 11/11 DB_MISSING |
| gbtb single-edge dates(Until/From)+ broader fee regex | `6c0e311` | 11/12 wrong_date + 7/7 DB_MISSING |
| sportshub detail-page date enrichment + price coverage | `6d36e03` | 2/2 wrong_date + 17/17 DB_MISSING |
| visitsg enrichment 覆盖 7 venues beyond Esplanade | `7bcc7c0` | 5/7 wrong_date |
| Mandai + NParks price extractor coverage | `053f173`+`d321e02` | 1/1 NParks DB_MISSING(Mandai parser 已对,但 detail-page 未挂入) |
| audit-skill SGT-vs-UTC + 占位 JSON-LD + cat keyword 收紧 | `cab8ac3` | 11 NParks wrong_date + 部分 natgallery/sentosa "music" 误报 |

---

## 仍 open 的 fix(按 event 影响量排序)

| # | 范围 | 影响事件数 | 改动量 | Source |
|---|---|---|---|---|
| 1 | **NLB category 全面修**(添加 `LIBRARY_SOURCES` 默认 → workshops + 删 `\bstorytime\b` 从 FALSE_POSITIVE_PHRASES + 把 `source: "nlb"` 传进 `categorizeEvent` + 跑 `runCategoryFix`) | ~62 | ~10 行 | nlb |
| 2 | **Natgallery `computeIsFree` 看 ticketProse + 加 `foc/free admission/free programme` 关键词** | ~89 | ~5 行 | natgallery |
| 3 | **Sistic O2: colon-list parser greediness 退化**(`occurrence-text-parser.ts:122` 把 time-list quantifier `*` → `+`,要求 ≥2 个 time 才走 colon-list,单 time 落回 `tryParseExplicit`) | ~30 | 1 字符 | sistic |
| 4 | **Sistic S1+S3+S5: 干掉 `enrichWithDetailTimes` 的 future-date guard**(`sistic.ts:230-242`,prefer notes-derived run-open date) | ~46 | 几行 | sistic |
| 5 | **Sistic O1: RECURRING expansion cap**(当 bounds 来自 `start_time/end_time` 而不是 notes 解析,不要做盲目 weekday 展开) | ~17 | 一处条件 | sistic |
| 6 | **Meetup category 词汇扩充**(`categorize.ts`):workshops 加 `networking, meetup, mixer, discussion, mastermind, panel`;arts 加 `reading, silent reading, book swap, reading group`;把 `\bjalan jalan\b` 移出 FALSE_POSITIVE_PHRASES;board game 进 arts/workshops;丢掉 sports 的裸 `competition` | ~50 | ~15 行 | meetup |
| 7 | **Mandai detail-page 价格 enrichment loop**(parser 已在 `053f173` 对,但只跑在 list-page 卡片描述上;复制 sistic `enrichWithDetailTimes` pattern,跑 body) | 8 | ~30 行 | mandai |
| 8 | **Mandai category source default + wildlife 关键词**(无 source default,所有都默认 others) | 3 | ~5 行 | mandai |
| 9 | **Natgallery `national-gallery.ts:220` 干掉 `!ev.endDate` 早退守卫**(永久展览没有 endDate 被整事件跳过 → Keppel 自 2023 一直是 stale data) | 1 | 1 行 | natgallery |
| 10 | **Eventbrite category 关键词**(`categorize.ts` workshops 加 `conference, symposium, summit, forum, expo`;`walk` 改 title-only 不要把 "walking tour" 拉进 sports) | 4 | ~5 行 | eventbrite |
| 11 | **NParks 价格/free flag detail-page enrichment**("June School Holiday" 在 body 写 `Fee: $60.00` 不是在 pill 里) | ~3 | ~30 行 | nparks |
| 12 | **SportsHub 类别 + free**:加 esports/tournament 正则到 `EXTRA_PATTERNS.sports`;flip `is_free=false` 当 detail page 含 "Admission Free" | ~3 | ~10 行 | sportshub |
| 13 | **VisitSG 第三方票务 enrichment**(bookmyshow.sg / livenation.sg / ticketmaster.sg 加进 `VENUE_PATTERNS`,best-effort) | 2 | ~20 行 | visitsg |

**最高杠杆的 4 个**(#1+#2+#3+#4)合计能恢复约 **227 events**,代码改动 < 30 行。

---

## 横向 pattern(跨多源的设计教训)

### 1. List API → Detail API enrichment 是反复出现的 fix shape
sistic / onepa / sportshub / mandai / natgallery 都是 list/feed API 给的 metadata 不完整,detail page 才有真值。已经在 sistic / sportshub / onepa / eventbrite / gbtb 上做了 enrichment loop;**mandai 价格、nparks fee detail body** 是同样 pattern 仍未挂入。

### 2. categorize.ts 缺 source-default 是常见根因
nlb / mandai / natgallery / visitsg / sportshub 的 category miss 多数来自:source 没有 fallback default,空 typeHint / 通用关键词命中错类。已经修过 sistic / sportshub / gbtb / natgallery `arts`,**还差 nlb→workshops、mandai→family/wildlife**。

### 3. `runCategoryFix()` 应该跑在 daily cron 之外的额外频率
DeepSeek 的 category 修正能解决很多长尾 case(meetup 的 ~25 个 long-tail、nlb 的 ~10 个 storytime/family),但目前只在 daily 5:00 SGT 跑。在 6h fast cron 后也跑一次能更早收敛。

### 4. 一次性 backfill 是新代码 ship 的固定尾巴
GBTB 11 个 wrong_date 已经被旧代码写进 DB,新代码用 `existing?.start_time ?? detailed.end` 会保留 DB 当前(错误)值。需要一次性 `UPDATE events SET start_time = NULL WHERE source='gbtb' AND source_id IN (...)` 让下次抓取重新填。同样的尾巴在 sistic occurrence_empty 上也存在(2 个 stale 行)。

### 5. audit-script 跟 scraper 分别演化导致 false-positive
约 80–100 个 audit row 是 audit-side 的 heuristic 缺陷:
- SGT vs UTC slice(已在 `cab8ac3` 部分修)
- 永久展览 `2099-12-31` 占位 JSON-LD(已修)
- Source-aware category 期望("music" 套在 natgallery tour / visitsg 文化节日上是错的)
- 新闻页发布日期被当事件日期(visitsg STB media-centre)
- News-page vs detail-page 区分(visitsg)

audit skill 还需要加:
- NLB libcal 的 source-aware category 期望
- Daily/Ongoing 标签的 next-occurrence vs raw startDate 比对
- audit-prices.ts 的 OnePA SPA 内联 JSON 路径(`extractOnepa`)— 否则 OnePA 价格永远 UNKNOWN,无法验证

---

## 待 user 决策的 2 个 policy

1. **GBTB 含门票内活动的 free 标记**(5 个 wrong_free):Tulipmania / Orchid Extravaganza / Lilytopia 这类需要 venue 门票才能进的"附带活动"应该:
   - (a) `is_free=true`(因为没有额外票)
   - (b) 用 venue 标准门票价填 `price_min`(明示要先买门票)
   - 现在的 `is_free=false + price_min=null` 是最不诚实的状态。

2. **Meetup 外币事件 `is_free`**(2 个 IS_FREE_MISMATCH 残留):`499 THB` / `2000 INR` 之类目前因为没 FX 层被标 `is_free=true`。要么:
   - (a) 改成 `is_free=null`(明确"未知")
   - (b) 加个 FX 层(jOD overhead,只为 2 行 case 不值)
   - 推荐 (a)。

---

## 推荐执行顺序

按"动手成本最低 / 单位收益最高"排:

1. **NLB category overhaul**(#1)+ **Sistic O2 一字符 fix**(#3)= 一个 commit,~92 events
2. **Sistic S1+S3+S5 future-date guard** + **Sistic O1 RECURRING cap**(#4+#5)= 一个 commit,~63 events
3. **Natgallery `computeIsFree` 看 ticketProse**(#2)+ **干掉 `!ev.endDate` 守卫**(#9)= 一个 commit,~90 events
4. **Meetup category 词汇扩充**(#6)+ **Eventbrite category 关键词**(#10)= 一个 commit,~54 events
5. **Mandai detail-page enrichment**(#7)+ **Mandai source default**(#8)= 一个 commit,~11 events
6. **NParks detail enrichment**(#11)+ **SportsHub 类别/free**(#12)= 一个 commit,~6 events
7. audit-skill guardrails(NLB / Daily-tour 等)+ `audit-prices.ts` `extractOnepa` = 一个独立 audit-side commit
8. **GBTB backfill** + **sistic occurrence_empty cleanup** = 一次性 SQL script

合计约 **8 个聚焦 commit + 1 个 SQL backfill 脚本**,完成后:
- date/time accuracy 估计从 89.0% → ~96%
- category accuracy 估计从 77.2% → ~88%
- price accuracy(以 PR #11 为基线)在 sportshub/eventbrite/gbtb/natgallery 都已经接近 100%,余 mandai/nparks 局部修复后整体 → ~92%

---

## 注意事项

- 上述 7+ 仍未做的 fix 应该**单独 PR**,不要加进 PR #11。PR #11 已有 17 个 commit,定位是 audit-batch + #10 hardening + RLS migration,继续堆会让 review 痛。
- 修复后建议跑 `/sg-today-event-audit` 与 `audit-prices.ts` 对照新数据,验证 accuracy 提升符合预期。
- audit-side 的 false-positive 不必每个都修;可以接受 2–3% 的 audit 噪声(我们关心的是真实数据质量,不是 audit 数字),但 NLB / Daily-tour 的 guardrail 是值得做的,因为它们误报量大,会淹没真实信号。
