# Root Cause Analysis — Agent B (natgallery)

audit 快照：`docs/audits/event/2026-05-01.md`（date/time + category）以及 `docs/audits/prices-2026-05-01.md`（price）。Pipeline：`apps/scraper/src/sources/national-gallery.ts`（sitemap → JSON-LD 详情页 → ticket-block lifter → upsert）。

总览数据（修复前快照）：
- Date/time：4 wrong-date / 184 correct（97.9%）
- Category：188 events — 9 wrong，0 missing，90 wrong-free → 47.3% 准确率
- Price：price audit 中 8 个 DB_MISSING ticket-block 价格，event audit 中 76 个 DB-missing-but-source-has-price，1 个 is_free mismatch

2026-05-01 的修复批次（工作分支上的 `67e693a`，等同于 prompt 中提到的 `565d968`）扩展了 ticket-block label 集合，新增 4 个 fallback 策略，并收紧了 `computeIsFree`。该 commit 解决了大部分 **price** + **wrong-free** 的情况，但未涉及 **date** 问题以及已知付费事件上缺失的 **free-category-on-known-paid-events**。

---

## Date/Time issues

audit 列出 natgallery 的 4 个 `wrong_date` 行（`event/2026-05-01.md` 第 73–76 行）。它们分为两个不同的主题——只有一个是真正的 bug。

### Theme D1 — "Daily / 5-year placeholder" guided tours (3 rows): false-positive flag

**影响范围**：3 个（DBS Singapore Gallery Highlights、Highlights of the Gallery Guided Tour、Building Highlights）。

**示例**：
```
DB Start = 2026-04-30 (today's next-occurrence)
JSON-LD start = 2025-04-02T00:00:00+08:00, end = 2030-04-02T00:00:00+08:00 (5-year span)
Auditor verdict: wrong_date
```

**根因**：这是 auditor 在比较已存储的 **next-occurrence** 与 JSON-LD 的原始 start。我们的 scraper 通过 `applyWhenProse` 故意将这些 recurring tours 向前滚动。参见 `apps/scraper/src/sources/national-gallery.ts:113-184`：

- `looksLikePlaceholderStart`（line 113）识别 SGT-midnight 与 08:00-SGT placeholder。
- `applyWhenProse`（line 136）解析可见的 "When:" block，通过 `generateOccurrences` 构建 occurrences，并将 `start_time` 重写为 **first matching weekday**（line 170：`event.start_time = ${first.date}T${first.start_time ?? "00:00:00"}+08:00`）。
- `looksLikePlaceholderEnd`（line 197）在 end ≥ 2099 以及 SGT-midnight start 且 span > 365 天时返回 true，P1 fallback 会将 `end_time` 置 null（line 271）。

因此存储的 start 为 2026-04-30（一个 Wednesday，匹配今天）是正确的 "next session" 输出。JSON-LD 中的 2025-04-02 是 CMS placeholder，而 2030-04-02 end 在 UI 中无法使用。

**修复**：**代码已正确**。该 audit 判定属于 false-positive —— audit 脚本应当将 JSON-LD end-year ≥ 2030（或 end = +5 years from start）的 natgallery 行视为 recurring 并跳过严格相等的日期检查，与它已经对 occurrence 行所做的处理一致。无需 scraper 改动。

可选的防御性改动（低优先级，`apps/scraper/src/sources/national-gallery.ts:248`）：当 `applyWhenProse` 成功时，也用 prose 覆盖 `raw_date_text`（line 143 已在做）—— 无需进一步处理。

### Theme D2 — Stale row from pre-rewrite scraper, JSON-LD end missing (1 row): real bug

**影响范围**：1 个（Keppel Centre for Art Education）。

**示例**：
```
DB Start = 2023-12-15T16:00Z (= 2023-12-16 00:00 SGT)
JSON-LD: start=2026-04-30T11:00:00+08:00, end="-" (i.e. missing)
```

**根因**：`fetchAndExtract` 中的 early-exit guard：

```ts
// apps/scraper/src/sources/national-gallery.ts:220
if (!ev || !ev.name || !ev.startDate || !ev.endDate) return null;
```

当 JSON-LD `endDate` 缺失时（Keppel 是常设画廊，CMS 留空 end），parser **直接 bail**，因此该行从未被重新 upsert。2023-12-16 时间戳是 pre-rewrite scraper 的残留物（`5ca44b6` commit message："Replaces the previous /content/nationalgallerysg/.../listing.ngs.json scraper"），现已被冻结。

这同时解释了为何 Keppel 在 price audit（line 661）显示 `null SGD` —— 同一个 early-exit 也终止了 price extraction。

**修复**：从 required-fields 列表中移除 `endDate`。natgallery JSON-LD 在 permanent exhibits 与 "Daily" tours 中经常出现 endDate 为空的情况；pipeline 后续部分（`looksLikePlaceholderEnd`、`applyWhenProse`）已经允许 `end_time` 为 null。

```ts
// apps/scraper/src/sources/national-gallery.ts:220
- if (!ev || !ev.name || !ev.startDate || !ev.endDate) return null;
+ if (!ev || !ev.name || !ev.startDate) return null;
```

之后在 line 241：
```ts
- end_time: ev.endDate,
+ end_time: ev.endDate ?? null,
```

之后，`looksLikePlaceholderStart` 会在 SGT-09:00 placeholder 上触发，`applyWhenProse` 会运行，该行会自我修正。

---

## Category issues

有两个主导主题。来自 audit 的 category 段子分类（188 个 natgallery 行）：9 `wrong`，0 `missing`，90 `wrong_free`。在这 90 个 wrong-free 中，23 个含有子串 `missing 'free' but event is free`，1 个含有 `category includes 'free' but page/price says paid`。剩余约 66 个属于 auditor 希望除 `arts` 之外再加上 `music` tag —— 见下文 Theme C2。

### Theme C1 — Free events not getting `free` category (~89 of 90 wrong_free)

**影响范围**：约 89 个（事件 lines 568–591 加上隐藏在 `_(77 more)_` 后的 77 个）。

**示例**：
- "Fear No Power: Women Imagining Otherwise" — DB `arts`，audit 想要 `music, arts, free`
- "SG60 WeCare Arts Exhibition @ CDC" — DB `arts`，audit 想要 `arts, free`
- "Painting with Light 2025 | Q&A with Guest Programmer Philippe U. del Drago" — DB `arts`，audit 想要 `arts, free`

**根因**：natgallery scraper 在构造时硬编码 `is_free: false`，仅当 title 或 description 含有 "free / complimentary / no charge" 关键字时才通过 `computeIsFree` 翻转。参见 `apps/scraper/src/sources/national-gallery.ts:243`：

```ts
is_free: false,
```

…以及 line 265：
```ts
event.is_free = computeIsFree(title, description, event.price_min);
```

`computeIsFree`（line 47）要求 `${title} ${description}` 中匹配 `/\bfree\b|\bcomplimentary\b|\bno charge\b/i`。natgallery 的 description 被截断到 500 字符（line 228），所以 "Free admission" 这句话——它通常出现在详情页后面的 "Ticket Information:" block 中——*不在* haystack 内。

Pipeline 确实会提取 `ticketProse`（line 255），并*能够*告诉我们可见的 ticket block 是否包含 "Free admission" / "FOC" 等等，但 `computeIsFree` 只看 `title` 和 `description`，不看 ticket prose。

随后在 `lib/upsert.ts:48-67` 中，`categorizeEvent` 被以 scraper 提供的明确 `isFree=false` 调用，所以 `effectivelyFree` 分支（`categorize.ts:341`）永远不会进入，`free` category 也永远不会被追加。（`categorize.ts:339` 只在 `isFree === true` 或 price + isFree 全为 null 时才加 `free` —— 而 natgallery 从不传入 `null`。）

**修复**（不在 `565d968` 中）：

1. 让 `computeIsFree` 参考 ticket prose。在 `national-gallery.ts:265`：
```ts
- event.is_free = computeIsFree(title, description, event.price_min);
+ event.is_free = computeIsFree(title, description, event.price_min, ticketProse);
```
并扩展 `computeIsFree`（line 47）使其接受第 4 个 `ticketProse?: string` 参数，并将其 OR 进 haystack：
```ts
const haystack = `${title} ${description ?? ""} ${ticketProse ?? ""}`;
```

2. 同时扩展关键词集合（line 53）。natgallery 使用 "Free admission"、"Admission is free"、"Free programme"、"FOC"、"No registration required"：
```ts
- if (!/\bfree\b|\bcomplimentary\b|\bno charge\b/i.test(haystack)) return false;
+ if (!/\bfree\b|\bcomplimentary\b|\bno charge\b|\bfoc\b|free\s+admission|free\s+programme/i.test(haystack)) return false;
```

3. 作为结构性 fallback，当 `parseTicketPrice(ticketProse)` 返回 `null` 且 `ticketProse` 匹配 `/free|admission/i` 时，将 `is_free` 设为 true。目前解析失败会让 `price_min/max` 保持 undefined，`is_free` 默认为 false，所以即便 ticket block 实际写着 "Admission is free"，upsert 仍会落入一个看起来付费的行。

**状态**：**`565d968` 未处理**。该 commit 仅扩展了 ticket-block extractor，并收紧了 negative-price short-circuit；它没有把 ticket-prose 喂给 free 决策。

### Theme C2 — Auditor "music" suggestion on tours/talks (~66 of 90 wrong_free, 9 wrong)

**影响范围**：约 66+9 个（例如 lines 504–512 wrong：`arts → music`；许多 wrong_free 行希望是 `music, arts, free`）。

**示例**：
- "The Tourist Gaze | A Study of Postcards with Goh Sze Ying" → audit 想要 `music`
- "Curator Tour | He Xiangning: Ink & Intent" → audit 想要 `music`
- "Panel Discussion | The Powers That Shape Us" → audit 想要 `music`
- "Back-of-House Guided Tour" → audit 想要 `music, workshops`

**根因**：这**主要是 audit 端的 false-positive**，并非 scraper bug。

audit 给出 "music" 建议似乎是因为 `tour` 或 `panel` 一词匹配了 auditor 宽松的 music 关键词列表（curator/guided tour 不是 music event）。我们 `lib/categorize.ts` 中的 scraper 逻辑在这里是正确的：
- natgallery scraper 传入 `categoryHint = "${title} ${venueLabel}"`（line 235），并通过 `categorize.ts:245,321` 的 `ARTS_SOURCES.has(source)` 默认归到 `arts`。
- 我们故意**不**对 natgallery 应用 "tour/live → music" 提示（`categorize.ts:248` 中 `MUSIC_SOURCES = {sistic, sportshub}`），这是正确的：natgallery 的 tour 是画廊主导的艺术 tour，不是 concert tour。

唯一一个*确实*属于真正 bug 的行是：
- "Guided Tour for Into the Modern: Impressionism..." — DB `music, arts`，audit 想要 `music, free`。DB 出现 `music` 的原因是 title 含 "tour"，且 title 命中了 **non-source-gated** EXTRA_PATTERNS music regex `/\btour\b.*\bin singapore\b/i`（`categorize.ts:237`）。对 natgallery 行而言，source-gated 的 `tour/live → music` 规则会显式跳过该 source —— 但更宽泛的 `EXTRA_PATTERNS.music` regex 仍会无视 source 应用。

那个 EXTRA_PATTERNS regex（`/\btour\b.*\bin singapore\b/i`）原本意在捕捉 "Taylor Swift Tour in Singapore" 这类 concert tour，但它在 "Guided Tour for ... in Singapore" 上 false-positive。收紧到要求 concert 上下文（如要求 "concert"、"live"、"world tour" 或一个已知艺人名称）会有帮助，但目前的准确率影响仅为 1 行。

**修复**：无需 scraper 改动。如果要让 audit 静默，可更新 audit 的 category-comparison heuristic：当 source 为 `natgallery` 且 title 包含 `tour`、`panel discussion`、`talk`、`curator` 或 `dialogue` 时，丢弃 `music` 建议。

**状态**：**`565d968` 未处理**。低优先级 —— auditor 错了，scraper 没错。

### Theme C3 — `arts, free` on a paid event (1 wrong_free row)

**影响范围**：1 个（Dalam Southeast Asia: Figuring A Scene，line 581 + 715）。

**示例**：DB `arts, free`，audit 想要 `arts`。Price audit 显示 DB `is_free=true`，但页面显示 5–5 SGD。

**根因**：`computeIsFree` 在 title 或 500 字符 description 中匹配到了 `\bfree\b`（很可能是 "feel free to"、"free entry for…" 等中的 "free"），`565d968` 之前的 ticket-block lifter 未找到 price（strict-span regex 漏掉了该页布局），所以 `priceMin` 为 null，line 54 的 negative short-circuit（`if (priceMin != null && priceMax > 0) return false;`）也没触发。

**修复**：**已在 `67e693a` (= `565d968`) 中处理**。一旦更宽的 `extractTicketBlock` 策略从页面提取出 `$5`，`lib/upsert.ts:50-54` 的 upsert-time price-priority correction 会将 `is_free → false`，然后 recategorize 去掉 `free`。

---

## Price issues

### Theme P1 — Ticket-block layout missed (8 DB_MISSING in price audit, ~76 in event audit)

**影响范围**：price audit 中 8 个（Members' Exclusive HCC Tour、GalleryToddlers!、Curator Tour | He Xiangning、Slow Art with Friends、Let's Create! Chinese Ink Workshop、Insider Series Panel、F is for Reading Club、Messy Morning），加上 event audit 中约 76 行的长尾（lines 635–676 + truncation），全部为 "DB null, source N–M SGD"。

**示例**：
- "GalleryToddlers!" — 页面写 `$15 (per adult-child pair)`，DB 为 `null`
- "Curator Tour | He Xiangning: Ink & Intent" — 页面写 `$55 (Standard) and $50 (Concession)`，DB 为 `null`

**根因**（`565d968` 之前）：原始 `TICKET_BLOCK_RE` 仅匹配单一严格结构 `<span><b>Ticket Information:</b>...</span>`。当 CMS 把同一 block 渲染为 `<h4>Ticket Information</h4><p>$15 …</p>`、`<strong>Admission:</strong> S$5` 或纯 prose 时，提取静默失败，`price_min/max` 保持 null。label 也仅限 "Ticket Information"，漏掉了使用 "Admission"、"Programme Fees" 或 "Workshop Fees" 的页面。

**修复**：**已在 `67e693a` (= `565d968`) 中处理**。参见 `apps/scraper/src/lib/handlers/natgallery-ticket.ts:26-71`：
- 更宽的 label 集合：`Ticket Information | Admission | Programme Fees? | Workshop Fees?`。
- 按优先级的 4 个 fallback 策略：`STRICT_SPAN_RE` → `HEADING_PARAGRAPH_RE` → `BOLD_INLINE_RE` → `PROSE_RE`。
- `extractTicketBlock` 依次走每个策略，返回第一个能通过 `parseTicketPrice` 解析出数值价格的结果，若全都解析失败则 fallback 到第一个非空匹配。
- `parseTicketPrice` 现在能处理 `S$N`、`SGD N`、`N SGD` 以及使用 `-`、`–`、`—` 的 range。

### Theme P2 — Per-pax / per-pair / "Concession" parses with imprecise range (already handled, monitoring)

修复后的 parser 会从 "$55 (Standard) and $50 (Concession)" 中提取 `$50 and $55` 为 `min=50, max=55, currency=SGD`。`$15` 上的 "(per adult-child pair)" 标注被丢弃 —— 对我们 schema 而言无所谓（我们不建模 per-attendee 语义）。

仍然开放的边界情况："Context-priced: cation (Expression Workshop) S$20, per participant"（price audit 中 "Let's Create!" 行，line 80）—— auditor 的片段显示 prose 是碎片化的。新的 `PROSE_RE`（label-then-200-chars-up-to-newline）应仍能匹配 `S$20`，但 audit 中的 `cation` typo 暗示存在 HTML noise；修复落地后需要验证。

### Theme P3 — Stale row, page never re-parsed (1 row, same as Theme D2)

Keppel Centre for Art Education 出现在 price audit 的 line 661（`null–null vs 5–15 SGD`），原因与 Theme D2 相同 —— 缺失 `endDate` 时的 early-exit 跳过了 parsing。修复 D2 即可同时修复此项。

### Theme P4 — `is_free` mismatch (1 row)

与 Theme C3 相同 —— Dalam Southeast Asia。已被 `565d968` 覆盖。

---

## Summary

| Theme | Count | Status | Fix location |
| ----- | ----- | ------ | ------------ |
| D1 — "Daily" tours flagged wrong by audit | 3 | scraper 正确，audit false-positive | (no change) |
| D2 — Missing endDate skips event entirely | 1 | **open** | `national-gallery.ts:220, 241` — drop `!ev.endDate` guard |
| C1 — Free events never get `free` category | ~89 | **open** | `national-gallery.ts:265` + `computeIsFree` widen haystack/keywords |
| C2 — Auditor "music" suggestion on art tours | ~75 | scraper 正确，audit false-positive | (no change; optional `EXTRA_PATTERNS.music` tightening) |
| C3 — `arts, free` on paid event | 1 | **fixed in `565d968`** | `natgallery-ticket.ts` |
| P1 — Ticket-block layout missed | 8 (price audit) / ~76 (event audit) | **fixed in `565d968`** | `natgallery-ticket.ts` |
| P2 — Per-pax / range edges | minor | monitor | `natgallery-ticket.ts:86-125` |
| P3 — Same as D2 | 1 | **open** | same as D2 |
| P4 — Same as C3 | 1 | **fixed in `565d968`** | same as C3 |

`565d968` 之后仍有两个独立的小代码改动：

1. **移除 `!ev.endDate` early-exit**：在 `apps/scraper/src/sources/national-gallery.ts:220`。像 Keppel 这样的 permanent exhibit 是没有 endDate 发布的；pipeline 后续部分已经允许 `end_time = null`。单行修复。

2. **将 ticket-block prose 喂入 `computeIsFree`**：在 `apps/scraper/src/sources/national-gallery.ts:47-64,265`，并扩大 free-keyword regex 包含 `foc`、`free admission`、`free programme`。否则约 89 个免费 natgallery 事件的 category 列表会缺失 `free`，这是 natgallery 47.3% category 准确率的最大单一贡献因素。

剩余的 audit 投诉（Theme D1 "Daily" tours、Theme C2 "music for tours"）是 auditor 端的 false-positive —— scraper 输出是正确的。
