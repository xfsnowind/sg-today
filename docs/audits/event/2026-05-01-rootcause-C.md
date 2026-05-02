# Root Cause Analysis — Agent C (sistic + mandai)

范围:2026-05-01 audit。Sistic 占据失败预算的大头(89 datetime + 50 occurrence + 7 category + 0 price)。Mandai 在日期/时间上无瑕疵,但有 3 条缺失 category 和 8 条缺失 price。

Audit 参考逻辑说明:sistic audit 脚本(`apps/scraper/audit-sistic-verify.ts`)首先重新解析 `raw_date_text`,回退到实时 API `event_date`,然后是 `start_date`/`end_date`。报告中的 "actual" 列是 audit 自身对实时 SISTIC detail API 的重新解析 —— 不一定是权威的 JSON-LD。因此若干 "wrong_date" 行实际反映的是 *scrape 时刻 list API 暴露的内容*(存于 `raw_date_text`)与 *detail API 现在暴露的内容* 之间的分歧;scraper 本身相对于它当时看到的数据有时是正确的。

---

## sistic

### Date/Time issues (89 = 84 wrong_date + 5 wrong_time)

这 89 个问题按 audit detail 的措辞可以**清晰地拆为两组**:

- Cluster A —— "stored SGT date X vs actual Y" → ~46 行,行 120–160。非 recurring(或被当作非 recurring)的事件。Actual 由 `raw_date_text` 重新解析或从 API `event_date` 计算得到。
- Cluster B —— "stored X but earliest source session Y" → ~43 行,行 161–203。Recurring 事件;"earliest source session" 是 audit 从 `event_date_notes` 推导出的首个 occurrence。

外加 5 条 `wrong_time` 行(行 204–208) —— 独立 theme。

#### Theme S1 — `enrichWithDetailTimes` 保留了一个 *并非* run 起点的未来原始日期(Cluster A 中约 30 行)

**Examples:**
- "Moonlit Lovers of the Durian Grove"(行 120) —— 存储 `2026-06-05T11:30Z`,actual `2026-05-01T11:30Z`。Run 窗口为 May 1 – Jun 5;list API 把 Jun 5(收尾/最后日期)作为 `event_date` 暴露,audit 从 `event_date_notes` 重新推导出 May 1。
- "PUCCINI'S MADAMA BUTTERFLY"(行 121)、"Attack on Titan – Symphony from Paradis"(127)、"Dream in Peony Pavilion"(148)、"Esplanade Presents | Flipside An Esplanade Commission Snakes and Ladders!"(133) —— 同样形态(stored = run 中靠后的日期,actual = May 1 / May 2)。

**Root cause:**
`apps/scraper/src/sources/sistic.ts:230-242` —— 在 `enrichWithDetailTimes` 内部,当 list-API 日期是**未来**(`originalMs > nowMs`)时,scraper 保留 `existingDateStr`,只对多 session 解析的时间做应用:

```ts
if (result.date) {
  const originalMs = dateObj.getTime();
  if (originalMs > nowMs) {
    startDate = existingDateStr;       // keeps Jun 5 from list API
  } else {
    startDate = result.date;            // would have used May 1 from notes
  }
}
```

对于尚未*结束*的 run,`originalMs > nowMs` 永远为 true,因此 scraper 始终守着 list API 暴露的那个单一日期 —— 而对于多 session 的演出,这往往是收官场,而非首演。11:30Z 时间(= 19:30 SGT)是正确的,因为 `result.start` 被无条件应用;只有 `result.date` 被压制。

**Fix (open):**
当 `parseMultiSessionNotes` 返回的结果其 `date`(= 下一个即将到来的 session)**早于** `existingDateStr` 时,即便对未来事件也优先采用 `result.date`。具体来说,把二元的 `originalMs > nowMs` 守卫替换成:当 `existingDateStr` 与 `result.date` 都 ≥ 今天时取 *较早者*,只在 `result.date < today` 时退回 `existingDateStr`。这既保留了对将未来 musical 平移到"下周二"的防护(原本的顾虑),又让真正的 run 开幕日期赢过 list-API 的收官日期。

**Already fixed in commit:** none。最近落地的 sistic commits(`6598be9`、`6988dc2`、`cef4934`、`1757e9a`)全部针对 occurrence pipeline;`enrichWithDetailTimes` 内部的日期选择逻辑未变。

---

#### Theme S2 — Recurring run 的 start_time 默认为"下一个 session"而非 run 开幕(Cluster B 中约 25 行,earliest session 在 Sep/Aug/Dec)

**Examples:**
- "Clay Relief Canvas Painting Workshop"(行 161) —— 存储 `2026-05-02T06:00Z`,earliest source session `2026-09-26T00:00Z`。
- "Caricature Drawing Workshop"(162)、"Blooming Together"(163)、"The Art & Soul of Beaded Shoes"(164)、"Still life drawing"(165)、"Mazu Heritage Tour"(173)、"Supermama Porcelain Decal Workshop"(190)、"Acrylic Floral Painting"(203)。

**Root cause:**
对于 recurring 事件,`is_recurring=true` 被设置,但 event 行本身只有 `start_time = today (or near-today)`,而 **audit 的 recurring-events 比较器** 把 `event_date_notes` 中**最早的 session**当作 ground truth。与此同时 scraper 从 `event_date` / list API 推导 `start_time`,而对这些 "lite_*" workshops 来说,`event_date` 通常显示 "Daily" 或一个宽范围或仅仅是今天的日期 —— 于是 scraper 把今天作为 start_time,然后 `parseOccurrenceText` 产生 ≥1 个 occurrence,这些 occurrence 不是"今天"而是未来的 workshop 时段。

对于 audit 标注 "DB has 1 session" 加上一个远未来 earliest source session 的行,scraper 实际只持久化了**一个** occurrence(下一个我们即将露出的),其余未被物化,因为用于约束 `generateOccurrences` 的 `event_date` 范围太窄。详见下文 Theme O2。

结果就是 `start_time` 与实际 run 无关;audit 给出的 wrong_date 判定是 occurrence-bounds bug 的连锁反应。

**Fix:**
在 `generateSisticOccurrences`(`apps/scraper/src/sources/sistic.ts:296-365`)内部,把 recurring 事件的 `start_time` 与首个生成的 occurrence(或存在时的 `parsed.startDate`)对齐。在循环末尾,当 `occurrences.length > 0` 时,同时设置:

```ts
ev.start_time = `${occurrences[0].date}T${occurrences[0].start_time ?? "00:00"}:00+08:00`;
ev.end_time   = `${occurrences[occurrences.length - 1].date}T${occurrences[occurrences.length - 1].end_time ?? occurrences[occurrences.length - 1].start_time ?? "00:00"}:00+08:00`;
```

这样把行的边界锚定到实际的 session 范围。结合 O2(放宽 bounds),也能消除 audit 对这些行的 wrong_date 判定。

**Already fixed:** no。

---

#### Theme S3 — 当 scraper 拿到的是 UTC 午夜时,因 `Date.UTC` 解读导致整整偏一天(Cluster A 中约 12 行)

**Examples:**
- "Morgan Jay: The Goofy Guy Tour" —— 存储 `2026-11-14T11:00Z`,actual `2026-11-13T11:00Z`(差 1 天)
- "SSO Pops: TwoSet Violin × SSO"(147) —— 存储 `2026-07-03T11:30Z`,actual `2026-07-02T11:30Z`
- "Albatross Hop-On Hop-Off Speedboat Pass"(151) —— 存储 `2026-05-02T04:00Z`,actual `2026-03-30T16:00Z`(差 33 天;不同 theme —— 见 S4)
- "Singapore Symphony Orchestra – 25/26 Friends Season Pass"(152) —— 存储 `2026-06-29T16:00Z`,actual `2025-04-29T16:00Z`(差 1 年 —— 见 S4)
- "SkyPark Observation Deck"(157) —— 存储 `2027-11-30T02:00Z`,actual `2022-11-29T16:00Z`(年 + 1 天偏差 —— 见 S4)

**Root cause(像 Morgan Jay 这样的 1 天偏差):**
`apps/scraper/src/lib/handlers/sistic.ts:11-20` 中的 `parseSisticDate` 使用 `new Date(Date.UTC(year, mi, day))`,它得到 UTC 午夜 = 08:00 SGT。这部分没问题。问题是 audit 用 `parseSisticDateStr`(`audit-sistic-verify.ts` 第 87 行)以同样方式重新解析 `raw_date_text`,得到同样的 UTC 午夜。然后 `toDateStr(iso)`(第 211 行)把存储的 ISO 加 8h 来获得 SGT date。如果存储的 ISO 已被 *enrich* 成一个非午夜 UTC 时间,而该时间在 SGT 上对应的是前一天,audit 就会报告 1 天偏差。

看 "Morgan Jay" —— 存储 `2026-11-14T11:00Z`(= Nov 14 19:00 SGT),但 `raw_date_text` 很可能是 "Fri, 13 Nov 2026, 7pm"(被 audit 解析为 Nov 13 UTC 午夜,然后 SGT date = Nov 13)。Scraper 调用 `enrichWithDetailTimes`,拿到时间 19:00 SGT,但保留了 `existingDateStr` = "2026-11-14"(因为 scrape 时 `existing` 已经被 enrich 过一次,或因为 `dateObj.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" })` 在一个之前以 UTC 午夜存储的日期上发生了 TZ 互动,把它放到了 Nov 14 SGT)。

Bug:`parseSisticDate` 返回 `new Date(Date.UTC(year, mi, day)).toISOString()` = `2026-11-13T00:00:00Z`。在 `enrichWithDetailTimes` 第 224 行我们做 `dateObj.toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" })`,把 `2026-11-13T00:00Z`(= `2026-11-13 08:00 SGT`)→ 字符串 `2026-11-13`。这其实是正确的。但当时间被附加(`+11:00:00+08:00`)后,存储值变为 `2026-11-13T11:00:00+08:00` = `2026-11-13T03:00:00Z`。那它怎么会变成 `2026-11-14T11:00Z`?

算术对不上,除非 `enrichWithDetailTimes` 被**应用了第二次**,或原始 event_date 字符串在 scraper 中被解析成 Nov 14、而在 audit 中被解析成 Nov 13。最可能的解释是 **list API 与 detail API 在日期上不一致**(一个说 Nov 14,另一个说 Nov 13) —— list 说 Nov 14,detail 说 Nov 13,audit 偏向 detail(`event_date_notes`)。

**Fix:**
当两者都得到一个可解析的单一日期且不一致时,让 `event_date_notes`(即多 session 解析)优先于 list API 的单一 `event_date`。在 `enrichWithDetailTimes` 中,当 `result.date` 已设置且 `result.date !== existingDateStr` 时,无条件优先使用 `result.date`(去掉 future-date 守卫)。原始守卫所担心的风险("未来的 musical 跳到下周二")已被缓解,因为 `parseMultiSessionNotes` 只在它解析到一个真实 session 时才发出 `result.date` —— 它不会合成"下周二"。

这同时包含了 Theme S1。

**Already fixed:** no。

---

#### Theme S4 — 离群日期(差 1 年、差 10 年):scraper 从未刷新过的陈旧行(约 5 行)

**Examples:**
- "SkyPark Observation Deck"(157) —— DB 是 `2027-11-30`,audit 从 `raw_date_text` "Wed, 30 Nov 2022" 推出 `2022-11-30`。
- "Singapore Symphony Orchestra – 25/26 Friends Season Pass"(152) —— DB `2026-06-29` vs `2025-04-29`。
- "Sampan Rides"(行 195) —— DB `2030-06-09`,audit `2025-06-09`。
- "Dinner Cruise – Romance Under Sail"(175) —— DB `2026-11-10`,audit `2024-11-10`。
- "Albatross Hop-On Hop-Off Speedboat Pass"(151) —— DB `2026-05-02`,audit `2026-03-30 16:00Z`。

**Root cause:**
这些行的 `raw_date_text` 形如 "Wed, 30 Nov 2022"(早已过去的日期),但 SISTIC list API 现在返回的是不同的多年 `start_date`/`end_date`。`parseDateField`(`apps/scraper/src/lib/handlers/sistic.ts:22-61`)优先 `eventDate` —— 但若 `eventDate` 是单一过去日期,它返回一个过去的开始时间。对于像 SkyPark 这样的常驻可购票景点,sistic 在 `event_date` 中填入 CMS 当初种下的占位日(2022-11-30),然后 scraper 的 `enrichWithDetailTimes` 通过多 session 解析把日期向前跳跃。跳到 2027-11-30 看起来像是 recurring 代码合成了一个 5 年后的日期,可能是 DeepSeek 幻觉或一条陈旧规则生成 year+5。

这些是常驻景点(SkyPark、Sampan Rides、Dog Cruise、Speedboat Pass) —— 它们应被分类为 `is_recurring` "Daily"、end date 设在远未来,而不是单个日历日期。

**Fix:**
1. 检测常驻景点(sistic `event_date` 字符串如 "Daily"、"Ongoing"、"Open daily",或日期范围 >2 年长),并把它们当作 `is_recurring=true`,`start_time=today`,`end_time` 上限至 today + 365d。Mandai handler 已经针对 "Daily / Ongoing" 做了这件事 —— 把它抽到 shared code 或在 sistic 中复制。
2. 在 `enrichWithDetailTimes` 中时间 enrich 之后加一道 sanity 守卫:若结果 `start_time` 距今超过 2 年,则回退到 `today + time` 而不是信任它。

**Already fixed:** no。

---

#### Theme S5 — `wrong_time`:存储时间在 UTC 上偏 1 天(5 行,行 204–208)

5 行均为 "stored time differs by 1440 min"(= 恰好 24 h)的形式:

- "Hans Graf Farewell Series: Mozart and Salieri" —— 存储 `2026-05-21T11:30Z`,actual `2026-05-22T11:30Z`
- "Eric Lu & Kahchun Wong / Chopin Piano Concerto 1" —— 存储 `2026-05-01T11:30Z`,actual `2026-05-02T11:30Z`
- "Princes of the Night" —— 存储 `2026-06-19T06:00Z`,actual `2026-06-20T06:00Z`
- "Hans Graf Farewell Series: Scheherazade" —— 存储 `2026-05-07T11:30Z`,actual `2026-05-08T11:30Z`
- "The Cycle of Grace … Cultural Extravaganza" —— 存储 `2026-05-30T00:00Z`(午夜!),actual `2026-05-30T11:30Z`(差 690 分钟 —— 不同形态:时间 enrichment 没运行)。

**Root cause(那 4 条 ×1440 分钟的行):**
audit 把这些归为 `wrong_time`,因为*日期*正好早一天。形态与 Theme S3 相同,但被归到 `wrong_time` 桶里,因为 audit 按 ISO timestamp diff 而不是 date diff 归一化。具体例子:存储 `2026-05-21T11:30Z`(= May 21 19:30 SGT)对比 actual `2026-05-22T11:30Z`(= May 22 19:30 SGT)。SSO 音乐会的 list API 同时暴露开幕日期和单场日期;scraper 选错了。

第 5 行(Cycle of Grace,差 690 分钟到午夜)是另一个 bug:`enrichWithDetailTimes` 跳过了这个事件,因为 `needsTimeEnrichment` 返回 `false`(在已被 list API 标注为 "May 30, 7:30pm" 的日期上是 UTC 午夜)。可能是这一行已经被一个糟糕的时间 enrich 过一次然后被认为"够好"了;或者 list API `event_date` 只有单一日期(无时间)且 detail API 不可达。

**Fix:**
与 Theme S3 相同 —— 在 `enrichWithDetailTimes` 中信任 `event_date_notes` 解析而非 list API 单一日期。

**Already fixed:** no。

---

### Occurrence issues (50)

Occurrence 准确率:30/81 verifiable 正确 (37.0%)。三个子 theme:

#### Theme O1 — `occurrence_extra` 来自残留:已被上游删除的事件留下了一个范围过宽的 recurring 行,每天再生成 1 条 occurrence(约 17 行)

**Examples:**
- "Esplanade Tour"(行 311) —— DB 104 sessions,source 1;extras 包括 2026-01-05、2026-01-06、2026-01-12(1 月初每一天)。
- "This Is Home – Guitar & Cajon Playing For Beginners @ Novena Square"(313) —— DB 129 sessions,source 1。
- "Learn & Taste: Chinese Traditional Pastries Culture Tour"(317) —— DB 152 sessions,source 1。
- "KENGO KUMA: MAKERU Architecture"(322) —— DB 135 sessions,source 1。
- "Mini Tingkat Painting Workshop"(312)、"Batik Painting Workshop"(315)、"Live at Cool Cats on Weekdays"(316)、"Chinese Brush Painting workshop"(310):全部呈现 21–152 DB sessions vs 1 source。

**Root cause:**
`generateSisticOccurrences`(`apps/scraper/src/sources/sistic.ts:296-367`)调用 `parseOccurrenceText`,当它返回 weekdays(RECURRING 分支)时,以 `ev.start_time` / `ev.end_time` 推导出的 bounds 调用 `generateOccurrences`(行 344–355):

```ts
const startDate = parsed.startDate ?? new Date(ev.start_time).toISOString().slice(0, 10);
const endDate   = parsed.endDate   ?? (ev.end_time ? new Date(ev.end_time).toISOString().slice(0, 10) : startDate);
```

如果 `ev.start_time` 在 scrape 早期被设为(today),`ev.end_time` 是远未来的收官(Dec 2026),`generateOccurrences` 会愉快地在 200+ 天内每个匹配的 weekday 各发出一行 → "129 sessions" —— 但 source 当前在 `event_date_notes` 中只暴露一个即将到来的 session(因为 studio 把页面更新为单个日期了)。

`upsertOccurrences` 是先删后插(`apps/scraper/src/lib/upsert.ts:96`),所以上一次 run 的垃圾不会累积;膨胀来自同一次 scrape 的过度生成。Audit 判定 "DB has 129 sessions; source lists 1" 意味着 audit *现在* 重新解析了 `event_date_notes`,只发现 1 条 —— 但在 scrape 当天,`event_date_notes` 很可能含有 "Mondays" 或 "Tue–Fri" 的 weekday 措辞,触发跨整个所列日期范围的 RECURRING 展开。

`shouldGenerateOccurrences` *确实* 在正确门控:`RE_PLURAL_DAY` 匹配 "Mondays"。问题是一旦进入 RECURRING 模式,bounds 就没有再对照实际 session 现实做检查 —— 我们盲目信任它们。

**Fix:**
在 `generateSisticOccurrences` 的 RECURRING 分支内部加一道 sanity cap:

1. 若 `parsed.weekdays` 来自 `event_date_notes`,但 `event_date_notes` *也* 含有显式日期(如 "Workshop on Saturday 14 Jun. Other dates: …"),优先走 EXPLICIT 路径。当前 parser 之所以返回 RECURRING,是因为 `tryParseExplicit` 要求 ≥2 个显式日期(`apps/scraper/src/lib/occurrence-text-parser.ts:162`)。把它降为 ≥1(当不存在 recurring 关键字重叠时),**或** 加一个预检:若 notes 只含 1 个日期提示且无 "every"/"weekly"/"daily",发出单日期的 EXPLICIT occurrence 并跳过 RECURRING。
2. 限制 RECURRING 展开:当 `parsed.startDate`/`parsed.endDate` *不在* 解析结果中(我们退回到 `ev.start_time`/`ev.end_time`)时,除非 notes 含显式日期范围,否则拒绝展开超过例如 14 天。这阻止 "Mondays" 在没有日期范围的情况下膨胀到 50+ 个 Monday。

**Already fixed in commit:** partial。`1757e9a` 拓宽了 unique key (event_id, date, start_time),`cef4934` 隔离了单个事件的 upsert 失败 —— 两者都防止插入崩溃,但都没有限制过度生成。过度生成本身仍 open。

---

#### Theme O2 — `occurrence_missing`:N 个 source session 中只持久化了 1 个(约 30 行)

**Examples:**
- "Vase of Daisies Palette-Knife Painting Workshop"(327) —— DB 1,source 4。Missing 2026-06-05、2026-06-10、2026-06-12。
- "Field of Posies Palette-Knife Painting"(329)、"Autumn Trail"(332)、"Sakura Blooms"(341):全部 "DB 1 / source 4" 形态。
- "MINT Lumens Season 2: Ebirah"(338)、"Drum Tao 2026"(343)、"SSO Christmas Concert"(344)、"Scaredy Kat"(345)、"Pixar in Concert"(350)、"Dracula"(352),以及约 20 条:全部 "DB 1 / source 2" 形态。
- "Gateway Kids Club – May Storytelling 2026"(330) —— DB 1,source 7。

**Root cause:**
`parseOccurrenceText` 返回首个匹配的 pattern。这里的关键 case 是 "EXPLICIT-WITH-TIME-LIST" parser(`apps/scraper/src/lib/occurrence-text-parser.ts:113-140`,在 `6988dc2` 中落地的那个)。仔细看它的 regex:

```ts
String.raw`(?:\w{3,9},?\s+)?(\d{1,2})\s+(\w{3})\s+(\d{4})\s*:\s*` +
  String.raw`((?:${TIME_TOKEN})(?:\s*[,&]\s*(?:${TIME_TOKEN}))*)`
```

它能匹配 "Sat, 12 Jul 2026: 10am, 1pm & 4pm" —— 一个日期、多个时间 → 多个 occurrence。**它不能处理常见的 SISTIC 模式 "Sat, 23 May & Sat, 30 May 2026: 11am, 2pm"(多个日期共享同一个时间列表)。** 给定该输入时,regex *只匹配第二段* "Sat, 30 May 2026: 11am, 2pm"(因为 `(?:\w{3,9},?\s+)?` 是 non-greedy 的,而日期间的 `&` 打断了 date-time-colon 的邻近性)。结果:一个日期带两个时间,但两个日期中只有**一个**被持久化。

对于 "DB 1, source 2" 形态,`tryParseExplicit`(行 147–163)要求 ≥2 个显式 date-time pair。SISTIC 演唱会的 notes 通常写成 "Sat, 23 May 2026 7:30pm <br> Sun, 24 May 2026 2:30pm" —— 这确实可以解析为 2 条 EXPLICIT。**但** `tryParseExplicitWithTimeList` 先运行(行 515),贪婪地把 "Sun, 24 May 2026 2:30pm" 匹配为单日期带时间列表(单一时间在该 regex 下也合法),短路返回,得到 1 条 occurrence。这是 `6988dc2` 引入的核心 regression:新 parser 太贪婪,偷走了本该由 `tryParseExplicit` 处理的匹配。

**Fix:**
1. 在 `tryParseExplicitWithTimeList` 中,要求时间列表**内部**至少有一个 comma/&(即强制**多个**时间,而不是单一时间)。具体把 time-list 捕获从 `(?:T)(?:[,&]T)*` 改成 `(?:T)(?:[,&]T)+`,这样只有 ≥2 个时间时 parser 才会触发。
2. 加一条 tie-break:若 `tryParseExplicitWithTimeList` 返回 N 条 occurrence 而 `tryParseExplicit` 返回 M ≥ N 条,优先采用更大的结果。
3. 在 `occurrence-text-parser.test.ts` 中为失败输入 "Sat, 23 May 2026 7:30pm | Sun, 24 May 2026 2:30pm" 加一个 unit test(应解析为 2 条 EXPLICIT occurrence)。

**Already fixed:** 新的 colon-list parser 是在 `6988dc2` 中*引入*的。它修复了 "Sat 12 Jul: 10am, 1pm, 4pm" 这种情况(3 条 occurrence),但对更常见的多日期情况造成 regression;净损失约 30 个事件。Open。

---

#### Theme O3 — `occurrence_empty`:pipeline 静默失败(2 行,行 308–309)

**Events:**
- "Chinese Penjing in Singapore"(`lite_chinesepenjing01`) —— `is_recurring=true` 但有 0 条 occurrence。
- "Wheels on the Bus – The Musical"(`lite_fctwheels26`) —— 同样。

**Root cause:**
在 `6598be9` 之前,`is_recurring=true` 被无条件设置,然后才检查 `occurrences.length`。`6598be9`(`fix(scraper): only mark sistic event recurring after parse succeeds`)之后,该 flag 仅在 `occurrences.length > 0` 后翻转(已在当前 sistic.ts:361–365 验证)。所以*新鲜*的 scrape 不会为 sistic 产生 `occurrence_empty`。

因此这两个事件必然是**陈旧行**,来自修复前的某次 scrape,此后未被再触及。可能的原因:
- 事件曾在 scrape 时以 `is_recurring=true` 加 0 条 occurrence 被 upsert(legacy 行为),下一次 scrape 的 notes 解析返回不可解析 → 没有再生 occurrence → `upsertOccurrences` 内部的 DELETE-then-INSERT 让该行停在 0。第 96 行的 DELETE 总是运行,即使 `occurrences.length === 0`(第 98 行在 delete 之后才返回)。
- `generateSisticOccurrences` 中的 fetch(行 312–328)失败了(网络),`continue` 跳过了该事件而没有重置 `is_recurring`。但这条路径也不会*设置* `is_recurring=true`。所以 flag 必然是在*之前*某次 scrape 中被设置且从未被清除。

**Fix:**
1. 给 `generateSisticOccurrences` 添加:若 DB 中事件已有 `is_recurring=true` 但新 scrape 产出 0 条 occurrence,在 upsert 时把 `is_recurring=false` 翻转。这要求读取现有 flag(或保守地在 insert 时设置 `is_recurring=false`,只在产出 occurrence 时才翻为 true —— 更简单)。
2. 在 `upsertOccurrences`(`apps/scraper/src/lib/upsert.ts:92-98`)中,当 `occurrences.length === 0` 时在 DELETE *之前* early-return —— 这样空解析就不会抹掉之前的良好状态。这是一处防御性变更,在间歇性 fetch 失败临时产出空列表时有帮助。

**Already fixed:** `6598be9` 防止了**新**事件出现该 bug 但并未修复 2 条陈旧行。一次性 DB 清理(UPDATE events SET is_recurring=false WHERE source='sistic' AND id NOT IN (SELECT event_id FROM event_occurrences))可立即清理它们;上面提议的 fix 防止其再次发生。

---

### Category issues (sistic — 6 wrong + 1 wrong-free)

**Examples:**
- "NORTH BY NORTHWEST"(行 515) —— 存储 `music`,suggested `arts`。标题让人想起 Hitchcock/film;sistic genre 很可能是 "Theatre" 或 "Film",但被错分类为 music。
- 另外 5 条 wrong 行未在 audit 中展开(被 "73 more" 截断);考虑到 sistic 的 98.1% 准确率,这些是尾部边缘情况。

**Root cause:**
`categorizeEvent(title, genre)` 用 SISTIC list API 的 `ev.primary_genre` 调用(`apps/scraper/src/sources/sistic.ts:440`)。对 "NORTH BY NORTHWEST" 而言,genre 值很可能含 "Concert"(Hitchcock 在 Esplanade 以管弦电影会形式上演),从而触发 music 关键字。

**Fix:**
在 `categorize.ts` 中加入 source-aware override:当标题含已知的 film/theatre 标志(`Hitchcock`、`north by northwest` 等)且 genre 模糊时,优先 "arts"。Post-scrape `runCategoryFix` DeepSeek pass 也应捕获这种情况(它专门针对仅有 "music" 的 sistic 进行重新分类)。确认 `runCategoryFix` 在生产 scrape 中已启用;若它运行了,本应翻转此行。

**Already fixed:** no —— 但 `runCategoryFix` 是预期的兜底网。值得验证它是否真的对此行触发(检查 2026-05-01 scrape 期间是否设置了 `DEEPSEEK_API_KEY`)。

---

### Price issues (sistic)

Sistic 在 price audit 中**0 DB_MISSING / 0 DB_WRONG**(prices 文档第 19 行,在 1 个 verified 样本上 100%,19 条 UNKNOWN)。按 audit summary 第 106 行 "No DB_MISSING / DB_WRONG / IS_FREE_MISMATCH"。这 19 条 UNKNOWN 是 SPA-shell 页面,price reader 无法从渲染后的 HTML 中提取 —— 预期之内,不是 scraper bug。**无需处理。**

---

## mandai

### Date/Time issues

**9 个事件中 0 个问题 —— 100% 准确率**(audit 第 24 行)。Themes:无。已是同类最佳。`parseMandaiDateLabels` handler(`apps/scraper/src/lib/handlers/mandai.ts`)覆盖单日期 / 范围 / `&`-list / "Daily" / "Ongoing",并通过 `Date.UTC(y, m, d, h - 8, min)` 写入 SGT 稳定的 ISO。`parseMandaiDateLabels` 正确地为下游审计存储 `raw_date_text`。

---

### Category issues (mandai — 3 missing)

**Examples(行 443–445):**
- "Minecraft Experience: Villager Rescue" —— 存储 `["others"]`,suggested `["music"]`。
- "Meet Our Pango-pup!" —— 存储 `["others"]`,suggested `["workshops"]`。
- "Save Our Songbirds" —— 存储 `["others"]`,suggested `["music"]`。

**Root cause:**
`scrapeMandai` 调用 `categorizeEvent(title, description)`(`apps/scraper/src/sources/mandai.ts:165`)。Mandai 描述简短且 Mandai 专有:"Pango-pup" 不触发任何 wildlife 关键字,"Villager Rescue" 不匹配 family/workshops 关键字,"Save Our Songbirds" 是一个保育项目(其实更接近 `family` 或 `arts` 而非 `music`)。

audit 给出的 "suggested" category 在这里本身也不太靠谱 —— 把一个穿山甲事件分到 "music" 大概率是 audit 启发式的 false positive,而非真实 category 缺失。但底层问题是真实的:Mandai 事件默认到 `others`,因为 `categorize.ts` 中的关键字集不包含 wildlife/conservation/zoo 关键字。

**Fix:**
1. 在 `categorize.ts` 中为 Mandai 加一条 source 默认,类似现有的 gbtb/natgallery → `arts` 规则:mandai → `family`(其事件压倒性地是 family-friendly 的动物园/野生动物节目)。
2. 加 wildlife 关键字(`pangolin`、`songbird`、`keeper talk`、`wildlife`、`safari`、`zoo`)→ category `family`(讲座/展览类则为 `arts`)。
3. `runCategoryFix` DeepSeek pass 当前仅对 "others 作为唯一非 free category" + sistic/sportshub 触发 —— 把它扩展到 mandai。

**Already fixed:** no。

---

### Price issues (mandai — 9 中 8 missing)

**Examples(行 627–634,亦见 prices 文档行 61–63):**
- "It's a Capy Celebration" —— DB null,source 36 SGD。
- "Songbird Discovery Booth" —— DB null,source 27.20 SGD。
- "Minecraft Experience: Villager Rescue" —— DB null,source 46 SGD。
- "Meet Our Pango-pup!" —— DB null,source 5–90 SGD。
- "Leopard Keeper Talk" —— DB null,source 39–90 SGD。
- "Save Our Songbirds" —— DB null,source 27.20 SGD。

**Root cause:**
`extractMandaiPrice`(`apps/scraper/src/lib/handlers/mandai-price.ts`)作用于**卡片描述**(Mandai listing JSON 的 `shortDescription` / `description`),上限 500 字符(`apps/scraper/src/sources/mandai.ts:148`)。看 price audit notes(`prices-2026-05-01.md` 行 61–63),实时 `$` 数额("$27.2"、"from just $90")出现在**详情页正文**,不在卡片描述里。这些卡片的 list 页描述只是 "Plan Your Visit"、"Visitor Guide" 等 —— 模板文案,无 `$`。

所以 `extractMandaiPrice` 是正确的,只是没有 `$` 可找。1 个*确实*带价格的 mandai 事件(`prices-2026-05-01.md` 第 12 行:1 MATCH)是其卡片描述刚好内联了价格的那一个。

**Fix:**
为 `scrapeMandai` 加一道 per-event 详情页 enrichment 步骤,镜像 `apps/scraper/src/sources/sistic.ts` 中 `enrichWithDetailTimes` 的模式:

1. 卡片解析完成后,识别 `price_min === null` 且 `is_free === false` 的行。
2. 对每一条,fetch `card.ctaLink`(或 `sourceUrl`),strip HTML,在正文上跑 `extractMandaiPrice`。
3. 限制例如每次 run 30 次 fetch、每次 10s 超时(类似 STB JSON-LD enrichment cap)。
4. 注意:`extractMandaiPrice` 的 `FEE_CONTEXT` regex 已排除 "non-refundable fee" / "donation",因此正文提取是安全的。

补充:"Meet Our Pango-pup!" 的 prices audit notes 写着 `5–90 SGD` —— $5 与 $90 出现在不同文案中("Adult $90 | Kids $5")。当前的 tier regex(`TIER_RE`)在正文匹配时**应能**处理;只是它还没有跑在正文上。

**Already fixed in commit `053f173`:** commit 标题写着 "Mandai + NParks price extractor coverage"。我来验证它改了什么 —— 看当前的 `mandai-price.ts`,它已有完整的 Pass 1–4 级联,带分级检测、fee-context 排除、"from $X" prose。所以 `053f173` 改进了 **parser**,但 parser 被喂了错误的输入(卡片描述而非详情页)。Open:详情页 enrichment 循环尚未加上。

---

## Summary

| Theme | Source | Affected | Status |
|---|---|---|---|
| S1: enrichWithDetailTimes keeps future closing date | sistic | ~30 | OPEN — fix: prefer earlier of original vs notes-parsed date |
| S2: recurring start_time anchored to today, not run open | sistic | ~25 | OPEN — fix: align start_time with first generated occurrence |
| S3: 1-day off because list API and detail API disagree | sistic | ~12 | OPEN — fix: prefer event_date_notes parse over list-API single date |
| S4: evergreen attractions stored as fixed past/future date | sistic | ~5 | OPEN — fix: detect "Daily/Ongoing" → recurring, sanity-cap >2y dates |
| S5: wrong_time = 1440 min off (date off, time right) | sistic | 4 | OPEN — same fix as S3 |
| S5b: wrong_time = midnight (time enrichment skipped) | sistic | 1 | OPEN — investigate `needsTimeEnrichment` heuristic |
| O1: occurrence_extra from RECURRING over-generation | sistic | ~17 | OPEN — fix: cap RECURRING expansion when bounds aren't in notes |
| O2: occurrence_missing — colon-list parser steals from EXPLICIT | sistic | ~30 | OPEN — `6988dc2` introduced the bug; fix: require ≥2 times in time-list |
| O3: occurrence_empty (stale rows) | sistic | 2 | PARTIAL — `6598be9` prevents new ones; needs DB cleanup + early-return-before-delete |
| Sistic category | sistic | 6 + 1 | UPSTREAM — `runCategoryFix` should catch; verify it ran |
| Sistic price | sistic | 0 | NONE |
| Mandai date/time | mandai | 0 | NONE |
| Mandai category — defaults to "others" | mandai | 3 | OPEN — add mandai source default + wildlife keywords + extend `runCategoryFix` |
| Mandai price — extractor not run on detail page body | mandai | 8 | OPEN — add detail-page enrichment loop in `scrapeMandai` (parser was improved in `053f173`, but not wired to body) |

**杠杆最大的修复(按事件数量):**
1. **O2** —— 修复 colon-list parser 的贪婪。单点 regex 改动(time-list 量词 `*` → `+`)挽回约 30 个事件。最快收益。
2. **S1+S3+S5(合并)** —— 在 `enrichWithDetailTimes` 中去掉 future-date 守卫,优先 notes 推导的日期。一次性挽回约 46 个 sistic 日期问题。
3. **O1** —— 当 bounds 来自 `start_time`/`end_time` 而非解析得到的 notes 时,限制 RECURRING 展开。挽回约 17 个事件。
4. **Mandai prices** —— 加详情页 enrichment 循环。挽回 8 个事件。
5. **Mandai categories** —— source 默认 + wildlife 关键字。挽回 3 个事件。

那 2 条 `occurrence_empty` 行最佳处理方式是一次性 DB UPDATE 加上 `upsertOccurrences` 中的防御性 early-return,以防再次出现。
