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

**SG Today 的护城河：** 唯一同时聚合 Eventbrite + OnePA 社区中心 + NParks + 大学活动 + Reddit + Meetup + 滨海湾花园 + 国家美术馆的平台。

---

## 一、SEO 搜索引擎优化策略

### 目标关键词

| 关键词 | 预估月搜索量 | 竞争度 | 策略 |
|--------|------------|--------|------|
| things to do in singapore today | 40K+ | 极高 | 首页 SSR + Schema 结构化数据 |
| free events singapore | 8K | 中等 | `/events/today/free` |
| singapore events this weekend | 12K | 高 | `/events/weekend` |
| family events singapore | 3K | 低 | `/events/today/family` |
| free things to do in singapore this weekend | 6K | 中等 | `/events/weekend/free` |
| workshops singapore | 2K | 低 | `/events/week/workshops` |
| concerts singapore today | 1.5K | 中等 | `/events/today/music` |
| singapore events tomorrow | 5K | 中等 | `/events/tomorrow` |
| art exhibitions singapore | 2K | 低 | `/events/today/arts` |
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
- ✅ **动态 sitemap** — `app/sitemap.ts` 自动生成 46 条 URL（首页 + 5 个日期页 + 40 个日期×分类页），含 `changeFrequency` 和 `priority`
- ✅ **robots.ts** — `app/robots.ts` 允许全部爬虫并指向 sitemap
- ✅ **OG / Twitter 元数据** — `layout.tsx` 已添加完整 `openGraph` + `twitter` 元数据，`metadataBase` 指向 `https://sgtoday.sg`
- ✅ **next/font 迁移** — 字体改用 `next/font/google` 加载（零 CLS），移除外部 `<link>` 标签
- ✅ **Meta 标题模板** — 每页独立 `title` 和 `description`，含月份时效信号
- ✅ **着陆页（45 个 SSG 页面）** — 通过 `generateStaticParams()` 动态生成：
  - `/events/[date]` — 5 个纯日期页（today、tomorrow、weekend、week、next-week）
  - `/events/[date]/[category]` — 40 个日期×分类组合（5 个日期 × 8 个分类）
  - 全部构建时预渲染，含 SEO 元数据、JSON-LD 和 sitemap 条目
  - 每页独立 `<title>`、`<meta description>` 和 Open Graph 标签
  - 示例：`/events/weekend/free`、`/events/tomorrow/music`、`/events/next-week/workshops`
- ✅ **WhatsApp 分享按钮** — 活动卡片上的分享图标，优先使用 Web Share API，降级为 WhatsApp 链接
- ✅ **日期准确率：99.3%** — 自动化审计系统验证全部 1,033 个活动与源网站数据一致。详见 `docs/audit/date-accuracy-report-2026-04-19.md`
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

45 个 SSG 页面构成自动扩展的内容矩阵：

| 日期 | 音乐 | 艺术 | 美食 | 体育 | 亲子 | 免费 | 工作坊 | 其他 |
|------|------|------|------|------|------|------|--------|------|
| **今天** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **明天** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **周末** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **本周** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **下周** | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

每页独立元数据，例如：
- 标题："Free Events in Singapore This Weekend"
- 描述："Discover free events happening in Singapore this weekend — outdoor festivals, museum open days, community events..."
- URL：`sgtoday.sg/events/weekend/free`

活动每天更新，页面保持新鲜 — 对 Google 是强排名信号。

---

## 二、社交媒体策略

### 平台优先级

| 平台 | 目标受众 | 选择理由 | 优先级 |
|------|---------|---------|--------|
| 小红书 | 中国游客、本地华人、年轻白领 | 新加坡增长最快的生活内容平台；活动发现天然适合图文种草；互动率高 | **P1** |
| Reddit | 技术群体、外籍人士 | r/singapore 非常活跃；"边做边分享" 的风格很受欢迎 | **P1** |
| Instagram | 年轻本地人、游客 | 视觉优先；活动发现天然适合图片展示 | P2 |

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
| 周三 | 12:00 PM | 亲子/家庭活动 |
| 周五 | 11:00 AM | 周末活动攻略 — **最佳发布时段** |
| 周六 | 10:00 AM | 免费活动合集 |
| 周日 | 6:00 PM | 下周值得期待 |

**发布格式最佳实践：**
- **封面图：** 明亮、简洁，叠加中文标题。使用 Canva 模板。
  - 尺寸：1080×1440px（3:4 比例，小红书信息流最佳）
  - 包含活动照片 + 标题文字 + 表情符号
  - 避免纯文字封面 — 点击率低
- **正文：** 300-800 中文字。结构：
  - 开头吸引（表情 + 问句或感叹句）
  - 活动详情：📍地点 | 🕐时间 | 💰费用 | 🔗链接
  - 个人点评或推荐
  - CTA："收藏这篇笔记，周末就靠它了！"
- **图片：** 每篇6-9张。混合活动照片 + 信息图 + sgtoday.sg 截图
- **标签：** 每篇15-20个（小红书允许最多20个）

**标签策略：**

| 类别 | 标签 |
|------|------|
| 核心 | #新加坡 #新加坡生活 #新加坡旅游 #新加坡攻略 #SGToday |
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
1. 每周一上午：使用 sgtoday.sg 活动数据批量制作本周5篇帖子
2. 用 Canva 设计封面图（保持模板一致）
3. 通过小红书创作者中心网页版发布（草稿 → 审核 → 发布）
4. URL：https://creator.xiaohongshu.com/publish/publish
5. 发布后：分享到微信朋友圈获取初始互动

### Reddit 计划

- **首发帖：** "Show r/singapore" — "我做了一个聚合新加坡20+数据源活动的网站"
  - 附首页截图
  - 简要提及技术栈（Next.js、Supabase、TypeScript）
  - 亮点："我们验证每一条活动日期 — 99.1% 准确率"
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
- **跨平台：** 复用小红书内容（翻译为英文，调整为 1080×1080 或 9:16 Reels 格式）

---

## 三、合作伙伴策略

### 新加坡旅游局（STB）

- STB 设有联合推广计划（https://www.stb.gov.sg/partnerships/joint-promotion）
- SECB 提供活动日历上架和 CBD/乌节路街道横幅广告服务
- STB 近期签署了7份旅游合作备忘录
- **合作切入点：** SG Today 帮助 STB 实现"一站式活动发现"的目标，双方互利

### 酒店与青旅

- 在前台放置二维码展示架（牛车水、小印度、Bugis 区域的青旅）
- 成本：约 $40（20个 A5 展架打印费）
- 价值主张：减少住客 "今天做什么" 的重复咨询

### 社区中心（OnePA）

- 我们已在抓取他们的活动数据 — 以此证明合作价值
- 提供二维码海报换取在社区中心公告栏的展示位
- 询问是否有未在 OnePA 上线的活动/课程

---

## 四、内容营销

### 周刊邮件 — "SG This Week"

- 平台：Buttondown（免费层起步）
- 每周一早上8点（SGT）发送
- 格式：1个精选推荐 + 免费活动 + 分类推荐 + 网站引导
- 邮箱收集点：网站顶部横幅、手机端滚动触发弹窗、页脚表单、社交媒体简介链接

### 内容系列

| 系列名 | 目标受众 | 频率 |
|--------|---------|------|
| "Free This Weekend" 本周末免费活动 | 学生、预算敏感群体 | 每周五 |
| "Family Fun Guide" 亲子活动指南 | 家长 | 每周三 |
| "Tourist Quick Guide" 游客快速指南 | 游客 | 每天 |
| "Date Night Picks" 约会精选 | 情侣 | 每周四 |

---

## 五、增长黑客

### 日历导出（病毒传播环）

- 每个活动支持 Google Calendar / ICS 导出
- 用户添加到共享日历后，朋友/家人自动看到 → 免费传播

### "分享计划" 功能（未来）

- 用户选择多个活动 → 生成可分享的 "周末计划" 链接
- 朋友打开链接 → 看到策划好的计划 → 转化为新用户
- 类似 Pinterest 的增长飞轮

### 可嵌入组件（未来）

- 为场馆/博客提供嵌入代码：`<sg-today venue="esplanade" />`
- 每次嵌入展示 = 免费回流到 SG Today

### WhatsApp 分享优化

- 确保 Open Graph 标签完善（预览显示活动图片 + 标题 + 时间）
- 每个活动卡片添加分享按钮（Web Share API）
- 在新加坡至关重要 — WhatsApp 是主流通讯工具

---

## 六、变现路径

| 模式 | 说明 | 时机 |
|------|------|------|
| 联盟链接 | 在 Eventbrite/Klook 票务链接中附加追踪参数 | 现在就申请 |
| Google Ads | 活动页面展示广告 | 有稳定流量后 |
| 付费置顶 | 活动主办方付费购买首页推荐位 | 月活 > 10K |
| B2B API | 酒店/旅行社调用 SG Today 的活动数据接口 | Phase 3 |

### 联盟计划详情

| 平台 | 佣金比例 | 平均客单价 | 每100次点击预估收入 |
|------|---------|-----------|-------------------|
| Eventbrite | 5-10% | SGD 30-80 | SGD 15-80 |
| Klook | 最高 5% | SGD 20-60 | SGD 10-30 |
| SISTIC | 待确认（申请中） | SGD 30-150 | SGD 15-75 |
| Trip.com | 3-5% | SGD 40-100 | SGD 12-50 |

- **实现方式：** 在抓取器写入 Supabase 前，给 `ticket_url` 和 `source_url` 添加联盟追踪参数
- **追踪：** 使用 UTM 参数按数据源衡量各活动类型的转化率
- **优先级：** 先接入 Eventbrite（注册最简单），再接入 Klook（游客活动）

---

## 七、优先级路线图

| 优先级 | 行动 | 类型 | 状态 | 预期效果 |
|--------|------|------|------|---------|
| **P0** | 首页 SSR + SEO 基础设施 | 技术 | ✅ 已完成 | 打通全部自然搜索流量 |
| **P0** | 45 个 SSG 着陆页（日期 × 分类） | 技术 | ✅ 已完成 | 低竞争搜索词流量入口 |
| **P0** | Event Schema JSON-LD + sitemap | 技术 | ✅ 已完成 | Google 富文本结果 |
| **P0** | 周期性活动 + 日期准确率 | 技术 | ✅ 已完成 (99.3%) | 信任信号，正确展示 |
| **P1** | Open Graph + WhatsApp 分享 | 技术 | ✅ 已完成 | 分享转化率提升 3-5 倍 |
| **P1** | 小红书账号上线 | 营销 | 🔲 下一步 | 中国游客/本地华人群体，高互动 |
| **P1** | Reddit "Show r/singapore" 首发帖 | 营销 | 🔲 下一步 | 一次性爆发 + 长期社区互动 |
| **P1** | Google Search Console 配置 + 监控 | 技术 | 🔲 下一步 | 追踪索引 + 排名 |
| **P2** | Instagram 账号 + 内容节奏 | 营销 | 🔲 计划中 | 品牌建设 |
| **P2** | 邮件 Newsletter 搭建 | 营销 | 🔲 计划中 | 用户留存渠道 |
| **P2** | 联盟链接集成（Eventbrite） | 技术 | 🔲 计划中 | 早期收入 |
| **P2** | Cloudflare analytics / GA4 配置 | 技术 | 🔲 计划中 | 流量 + 转化追踪 |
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
| Newsletter 订阅 | 200 | 1K | Buttondown |
| Core Web Vitals | 全绿 | 全绿 | PageSpeed Insights |

### Search Console KPI

| 指标 | 当前 | 目标 |
|------|------|------|
| 已索引页面 | ~46（SSG） | 46+（全部索引） |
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
