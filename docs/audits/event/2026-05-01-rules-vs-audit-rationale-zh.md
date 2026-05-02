# 为什么 `date_format_rules` 在累积,audit 仍然找到大量错日期

## 问题

> 我们 DB 里已经有规则了 —— 为什么各个数据源依然有这么多 date/time 解析错?

## TL;DR

规则系统跟 audit 抓到的失败基本是**两条不交的路径**。`date_format_rules` 表里 111 条规则在它**该工作的场景里**一直在工作,但那个场景只覆盖了 audit 错的约 3%。剩下的约 97% 是业务逻辑 bug,不是 regex 规则能表达的。

## 四点详述

### 1. 7/11 个 scraper 根本不经过规则管道

`date_format_rules` 只在 `apps/scraper/src/lib/date-handler.ts` 的 `extractDateTime()` (Layer 1) 里被查询。CLAUDE.md 说得很清楚:

> Scrapers with `raw_date_text` (GBTB, NParks, SportsHub, SISTIC) call `extractDateTime()` first.
> Scrapers with structured API dates (NLB, Eventbrite, Meetup, OnePA, Sentosa, STB, Esplanade, NatGallery) use their API fields directly.

也就是说,NLB / Eventbrite / Meetup / OnePA / STB / Esplanade / NatGallery / Sentosa 直接从 API 响应或 JSON-LD 拿 ISO 时间戳,**永远不会查规则表**。规则系统对以下错误**毫无干预可能**:

- meetup 9 wrong_time(在线活动用了主办地时区,曼谷 / 印度,而不是 SGT)
- eventbrite 4 wrong_time
- onepa 10 wrong_date(list-API 滚动到 next session)
- natgallery 4 wrong_date(JSON-LD 占位日期)
- visitsg 7 wrong_date(STB feature window)

合计 **34 个** wrong_date/time 跟规则系统毫无关系。

### 2. 规则只能修"parser 看不懂格式",不能修"格式合法但意思错"

`extractDateTime` 的 4 层管道只在 Layer 4 返回 `null` 时才触发 DeepSeek (规则生成器) —— 也就是没有任何 parser 能读懂文本时。但 audit 抓的多数错是 parser **看得懂**文本、产出了语法合法的 ISO 时间戳、但语义错:

- **GBTB 12 wrong_date** —— `raw_date_text = "Until 30 Jun 2026"`,`parseDateRange` 返回 `start = 2026-06-30`(把唯一的日期当成 start)。结果是合法 ISO 日期,Layer 1 永远不会触发 DeepSeek。
- **SISTIC 84 wrong_date** —— `enrichWithDetailTimes`(`apps/scraper/src/sources/sistic.ts:230-242`)在 list-API 单日期与 `event_date_notes` 解析的 run-open date 之间靠 future-date guard 选择。这个选择逻辑跟规则管道毫无关系。
- **OnePA 9 wrong_date** —— list API 给的是"下一场",scraper 用了它而没读 detail-page 的 `sessions[]`。

这些 case 全部产出合法 ISO 时间戳,通得过 `validateExtraction`。**正是 issue #4 描述的那一类**。

### 3. issue #4 锁死了规则学习的入口

哪怕想让规则系统学这些 pattern,validator gate 也太窄。`runValidationAndAutoFix` 只把没通过 `validateExtraction` 的事件送 DeepSeek,而 `validateExtraction` 只查 `midnight_utc / inverted_end / expired` 三种结构错。**语义错但结构对**的事件通过这道筛子,根本进不了 DeepSeek,自然永远不会产出对应规则。

也就是说:

- saveRule 自身没问题(已验证 prod 写入正常,111 条规则在那)
- DeepSeek prompt 自身没问题
- 但**管道入口太窄**,合格的事件根本进不了

### 4. 即便 gate 打开,这类错也不适合用 `regex + extract_logic` 表达

哪怕修了 issue #4,把 "Until 30 Jun 2026" 喂给 DeepSeek,prompt schema 让模型产出 `regex_pattern + extract_logic`。但实际需要的修复是"匹配 `Until\s+(...)`,把捕获的日期赋给 `end_time` 而不是 `start_time`" —— 这是**角色互换规则**,不是格式识别规则。DeepSeek 的 prompt 对非纯格式任务严重偏置 ONE-OFF,不太可能稳定产出这种规则。

类似地:

- "SISTIC 多场 series 选 run-open date 而不是未来 end date" —— 业务决策
- "OnePA list-API vs detail-page 优先级" —— 业务决策
- "Meetup 在线活动用主办地时区,不是 SGT" —— 业务决策

这些都不是格式问题,只能 per-source 写代码。这就是 PR #11 的 14 个 fix commit 全部是修业务逻辑、而不是加新规则的原因。

## 汇总表

| 错误类型 | audit 占比 | 规则系统能修吗? | 实际怎么修 / 已修 |
| ----- | ----- | ----- | ----- |
| API 用错字段 / 选错场次 / list vs detail | ~70% | ❌ 业务逻辑,需要人类写 per-source 代码 | PR #11 commits `60bb5f0`(meetup)/ `57e182a`(onepa)/ `09bdae2`(eventbrite)/ `7bcc7c0`(visitsg)/ `6d36e03`(sportshub)等 |
| 语义错但 parse 成功(GBTB Until / SISTIC future-guard) | ~20% | 理论上能,但 validator gate(#4)拦住 | PR #11 commit `6c0e311`(GBTB)+ 待修 SISTIC future-guard |
| audit-side false positive(SGT/UTC slice / 占位 JSON-LD) | ~7% | ❌ 不是真错 | audit skill commit `cab8ac3` |
| `raw_date_text` 真是 parser 看不懂的格式 | ~3% | ✅ 这才是规则系统的射程 | DeepSeek 自动学 → 已沉淀 111 条 |

规则系统**正在工作** —— 只是它能解决的是占比 ~3% 的那一类。剩下 ~97% 是别的问题。

## 推论

- 别用"规则数量增长"衡量 date 准确率 —— 两个指标量的根本不是一回事。
- validator gate(issue #4)是规则不增长更快的最大原因,但即便修好 #4,规则系统覆盖率也只能从 3% 提到大约 10-15%,远到不了 audit 的全表面。
- 现实路径是**两条平行修复轨**:
  - per-source 业务逻辑,人类 PR 修(PR #11 就是范例 —— 14 commit,处理了约 80% 的 audit 错,平均每个 commit < 100 行)
  - 格式类失败,规则系统自动学(等 #4 落地后会改善)
- 一个合理的内部心智模型:
  - 规则系统 → 修"识别不出来的日期格式"
  - audit → 抓"提取了错的意思"和"走错管道"
  - 两个集合几乎不交。

## 下一步具体动作

落地 issue #4(scraper 加 `extraction_fallback` 标记 + drift detector),让第二条修复轨打开。之后观察规则系统在新流量上是否真的开始增长,如果"角色互换规则"那一类真的够得着,再回头看 prompt 设计。

## 相关

- [`2026-05-01-rootcause.md`](./2026-05-01-rootcause.md) —— 跨源 root-cause 顶层聚合
- [`2026-05-01-rootcause-{A..E}.md`](./) —— per-source root-cause 详细
- [`2026-05-01.md`](./2026-05-01.md) —— audit 报告本身
- [`prices-2026-05-01.md`](../prices-2026-05-01.md) —— 价格 audit
- GitHub issue #4 —— validator 太窄
- GitHub issue #8 —— saveRule gate / 可观测性
- GitHub issue #10 —— saveRule 防御性 throw + 邮件 digest(已 ship 在 PR #11)
