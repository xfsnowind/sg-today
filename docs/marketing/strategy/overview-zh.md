# SG Today — 营销增长策略

**日期：** 2026-04-04
**产品：** SG Today — "新加坡今天有什么活动"
**核心口号：** 新加坡所有活动，一站搞定。

---

## 竞品分析

| 竞品 | 优势 | SG Today 填补的空白 |
|------|------|-------------------|
| Fever | 全球2亿月活，自制活动（如烛光音乐会） | 不覆盖社区/草根活动 |
| Eventbrite | 成熟的票务生态 | 仅展示付费发布的活动，大量免费/社区活动缺失 |
| TimeOut SG | 编辑品牌影响力强 | 每天仅推荐约5个活动，无法覆盖数百个 |
| Visit Singapore | 政府官方背书 | 仅面向游客的大型活动，不贴近本地生活 |
| TripAdvisor/Viator | "things to do" 类关键词域名权重高 | 静态景点列表，非实时活动信息 |
| Telegram 频道 (SG Free Events, SG Kiasu Deals) | 实时推送，新加坡社群活跃 | 纯文字、无筛选、无活动验证、按时间排列（难以按日期/分类浏览） |

**SG Today 的护城河：** 唯一同时聚合 Eventbrite + OnePA 社区中心 + NParks + 大学活动 + Reddit + Meetup + 滨海湾花园 + 国家美术馆的平台。

---

## 一、SEO 搜索引擎优化策略

### 目标关键词

| 关键词 | 预估月搜索量 | 竞争度 | 策略 |
|--------|------------|--------|------|
| things to do in singapore today | 40K+ | 极高 | 首页 SSR + Schema 结构化数据 |
| free events singapore | 8K | 中等 | 首页展示免费活动 |
| singapore events this weekend | 12K | 高 | `/events/weekend` |
| family events singapore | 3K | 低 | `/events/today/family` |
| free things to do in singapore this weekend | 6K | 中等 | `/events/weekend` |
| workshops singapore | 2K | 低 | `/events/week/workshops` |
| concerts singapore today | 1.5K | 中等 | `/events/today/music` |
| singapore events tomorrow | 5K | 中等 | `/events/tomorrow` |
| art exhibitions singapore | 2K | 低 | `/exhibitions` |
| food events singapore this week | 1K | 低 | `/events/week/food` |
| sports events singapore | 1.5K | 低 | `/events/today/sports` |
| singapore events next week | 3K | 低 | `/events/next-week` |

### 长尾关键词机会（低竞争度）

- "what to do in singapore when it rains"（下雨天去哪）
- "cheap date ideas singapore"（便宜约会点子）
- "things to do in singapore at night"（晚上去哪）
- "free things to do in singapore with kids"（带娃免费活动）
- 地区词："events near clementi"、"jurong east things to do"

### 技术 SEO 行动项

- ✅ **SSR 迁移** — 首页已改为 Server Component，服务端预取活动数据后客户端 hydrate，彻底消除 CSR 不可爬取问题
- ✅ **Event Schema（JSON-LD）** — `WebsiteJsonLd` 和 `EventListJsonLd` 组件已部署到所有 SSR 页面，符合 Google Rich Results 要求
- ✅ **动态 sitemap** — `app/sitemap.ts` 自动生成 41 条 URL（首页 + 5 个日期页 + 35 个日期×分类页），含 `changeFrequency` 和 `priority`
- ✅ **robots.ts** — `app/robots.ts` 允许全部爬虫并指向 sitemap
- ✅ **OG / Twitter 元数据** — `layout.tsx` 已添加完整 `openGraph` + `twitter` 元数据，`metadataBase` 指向 `https://sgtoday.sg`
- ✅ **next/font 迁移** — 字体改用 `next/font/google` 加载（零 CLS），移除外部 `<link>` 标签
- ✅ **Meta 标题模板** — 每页独立 `title` 和 `description`，含月份时效信号
- ✅ **着陆页（35 个 SSG 页面）** — 通过 `generateStaticParams()` 动态生成：
  - `/events/[date]` — 5 个纯日期页（today、tomorrow、weekend、week、next-week）
  - `/events/[date]/[category]` — 35 个日期×分类组合（5 个日期 × 7 个分类）
  - 全部构建时预渲染，含 SEO 元数据、JSON-LD 和 sitemap 条目
  - 每页独立 `<title>`、`<meta description>` 和 Open Graph 标签
  - 示例：`/events/tomorrow/music`、`/events/next-week/workshops`、`/events/weekend/family`
- ✅ **WhatsApp 分享按钮** — 活动卡片上的分享图标，优先使用 Web Share API，降级为 WhatsApp 链接
- ✅ **日期准确率：99.3%** — 自动化审计系统验证全部 1,033 个活动与源网站数据一致。详见 `docs/audits/date-time/2026-04-19.md`
- ✅ **周期性活动系统** — 工作坊、导览、演出通过 `event_occurrences` 表按天显示正确时间。统一文本解析器覆盖所有数据源
- ✅ **智能日期筛选** — "本周"（工作日）/"下周"（周末）+ 按日期分组显示。周日的"周末"仅显示未来活动

### 数据质量 — 信任信号与竞争优势

SG Today 的数据准确率是核心差异化优势。自动化审计验证每一条活动信息与源网站一致。

| 指标 | 数值 | 详情 |
|------|------|------|
| 可验证准确率 | 99.3% | 1,023/1,030 条活动验证正确 |
| 数据源数量 | 14 个活跃源 | SISTIC、NLB、Eventbrite、Meetup、OnePA、GBTB、NParks、VisitSG、SportHub、NatGallery、Esplanade、Sentosa、Mandai、ActiveSG |
| 周期性活动 | 已支持 | 工作坊、导览、演出按天显示正确时间 |
| 更新频率 | 每6小时 | GitHub Actions 定时任务 + 抓取后验证 |
| 测试覆盖率 | 98.2% 语句覆盖 | 抓取器、前端、supabase-client 共 1,370 个测试 |

**对营销的意义：**
- "我们验证每一条活动" 是竞品难以复制的信任信号
- 日期准确率避免用户踩坑（去到现场发现日期错了）
- 周期性活动按天显示（每日时间）是独特功能 — 多数竞品只显示一个日期范围

### SEO 内容矩阵

35 个 SSG 页面构成自动扩展的内容矩阵：

| 日期 | 音乐 | 艺术 | 美食 | 体育 | 亲子 | 工作坊 | 其他 |
|------|------|------|------|------|------|--------|------|
| **今天** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **明天** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **周末** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **本周** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **下周** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

每页独立元数据，例如：
- 标题："Family Events in Singapore This Weekend"
- 描述："Discover family events happening in Singapore this weekend — outdoor festivals, museum activities, kids workshops..."
- URL：`sgtoday.sg/events/weekend/family`

活动每天更新，页面保持新鲜 — 对 Google 是强排名信号。

---

## 二、社交媒体策略

### 平台优先级

| 平台 | 目标受众 | 选择理由 | 优先级 |
|------|---------|---------|--------|
| 小红书 | 中国游客、本地华人、年轻白领 | 新加坡增长最快的生活内容平台；活动发现天然适合图文种草；互动率高 | **P1** |
| Reddit | 技术群体、外籍人士 | r/singapore 非常活跃；"边做边分享" 的风格很受欢迎 | **P1** |
| Instagram | 年轻本地人、游客 | 视觉优先；活动发现天然适合图片展示 | P2 |
| Facebook | 30-55 岁本地用户、家长群、外籍社区群 | 触达家长画像最强的渠道；新加坡 Facebook 群组（如 "Singapore Mums"、"Expats in Singapore"）至今仍能产生可量化的引流；现有 Open Graph 体系已可直接复用 | P2 |
| ~~Threads~~ | — | **2026-10-01 起停用** — 不再生成，也不再发布 | — |

### 事件选择 — 跨平台共享评分规则

以下规则适用于小红书和 Instagram 的**每一个** carousel theme。代码权威：`apps/scraper/src/social/types.ts` (`THEMES`) + 同目录的 `score.ts` (`scoreEvent`)、`select.ts` (`selectEvents`)。

**"免费" 是软信号，从来不是硬过滤。** 在所有 theme（包括 `weekend-essentials`）里，免费活动通过 `valueBias` 获得加分，但一个有强势照片 / 标志性场馆 / 受众加分的付费 marquee 仍然可以凭分胜出。把 free 作为 SQL 硬过滤（`categoryFilter="free"` 在查询阶段排除付费活动）的旧路径**已经在 theme 默认值里弃用** —— 代码里只保留它作为未来 CLI flag 的可选覆盖。

这样做避免两种失败模式：

- **免费 ghetto。** 一份排除所有付费活动的 "周末免费" 指南，最终只剩图书馆 storytimes + NLB workshops，视觉同质化严重，并错过本可作为 carousel 锚点的本地 band gig 或 pop-up 市集。
- **硬过滤脆弱性。** 当可用的免费活动恰好都聚集在同一个 topic（比如 8 个里有 5 个是同一系列的读书会），主题集群上限（`≤ 2 / topic`）就没有别的选项可退。把 free 软化成 +1 评分加分，让集群上限可以伸到付费活动去填空缺。

各 theme 的偏好权重（在 `score.ts`）：

| `valueBias` | 免费活动分 | 付费活动分 | 使用 theme |
|---|---|---|---|
| `free` | `+1` | 基础（不扣分） | `weekend-essentials` |
| `balanced` | `+1`（破并列用） | 基础 | `week-preview`、`family`、`next-week` |
| `value` | `+0` | `+1` / `+2` / `+3` 按价位（≥$30 / ≥$80） | `weekend-guide` |

**优先于偏好的通用底线。** 不管 bias 怎么设，每个被选中的活动必须通过：

- `image_url` 是高清可用（不能是 `null`、不能是占位图）。
- `is_sold_out=false` 且 `status='active'`。
- 仅未来活动 + 提前量缓冲（发布时刻 + 12 小时）。详见 `legacy/_shared/social-post-self-audit.md` Pre-flight #4。
- 主题集群上限：单个主活动类型（reading / 语言学习 / 寺庙 / 手作 / 食物市集 / tour / 演唱会）在 8 个 slot 里最多占 2 个。

偏好决定**怎么排序**；底线决定**谁有资格**。

**Free 是 nice-to-have，不是目标比例。** `valueBias=free`（被 `weekend-essentials` 使用）只是一个软性的 `+1` 评分加分 —— 故意做得很小。carousel 可能仍然偏向预算友好，因为免费活动有这个小加分，但实际输出的 mix 由评分排序产生。**没有**要求达成某个免费/付费比例，**没有**要求必须包含付费活动，**也没有**要求必须包含免费活动。如果排名 top N 在该日期窗口恰好全是免费，就发全免费；如果一个标志性场馆的付费演出分数压过三个免费选项，就在它们的位置发付费演出。selector 不监督 mix；caption 反映实际 landing 的内容即可。

**Free 是中等级别信号 —— 永远不能做 hero copy。** 即使一个 carousel 恰好 9/12 或 9/9 都是免费，"free / 免费 / 0 元 / $0" 也**不得**占据以下任何 hero 位置：

- 封面标题（`cover.png` 标题 L1+L2 —— 例如 ❌ `周末免费玩 / 12 件 0 元`、❌ `Free This / Weekend SG`）
- caption 标题（rednote 的 `## 标题` 单行、IG `## Caption` 段首句 —— 例如 ❌ `周末 12 件免费玩｜0 元也好玩`、❌ `9 free things to do — every single one $0`）
- caption 开头 hook（正文第一个非标题段落 —— 例如 ❌ `12 件活动，11 件免费 👇`）
- 收尾 CTA（例如 ❌ `📌 0 元党看过来！`）
- hashtag 集群挤占（7-10 个 tag 里超过 ~2 个免费相关 —— ❌ `#SGFree #FreeInSG #SaveMoneyInSG` 整组堆在一起）

Free **可以**出现在这些中等级别位置（保留）：

- 每张 slide 的单事件价格行（例如 ✅ `💰 免费` 一行 36-40px，紧挨时间/地点）
- caption 列表里每条活动后的价格标注（例如 ✅ `4️⃣ 青年书缘《第七天》... 💰 免费 · 17–25 岁`）
- 更宽 discovery tag 集合中 1-2 个免费相关 hashtag（例如 ✅ `#新加坡免费` 出现一次，跟 `#新加坡周末` `#新加坡亲子` 等并列）

hero copy 必须反映 carousel **发现到的内容** —— 多元角度、标志性场馆、cluster 多样性（"演唱会 + 华文 + 自然 + 社区"），不是价格主张。这条规则防住两种失败模式：(a) 价格主张型 hero 看起来像穷游清单，会把 marquee pick 低估（比如一个 "0 元周末" caption 里 slot 1 放着邓紫棋 $168-$358，读起来矛盾）；(b) 下周 mix 变成 50/50 付费/免费时，价格主张模板会崩，整篇 post 显得 off-brand。

这条规则要防的真实事故（2026-05-23 post）：封面标题 `周末免费玩 / 12 件 0 元` + caption hook `12 件活动，11 件免费 👇 省钱又出片` 被发出去，但 slot 1 是 G.E.M. $168-$358 的演唱会 —— hero framing 跟实际内容打架。discovery framing（`本周末新加坡 12 件好玩` / `9 ways to spend your weekend`）对任何 mix 都能稳住。

### 小红书计划

**账号设置：**
- 通过手机号在小红书 App 注册
- 网页发布：https://creator.xiaohongshu.com/publish/publish
- 昵称：SG Today 新加坡活动日历
- 简介：新加坡活动一站式发现平台 🇸🇬 每日更新 | 免费活动 | 周末好去处 | sgtoday.sg

**内容支柱（笔记类型）：**

| 支柱 | 频率 | 格式 | 示例标题 |
|------|------|------|---------|
| 🆓 免费活动攻略 | 每周2次 | 图文（6-9张） | "新加坡本周5个免费活动！不花钱也能玩得开心 🎉" |
| 🌴 周末去哪玩 | 每周五 | 图文轮播 | "这个周末新加坡最值得去的8个活动 📅" |
| 👨‍👩‍👧 亲子活动推荐 | 每周1次 | 图文 | "带娃去哪？新加坡本周亲子活动合集 👶" |
| 🎨 展览/演出种草 | 每周2次 | 图文 + 视频 | "新加坡国家美术馆新展太绝了！免费入场 🖼️" |
| 📍 隐藏好去处 | 每周1次 | 图文 | "本地人才知道的新加坡小众活动 🤫" |
| 🎵 演唱会/音乐节 | 按需 | 图文 | "BTS新加坡演唱会全攻略：时间+票价+交通 🎤" |

**内容排期：**

| 日期 | 时间 (SGT) | 内容 |
|------|-----------|------|
| 周一 | 12:00 PM | 本周活动预览 |
| 周二 | 12:00 PM | 科技活动 (Tech) |
| 周三 | 12:00 PM | 亲子/家庭活动 |
| 周四 | 12:00 PM | 演出现场（Live Music —— 演唱会 / 派对 / 音乐节） |
| 周五 | 8:00 AM | 周五晚去哪（Friday Night —— 当晚 17:00 起的活动） |
| 周五 | 11:00 AM | 周末活动攻略 — **最佳发布时段** |
| 周日 | 6:00 PM | 下周值得期待 |

> 没有周六时段 —— 周五晚的「周末活动攻略」已覆盖周末。排期变更史：2026-07-25 删去周六「免费活动合集」；周一「本周活动预览」曾在同次精简中删去，2026-07-26 恢复。

> **`tech` 有意比其他主题短。** 它是唯一只筛一个窄分类的主题，实测每周可用
> 活动约 5–14 个，而「全分类」主题是 12 个。它的 slide 下限是 6
> （`apps/scraper/src/social/types.ts` 的 `eventFloor`）；用泛泛的数字技能
> 工作坊凑数，代价比帖子短一点更大。

> **`friday-night` 只卖一个晚上，所以也比较短**（2026-10-09 新增）。周五发帖时
> `weekend` 窗口从周六开始，所以此前没有任何帖子覆盖周五晚上这个下班后的时段。
> 它的窗口是发布当天 17:00 到午夜，不限分类；目标 小红书 12 / IG 10，下限 8 / 6
> （`eventTarget` / `eventFloor`）。标题含夜生活关键词（party / live / gig /
> concert / comedy / drinks / bar / jazz / dj / night …，按整词匹配）加 +2，
> 把真正的夜间活动排到晚间图书馆讲座之上。08:00 发出，方便读者安排当晚；
> weekend-essentials 在 17:30 跟上。

> **`live-music` 没有自己的分类。** 它筛 `music` 分类，并靠 `scoreEvent` 里的
> +2 关键词加分（festival / concert / party / live / gig / tour / night）把真正的
> 演出排到社区乐队活动之上，`valueBias: "value"` 让售票的大牌演出压过泛泛的免费活动。
> 由于 `music` 分类有意涵盖各类演出，该主题还会额外剔除 detail API `primary_genre`
> 属于 `NON_MUSIC_SISTIC_GENRES` 的 SISTIC 活动（`apps/scraper/src/social/live-music.ts`，
> 由 `social:select` / `social:phase-a` 中的 `liveMusicPool` 执行）—— 例如归为
> "Family Entertainment" 的恐龙秀。

> **上表是小红书的排期。** Instagram 在同样的日子发布，但**时间不同** ——
> 周一 08:00、周二 08:00、周三 08:00、周四 08:00、周五 08:00（friday-night）、
> 周五 17:30（weekend-essentials）、周日 17:30 SGT。
> 有意分成两套：受众不同，而周五 11:00 AM 是小红书实测的最佳时段，不该为了
> 统一而覆盖。Instagram 时间以 `workers/ig-publisher/src/slots.ts` 为准（自动
> 发布器直接读取它）—— 在那里保持同步，而不是在这里。

**发布格式最佳实践：**
- **封面图：** 明亮、简洁，叠加中文标题。由 `/sg-today-rednote` 中的模型以 HTML 设计（不用 Canva）。
  - 尺寸：1080×1440px（3:4 比例，小红书信息流最佳）
  - 包含活动照片 + 标题文字 + 表情符号
  - 避免纯文字封面 — 点击率低
- **正文：** 300-800 中文字。结构：
  - 开头吸引（表情 + 问句或感叹句）
  - 活动详情：📍地点 | 🕐时间 | 💰费用 | 🔗链接
  - 个人点评或推荐
  - CTA："收藏这篇笔记，周末就靠它了！"
- **图片：** 每篇6-9张。混合活动照片 + 信息图 + sgtoday.sg 截图
- **标签：** 每篇最多 10 个，不用 `#SGToday` —— 这个标签在小红书中文索引里搜索量为 0，把名额留给 `#新加坡{垂类}` 标签。品牌露出靠图片水印 + 简介链接，而不是标签。

**标签策略：**

| 类别 | 标签 |
|------|------|
| 核心 | #新加坡 #新加坡生活 #新加坡旅游 #新加坡攻略 |
| 活动 | #新加坡活动 #新加坡周末 #新加坡展览 #新加坡演唱会 |
| 免费 | #免费活动 #新加坡免费 #薅羊毛新加坡 #省钱攻略 |
| 亲子 | #新加坡亲子 #新加坡遛娃 #亲子活动 #新加坡带娃 |
| 生活 | #周末去哪玩 #新加坡探店 #新加坡打卡 #小众景点 |
| 时令 | #新加坡周末好去处 #今天做什么 #下雨天去哪 |

**增长策略：**
- **小红书站内 SEO：** 标题前20字使用高搜索量关键词（对站内搜索排名至关重要）
- **互动引导：** 在帖子中提问 — "你最想去哪个？评论区告诉我！"
- **跨平台引流：** 图片加 sgtoday.sg 水印；正文提及"更多活动在 sgtoday.sg"
- **KOC 合作：** 与1K-10K粉丝账号合作（每篇 SGD 50-300），主打真实种草风格
  - 目标：新加坡生活博主、外籍宝妈账号、学生账号
  - 形式：博主参加免费活动 → 发帖分享 → @SGToday
- **评论互动：** 2小时内回复每条评论（算法加权）
- **收藏夹：** 创建主题收藏夹："免费活动"、"亲子好去处"、"展览推荐"

**追踪指标：**
- 单篇曝光量（目标：平均 >1K）
- 互动率（目标：>5% — 小红书平均为 3-8%）
- 帖子带来的主页访问量
- 简介链接点击量
- 粉丝增长速度（目标：前3个月 +200/月）

**发布工作流：**
1. 周五晚–周日：`/sg-today-weekly-batch` 生成下一周的 7 个主题（小红书轮播 + IG reel + FB 文案），每个主题写入各自的发布日目录
2. 人工审核每张 slide、每个 reel 和每篇文案
3. `/sg-today-social-publish` 用小红书自带的「定时发布」把每篇帖子定到对应时段（创作者中心：https://creator.xiaohongshu.com/publish/publish）；`/sg-today-ig-schedule` 把 IG reel 排进自动发布队列；FB 手动发布
4. 发布后：分享到微信朋友圈获取初始互动

### Reddit 计划

- **首发帖：** "Show r/singapore" — "我做了一个聚合新加坡20+数据源活动的网站"
  - 附首页截图
  - 简要提及技术栈（Next.js、Supabase、TypeScript）
  - 亮点："活动日期会和来源网站核对 — 2026 年 6 月审计准确率 94.6%"
  - 征求反馈："还缺哪些数据源？看到错误信息？一键举报"
- **持续参与：**
  - 监控 r/singapore 中 "things to do"、"what to do this weekend"、"events" 类帖子
  - 用真诚、具体的活动建议回复 + 附 sgtoday.sg 相关页面链接
  - 绝不硬广；先提供价值，自然附带链接
  - 每月发布 "Free Events This Month" 汇总帖（纯文字帖，非链接帖）
- **目标子版块：** r/singapore、r/singaporefi（免费活动）、r/SGExams（学生活动）、r/askSingapore

### Instagram 计划

- **账号：** @sgtoday.sg
- **内容支柱：** "Today's Pick" 限时动态、"Free This Weekend" Reels、"This Week in SG" 轮播图、"Hidden Gem" 帖子
- **标签：** #SGToday #SingaporeEvents #ThingsToDoSG #SGWeekend #SGFree
- **UGC：** 鼓励用户使用 #SGToday 标签，转发用户内容
- **跨平台：** 与小红书相同的主题，英文版 —— reel 优先（1080×1920 的 `reel/` 帧 + `reel-{date}.mp4`）；不做 1080×1080 轮播

### Facebook 计划

**从 2026-10-17 起，Facebook 指的是小组帖，不再是主页帖。** 主页的自然触达几乎为零；在对口的小组里发一份实用的周末清单，会被当成帮忙，而不是广告。Meta 已经关闭了往小组发帖的 API，所以每篇都由人手动粘贴（每周约 15–20 分钟）。帖子由 `/sg-today-fb-groups` 生成，小组登记表和群规在 `apps/scraper/src/social/fb-groups.ts`。

- **小组（2026-10-17 以主页「Sgtoday」身份加入，从搜到的 240 个里看了 28 个后选定）：** All About Singapore - Events（外籍人士，人工审核，隔 10 天才能再发）、Singapore children's activities（家长；不放链接、不加 hashtag、只用英文）、Sengkang & Punggol Neighbours、Group Punggol Sengkang Hougang Kovan（中英双语）、Great Activities For Kids in Singapore。大型外籍群（Expats In Singapore、Singapore Expats Group、Indians In Singapore）和 Mummies in Sengkang/Hougang/Punggol 禁止推广，不要发。
- **每个群每周一篇，各不相同：** 按受众挑活动，用该群的语言、守该群的规则；有共同成员的群换开头（Facebook 会标记几乎相同的帖子）；不能只是把上周的帖子改几个字。居民群只放本区的场馆。
- **格式：** 清单直接写在正文里（末尾一个链接，禁止链接的群不放），配一张 1080×1350 的清单卡片。每条活动写进去之前都先去官网核对。
- **UTM：** `?utm_source=facebook&utm_medium=group&utm_campaign={群}&utm_content={yyyy-mm-wN}`，每个群一个 campaign。
- **指标：** GA4 里 `facebook / group` 的访问量，按 campaign 和周拆分；加上每篇的点赞和评论。连续三周既没有点击也没有互动的群就换掉（候补：All About Singapore - Fitness、Punggol Coast Neighborhood、Rivervale/Compassvale @ Sengkang、Our Tampines Hub SG、Live Music Singapore）。
- **西部：** 没找到合适的居民群（Jurong West、Bukit Batok、Clementi 搜出来的多是美食群或 BTO 群），所以按区清单先从东北区做起。

### Threads 计划

2026-10-01 起停用 — 每周批量不再生成 Threads 文案，也不再在 Threads 发布。旧的 `threads/` 文案目录作为历史保留。

### 自动化内容生成（每周热点分析）

利用抓取的活动数据生成每周社交媒体内容：每篇帖子的选题会对时间窗内的活动排序，挖出热门分类、热门场馆和亮点事件。

**流程：** 见 `docs/deployment-and-ops.md` §3（skill、选题、direct-design 渲染、闸门、审计、输出）。

**热点输出示例：**

| 本周模式 | Instagram 帖子 | 小红书帖子 |
|---------|----------------|-----------|
| 本周末8个免费活动 | "🆓 8 Free Things To Do This Weekend in SG" | "新加坡这周末8个免费活动！省钱又好玩 🎉" |
| BTS 演唱会周 | "BTS Singapore Dec 17-22: Everything You Need to Know" | "BTS新加坡演唱会全攻略🎤 时间票价交通一篇搞定" |
| 3个新艺术展 | "3 New Art Exhibitions Opening This Week" | "本周新开3个艺术展！免费入场的也有 🖼️" |
| 花园活动激增 | "Gardens by the Bay Has 5 Events This Week" | "滨海湾花园本周5个活动 有免费的！🌿" |

**排期：** 周五–周日通过 `/sg-today-weekly-batch` 生成 → 人工审核 → `/sg-today-social-publish`（小红书定时发布）和 `/sg-today-ig-schedule`（Instagram Graph API worker）；FB 手动发布

---

## 三、合作伙伴策略

### 新加坡旅游局（STB）

- STB 设有联合推广计划（https://www.stb.gov.sg/partnerships/joint-promotion）
- SECB 提供活动日历上架和 CBD/乌节路街道横幅广告服务
- STB 近期签署了7份旅游合作备忘录
- **合作切入点：** SG Today 帮助 STB 实现"一站式活动发现"的目标，双方互利
- **具体诉求：**
  - 在 VisitSingapore.com "规划行程" 板块推荐 SG Today
  - 交叉推广：STB 在邮件 Newsletter（10万+ 订阅者）中分享 SG Today 链接
  - 数据合作：提前获取 STB 策划的重大活动日历
- **我们提供给 STB 的价值：**
  - 覆盖14个数据源的实时活动数据 API（比人工策划更全面）
  - 双语覆盖（英文 + 中文/小红书）触达两大游客群体
  - 可嵌入 VisitSingapore.com 活动页面的组件

### 酒店与青旅

- **第一阶段（低成本）：** 前台二维码展示架
  - 目标：牛车水、小印度、Bugis、克拉码头、圣淘沙区域的30家酒店/青旅
  - 成本：约 $60（30个 A5 亚克力展架）
  - 价值主张：减少住客 "今天做什么" 的重复咨询
  - 二维码链接：`sgtoday.sg/?utm_source=hotel&utm_medium=qr&utm_campaign={hotel_name}`
- **第二阶段（合作）：** 客房平板/电视集成
  - 提供轻量 Web 视图（`sgtoday.sg/embed?filter=today`）用于酒店客房平板
  - 收入分成：通过酒店二维码产生的票务购买，酒店获得联盟佣金
- **第三阶段（高级）：** 礼宾 API
  - 酒店将 SG Today API 集成到礼宾应用/聊天机器人
  - 定价：免费层（100次/天）、付费（$50/月，无限制 + 优先支持）

### 社区中心（OnePA）

- 我们已在抓取他们的46个活动 — 以此证明合作价值
- **推介材料内容：**
  - 截图展示 OnePA 活动在 sgtoday.sg 上的精美展示效果
  - 我们平台上 OnePA 活动的月度浏览量
  - 提议：为全部108个社区中心公告栏提供二维码海报，换取推荐位
- **深度合作：** 询问是否有未公开的活动/课程（非公开工作坊、老年活动）可独家收录
- **联系方式：** OnePA 数字服务团队 https://www.onepa.gov.sg/contact-us

### 场馆合作（新增）

- **目标场馆：** 滨海艺术中心、艺术科学博物馆、国家美术馆、滨海湾花园、新加坡动物园/万态
- **我们提供：** 免费"Powered by SG Today"活动组件，在其官网展示即将到来的活动
- **诉求：** 在"合作伙伴"页面展示 Logo，在活动邮件中交叉推广
- **收入角度：** 其售票活动的联盟链接（SISTIC/Klook 集成）

### 大学与学生合作（新增）

- **NUS、NTU、SMU、SUTD** — 学生会和社团有活动日历，但没有聚合平台
- **我们提供：** 学生组织免费活动上架；专属 `/events/student` 着陆页
- **推广渠道：** 学生休息室海报，分享到大学 Telegram 群组
- **价值：** 学生是高互动群体（免费活动、工作坊、社交活动）

---

## 四、内容营销

### 周刊邮件 — "SG This Week"

- **平台：** Buttondown（免费层起步，超过1K订阅者迁移到 Resend）
- **排期：** 每周一早上8点（SGT）
- **格式：**
  - 主题行："🇸🇬 SG This Week: {亮点活动} + {N} 个免费活动"
  - 第一部分：编辑精选（1个亮点活动，配图 + 个人推荐）
  - 第二部分：本周免费活动（前5个，含日期/场馆/链接）
  - 第三部分：按分类（音乐、艺术、美食、亲子 — 各2-3个）
  - 第四部分：本周新增（最近7天新增的活动）
  - 页脚："发现错误信息？在 sgtoday.sg 一键举报" + 社交链接
- **个性化（第二阶段）：** 按兴趣分组（注册时选择）。分类：免费活动、亲子、音乐、艺术、美食
- **收集点：**
  - 网站：移动端底部粘性横幅（30秒后出现）、活动网格后内联 CTA
  - 社交：Instagram 和小红书简介链接；Telegram 置顶消息
  - 邮件签名："发现新加坡活动 → sgtoday.sg/newsletter"
- **自动化：** 使用 Supabase Edge Function 每周一 6AM 从活动数据生成 Newsletter 内容，通过 Resend API 发送
- **增长目标：** 3个月内200订阅者，6个月内1K

### 内容系列

| 系列名 | 目标受众 | 频率 | 分发渠道 | 格式 |
|--------|---------|------|---------|------|
| "Free This Weekend" 免费周末 | 学生、预算敏感群体 | 每周五 | Newsletter、Instagram、小红书、Reddit | 5-8个活动配图 + 地图 |
| "Family Fun Guide" 亲子指南 | 家长 | 每周三 | Newsletter、小红书、Instagram | 按年龄分组（幼儿/儿童/青少年） |
| "Tourist Quick Guide" 游客指南 | 游客 | 每天 | Instagram 动态、酒店二维码 | 今日 Top 5 + 天气适配建议 |
| "Date Night Picks" 约会精选 | 情侣 | 每周四 | Instagram、Newsletter | 按价位分组（经济/中档/奢华） |
| "Hidden Gems" 隐藏宝藏 | 本地人、外籍人士 | 双周 | Reddit、小红书、Newsletter | 小众活动 + 内行贴士 |
| "Week in Review" 一周回顾 | 所有用户 | 每周日 | Newsletter、社交 | 最热活动、热门分类、新增内容 |

### 博客/SEO 内容（新增）

面向自然搜索流量的长篇常青内容：

| 文章 | 目标关键词 | 预估字数 | 更新频率 |
|------|-----------|---------|---------|
| "Complete Guide to Free Events in Singapore" | free events singapore | 2,500 | 每月 |
| "Singapore Weekend Activities: 50+ Ideas" | weekend activities singapore | 3,000 | 每月 |
| "Best Family Activities in Singapore 2026" | family activities singapore | 2,000 | 每季 |
| "Singapore Night Markets & Food Events Guide" | singapore food events | 1,500 | 每月 |
| "Art Exhibitions in Singapore: What's On Now" | art exhibitions singapore | 1,500 | 每周（从活动数据自动更新）— 落地页指向专属的 `/exhibitions`（按类型分组、Last chance rail、visit-date 选择器），而非分类筛选页 |

- **实现：** `/blog/[slug]` 下的静态 MDX 页面，使用 `generateStaticParams()`
- **自动更新：** 引用当前活动的文章每周使用活动数据 + Claude API 重新生成

---

## 五、增长黑客

### 日历导出（病毒传播环）

- 每个活动支持 Google Calendar / ICS 导出
- 用户添加到共享日历后，朋友/家人自动看到 → 免费传播
- **实现：** 在活动卡片上添加"添加到日历"按钮（紧邻分享 + 举报按钮）
- **格式：** `.ics` 文件下载，包含活动标题、开始/结束时间、场馆、描述和 `sgtoday.sg` 链接
- **Google Calendar 深链：** `https://calendar.google.com/calendar/render?action=TEMPLATE&text={title}&dates={start}/{end}&location={venue}&details={url}`
- **病毒机制：** 共享 Google 日历向所有成员展示活动；活动描述包含"发现自 sgtoday.sg"作为归因

### "分享计划" 功能（未来）

- 用户选择多个活动 → 生成可分享的 "周末计划" 链接
- 朋友打开链接 → 看到策划好的计划 → 转化为新用户
- 类似 Pinterest 的增长飞轮
- **实现：** `/plan/[id]` 页面，SSR + OG 图片展示活动缩略图
- **分享：** WhatsApp 预览显示"周末计划：新加坡4个活动"配合组合图片

### 可嵌入组件（未来）

- 为场馆/博客提供嵌入代码：`<sg-today venue="esplanade" />`
- 每次嵌入展示 = 免费回流到 SG Today
- **技术：** Iframe 或 Web Component，加载按场馆/分类筛选的迷你活动列表
- **定制：** 品牌颜色匹配、最大活动数、日期范围、分类筛选
- **追踪：** 每次嵌入包含 `utm_source=embed&utm_medium={domain}` 用于归因

### WhatsApp 分享优化

- 确保 Open Graph 标签完善（预览显示活动图片 + 标题 + 时间）
- 每个活动卡片添加分享按钮（Web Share API）
- 在新加坡至关重要 — WhatsApp 是主流通讯工具
- **WhatsApp 频道（新增）：** 创建官方 WhatsApp 频道进行广播式更新
  - 每日 8AM："今日新加坡：{N} 个活动，{M} 个免费" + 链接
  - 每周五 6PM："周末预览：Top 10 活动" + 轮播式消息

### 推荐计划（未来）

- 用户分享唯一推荐链接 → 被推荐用户订阅 Newsletter → 推荐人提前1天获取每周精选
- **实现：** URL 查询参数中的推荐码，在 Supabase `user_referrals` 表中追踪
- **游戏化：** 月度推荐排行榜；冠军获得"本月策展人"徽章

### SEO 外链策略（新增）

- **客座文章：** 为外籍人士博客（ExpatLiving、TheHoneyCombers、SmartLocal）撰写"新加坡活动"专栏
- **资源页面：** 加入"新加坡旅游资源"汇总页面
- **数据引用：** 向报道新加坡旅游的记者提供活动统计（"据 sgtoday.sg，新加坡每周有 X 个免费活动"）

---

## 六、变现路径

| 模式 | 说明 | 时机 | 预估月收入 |
|------|------|------|----------|
| 联盟链接 | 景点类活动（Mandai、滨海湾花园、圣淘沙）加 Klook 链接；SISTIC 走直接合作 | 现在可做 —— 但需先拿到真实的 Klook affiliate ID | 当前流量下很低（见 6.1） |
| Google Ads | 活动页面展示广告（AdSense 或直投） | 月访问量 > 10K 后 | SGD 200-1,000 |
| 付费置顶 | 活动主办方付费购买首页推荐位 | 月活 > 10K | SGD 500-2,000 |
| Newsletter 赞助 | 周报中的赞助板块 | 订阅者 > 1K 后 | SGD 200-500 |
| B2B API | 酒店/旅行社调用 SG Today 活动数据接口 | Phase 3 | SGD 500-2,000 |

### 6.1 流量基线（2026-10-05）

上表的门槛按**真人**访客衡量，而现有三个工具的数字相差约 20 倍：

| 来源 | 数字 | 统计的是什么 |
|------|------|-------------|
| GA4 | 28 天 1.1K 活跃用户（每天约 30-80） | 执行了 gtag JS 的浏览器。最接近真人；广告拦截和未同意的欧盟用户会漏算，估计偏低 20-40% |
| Cloudflare Zone Analytics | 30 天 2.25 万"独立访客" | 边缘节点上的不同 IP —— 含 Googlebot、AI 爬虫（站点提供 `llms.txt` 和 markdown 副本，被抓得很勤）、监控和扫描器。其 Visitors 标签同样是边缘统计（不是 beacon 数据）：2.25 万 pageviews / 2.11 万 visits，每次访问 1.07 页，是典型的单次命中爬虫特征；美国（1.15 万）排在新加坡（5.5K）前面 |
| Cloudflare Web Analytics（RUM beacon，排除爬虫、排除欧盟） | 30 天 2.98K visits / 5.91K pageviews（每天约 100 次访问，每次约 2 页） | 执行了 beacon 的浏览器。印证了真人规模：边缘统计的 2.1 万 visits 里约 86% 是爬虫。不写 cookie，因此没有独立用户数。热门页面：`/`、`/events/today`、`/events/weekend`、`/concerts`、`/events/today/family` |
| AITDK（浏览器插件样本） | 3.54K 访问（2026 年 8 月） | 由极小样本推算，这个流量级别下不可用 |

当前估计：**每月约 1.1-1.5K 真人访客**，约为 AdSense 门槛的 1/8。两个基于 JS 的工具结论一致（GA4 约 1.1K 用户，RUM 约 3K 次访问）；边缘统计的数字衡量的不是人。RUM 入口在 Analytics & Logs → Web Analytics，不是 zone 的 Visitors 标签。RUM 同时显示 LCP P75 为 2,380 ms —— 刚好低于 2.5 秒的"良好"线，`/` 最差 —— 所以任何广告脚本都不能进入关键渲染路径。GA4 目前 **Key events 为 0** —— `event_card_click` 已在发送（`apps/web/components/event-card.tsx`），但没有标为 Key event，所以外链点击量（任何联盟收入的上限）没有被记为转化。

### 6.2 联盟链接现状 —— 2026-10-05 核查

`tagAffiliateUrl()`（`apps/scraper/src/lib/store/affiliate.ts`，自 `f4cc008f` 起）在 upsert 时执行，但**目前拿不到任何佣金**。全部 16,200 条 active 记录的核查结果：

| 外链域名 | 条数 | 写入的参数 | 有佣金吗 |
|----------|------|-----------|---------|
| onepa.gov.sg | 8,762 | 仅 UTM | 否（政府站点） |
| nlb.libcal.com | 2,426 | 仅 UTM | 否 |
| meetup.com | 2,409 | 仅 UTM | 否 |
| sistic.com.sg | 883 | 仅 UTM | 否 —— 无公开联盟计划 |
| eventbrite.sg | 182 | 180 条带 `aff=sgtoday` + UTM | 否 —— 见下 |
| klook.com | 0 | —— | `klook` 分支从未执行 |
| 其他（nparks、esplanade、gbtb、sentosa、mandai 等） | 约 1,500 | 仅 UTM | 否（官方售票） |

逐项原因：

- **Eventbrite。** `aff=` 是**主办方**的销售来源追踪码，不是发布者佣金 ID。Eventbrite 没有面向全站门票的联盟计划：只有主办方在某个活动上开启 "Affiliate Programs" 并邀请你，才有佣金。本节原先的方案（Impact Radius publisher ID、`eventbrite.pxf.io` 链接）对门票销售不成立。**`aff=sgtoday` 仍然保留** —— 它会让 "sgtoday" 出现在主办方自己的 Eventbrite 销售报表里，可作为对主办方和 B2B 洽谈的证据。另外 Eventbrite 只占 active 活动约 1%。
- **Klook。** 没有任何数据源产出 klook.com 链接，`if (source === "klook")` 是死代码；`sgtoday` 也不是 Klook 分配的 ID。
- **SISTIC。** 未找到公开联盟计划，`partner@sistic.com.sg` 未经核实。仍是价值最高的目标（883 条，票价 SGD 30-150）—— 按直接合作去谈。
- **UTM** 已写入全部 16,200 条，工作正常。

### 6.3 真正能产生收入的做法

| 平台 | 计划 | 佣金 | Cookie | 适用活动 |
|------|------|------|--------|---------|
| Klook | Klook Affiliate（直接申请，或经 Involve Asia / Travelpayouts） | 新加坡景点约 5.5% | 30 天 | Mandai（32 条）、滨海湾花园（90 条）、圣淘沙（64 条）—— 这些门票 Klook 上有售 |
| SISTIC | 直接合作，条款待定 | 待定 | 待定 | 883 条 |
| Trip.com | Trip.com Affiliate | 3-5% | 14 天 | 尚未对应到具体活动 |

Klook 实施方案（ADD，不改现有逻辑）：拿到真实 affiliate ID 后，在匹配的景点卡片上**新增**一个"在 Klook 购票"链接，官方 `source_url` 仍是主链接；同一次改动里删掉死掉的 `klook` 分支。这不涉及 Eventbrite ToS §3.2 的直链要求，那条只约束 Eventbrite 活动。

**收入追踪：** 先在 GA4 把 `event_card_click` 标为 Key event；上线后每月与 Klook 后台对账。以每月约 1.2K 访客计，预期每月个位数到十几新币 —— 现在做的意义是跑通转化路径，而不是收入本身。

---

## 七、优先级路线图

| 优先级 | 行动 | 类型 | 状态 | 预期效果 |
|--------|------|------|------|---------|
| **P0** | 首页 SSR + SEO 基础设施 | 技术 | ✅ 已完成 | 打通全部自然搜索流量 |
| **P0** | 35 个 SSG 着陆页（日期 × 分类） | 技术 | ✅ 已完成 | 低竞争搜索词流量入口 |
| **P0** | Event Schema JSON-LD + sitemap | 技术 | ✅ 已完成 | Google 富文本结果 |
| **P0** | 周期性活动 + 日期准确率 | 技术 | ✅ 已完成 (99.3%) | 信任信号，正确展示 |
| **P1** | Open Graph + WhatsApp 分享 | 技术 | ✅ 已完成 | 分享转化率提升 3-5 倍 |
| **P1** | 小红书账号上线 | 营销 | 🔲 下一步 | 中国游客/本地华人群体，高互动 |
| **P1** | Reddit "Show r/singapore" 首发帖 | 营销 | 🔲 下一步 | 一次性爆发 + 长期社区互动 |
| **P1** | Google Search Console 配置 + 监控 | 技术 | 🔲 下一步 | 追踪索引 + 排名 |
| **P2** | Instagram 账号 + 内容节奏 | 营销 | 🔲 计划中 | 品牌建设 |
| **P2** | Facebook 小组帖（5 个群，每周一次） | 营销 | 🟡 2026-10-19 起试运行 | 触达家庭画像；`/sg-today-fb-groups` 按群单独出帖 |
| **P2** | 邮件 Newsletter 搭建 | 营销 | 🔲 计划中 | 用户留存渠道 |
| ~~**P3**~~ | ~~Threads 陪伴账号~~ | 营销 | ❌ 2026-10-01 停用 | — |
| **P2** | 联盟链接 —— 景点活动加 Klook；SISTIC 直接合作（Eventbrite `aff=` 无佣金，见 6.2） | 技术 | 🔲 计划中 | 早期收入 |
| **P2** | Cloudflare Web Analytics beacon + GA4 Key events | 技术 | 🟡 GA4 已上线、0 个 Key event；CF RUM beacon 已上线（排除欧盟），与 GA4 一致 | 统计真实访客 + 转化 |
| **P3** | 小红书内容运营 | 营销 | 🔲 未来 | 覆盖华人游客/本地华人 |
| **P3** | 酒店二维码合作 | 营销 | 🔲 未来 | 旅游场景获客 |
| **P4** | STB 合作申请 | 营销 | 🔲 未来 | 不确定性高，但回报大 |
| **P4** | 日历导出（Google/ICS） | 技术 | 🔲 未来 | 共享日历病毒传播 |

---

## 八、数据分析与 KPI

### 核心追踪指标

| 指标 | 3个月目标 | 6个月目标 | 工具 |
|------|----------|----------|------|
| 月活跃用户 | 5K | 20K | GA4 |
| 自然搜索流量 | 2K/月 | 10K/月 | Google Search Console |
| 活动页面浏览量 | 50K/月 | 200K/月 | GA4 |
| 平均会话时长 | > 2 分钟 | > 3 分钟 | GA4 |
| 跳出率 | < 50% | < 40% | GA4 |
| 小红书粉丝 | 500 | 2K | 小红书创作者后台 |
| Facebook 引流会话 | 100/月 | 500/月 | GA4（`source=facebook`） |
| Newsletter 订阅 | 200 | 1K | Buttondown |
| Core Web Vitals | 全绿 | 全绿 | PageSpeed Insights |

### Search Console KPI

| 指标 | 当前 | 目标 |
|------|------|------|
| 已索引页面 | ~41（SSG） | 41+（全部索引） |
| "events singapore" 平均排名 | 未上榜 | 前 20 |
| "free events singapore" 平均排名 | 未上榜 | 前 10 |
| 点击率 | — | > 3% |
| 每周曝光量 | — | > 5K |

### 数据质量 KPI（自动化审计）

| 指标 | 当前 | 目标 |
|------|------|------|
| 日期/时间准确率 | 99.3% | > 99.5% |
| 100% 准确率的数据源 | 6/10 | 8/10 |
| 不可验证活动 | 3 | < 5 |
| 抓取器可用率 | — | > 99% |

### 报告节奏

- **每周：** GA4 流量仪表板、Search Console 表现
- **每月：** 完整审计报告、内容表现回顾、社交媒体指标
- **每季度：** 策略复盘、关键词排名变化、竞品分析

---

## 参考来源

- STB 联合推广计划：https://www.stb.gov.sg/partnerships/joint-promotion
- SECB 活动推广服务：https://www.visitsingapore.com/mice/en/why-singapore/about-secb/
- Fever 商业模式分析：https://canvasbusinessmodel.com/blogs/how-it-works/fever-how-it-works
- 小红书创作者中心：https://creator.xiaohongshu.com/
- 小红书 KOL 营销：https://hashmeta.com/xiaohongshu-marketing/
- 新加坡网红营销数据：https://www.goviralglobal.com/post/singapore-influencer-marketing-kol-statistics-2025
- 活动 SEO 指南：https://www.eventcube.io/blog/simple-seo-guide-for-effective-event-marketing
