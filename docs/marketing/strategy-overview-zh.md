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
| free events singapore | 8K | 中等 | 专属着陆页 |
| singapore events this weekend | 12K | 高 | /events/weekend SSR 页面 |
| family events singapore | 3K | 低 | /events/today/family |
| free things to do in singapore this weekend | 6K | 中等 | /events/weekend/free |
| workshops singapore | 2K | 低 | /events/week/workshops |
| concerts singapore today | 1.5K | 中等 | /events/today/music |

### 长尾关键词机会（低竞争度）

- "what to do in singapore when it rains"（下雨天去哪）
- "cheap date ideas singapore"（便宜约会点子）
- "things to do in singapore at night"（晚上去哪）
- "free things to do in singapore with kids"（带娃免费活动）
- 地区词："events near clementi"、"jurong east things to do"

### 技术 SEO 行动项

- ✅ **SSR 迁移** — 首页已改为 Server Component，服务端预取活动数据后客户端 hydrate，彻底消除 CSR 不可爬取问题
- ✅ **Event Schema（JSON-LD）** — `WebsiteJsonLd` 和 `EventListJsonLd` 组件已部署到所有 SSR 页面，符合 Google Rich Results 要求
- ✅ **动态 sitemap** — `app/sitemap.ts` 自动生成 7 条 URL（首页 + 6 个着陆页），含 `changeFrequency` 和 `priority`
- ✅ **robots.ts** — `app/robots.ts` 允许全部爬虫并指向 sitemap
- ✅ **OG / Twitter 元数据** — `layout.tsx` 已添加完整 `openGraph` + `twitter` 元数据，`metadataBase` 指向 `https://sgtoday.sg`
- ✅ **next/font 迁移** — 字体改用 `next/font/google` 加载（零 CLS），移除外部 `<link>` 标签
- ✅ **Meta 标题模板** — 每页独立 `title` 和 `description`，含月份时效信号
- ✅ **着陆页（6 个已上线）** — 针对优先关键词的 SSR 页面：
  - `/events/weekend` — "singapore events this weekend"
  - `/events/weekend/free` — "free things to do in singapore this weekend"
  - `/events/free` — "free events singapore"
  - `/events/today/family` — "family events singapore"
  - `/events/today/music` — "concerts singapore today"
  - `/events/week/workshops` — "workshops singapore"
- ✅ **WhatsApp 分享按钮** — 活动卡片上的分享图标，优先使用 Web Share API，降级为 WhatsApp 链接

---

## 二、社交媒体策略

### 平台优先级

| 平台 | 目标受众 | 选择理由 | 优先级 |
|------|---------|---------|--------|
| Telegram | 本地居民、外籍人士 | 新加坡最活跃的频道生态，deals/events 频道拥有1万-10万订阅者 | P1 |
| Reddit | 技术群体、外籍人士 | r/singapore 非常活跃；"边做边分享"的风格很受欢迎 | P1 |
| Instagram | 年轻本地人、游客 | 视觉优先；活动发现天然适合图片展示 | P2 |
| 小红书 | 中国游客、本地华人 | 新加坡增长最快的旅游内容平台 | P3 |

### Telegram 计划

- 频道：@SGTodayEvents
- 每天早上8点推送 "今日精选5个活动"
- 周五推送 "周末预览"（10个活动）
- 周六推送 "本周末免费活动"
- 第二阶段：开发 Bot，支持 `/today` 和 `/free` 命令查询
- 增长方式：向 @sgWhereTo、SG Weekend Plans 等现有群组交叉推广

### Reddit 计划

- 发布 "Show r/singapore" 帖子 — "我做了一个聚合新加坡20+数据源活动的网站"
- 持续参与：在 "this weekend things to do" 类帖子中给出真诚、具体的活动建议
- 绝不硬广；先提供价值，自然附带链接

### Instagram 计划

- 账号：@sgtoday.sg
- 内容支柱："Today's Pick" 限时动态、"Free This Weekend" Reels、"This Week in SG" 轮播图、"Hidden Gem" 帖子
- 标签策略：#SGToday #SingaporeEvents #ThingsToDoSG #SGWeekend #SGFree
- UGC：鼓励用户使用 #SGToday 标签，转发用户内容

### 小红书计划

- 中文内容，面向游客 + 本地华人群体
- 高互动内容类型：免费活动、亲子活动、周末攻略
- KOC 合作（粉丝1K-10K，每篇 SGD 50-300），主打真实种草风格
- 目标关键词：新加坡周末、新加坡亲子活动、新加坡免费景点、新加坡旅游攻略2026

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
- 邮箱收集点：网站顶部横幅、手机端滚动触发弹窗、页脚表单、Telegram 置顶消息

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

- **Eventbrite：** https://www.eventbrite.com/platform/affiliate — 佣金 5-10%
- **Klook：** https://affiliate.klook.com — 佣金最高 5%
- 实现方式：在抓取器写入数据库前，给 URL 添加联盟追踪参数

---

## 七、优先级路线图

| 优先级 | 行动 | 类型 | 预期效果 |
|--------|------|------|---------|
| **P0** | 首页 SSR 改造 + SEO 基础设施（Schema、sitemap、robots.txt） | 技术 | 打通全部自然搜索流量 |
| **P0** | 长尾关键词着陆页（/events/weekend/free 等） | 技术 | 低竞争搜索词流量入口 |
| **P1** | Open Graph 标签 + WhatsApp 分享优化 | 技术 | 分享转化率提升 3-5 倍 |
| **P1** | Telegram 频道上线 | 营销 | 最快获取首批用户 |
| **P1** | Reddit "Show r/singapore" 首发帖 | 营销 | 一次性爆发 + 长期社区互动 |
| **P2** | Instagram 账号 + 内容节奏 | 营销 | 品牌建设 |
| **P2** | 邮件 Newsletter 搭建 | 营销 | 用户留存渠道 |
| **P2** | 联盟链接集成 | 技术 | 早期收入 |
| **P3** | 小红书内容运营 | 营销 | 覆盖华人游客/本地华人 |
| **P3** | 酒店二维码合作 | 营销 | 旅游场景获客 |
| **P4** | STB 合作申请 | 营销 | 不确定性高，但回报大 |

---

## 参考来源

- STB 联合推广计划：https://www.stb.gov.sg/partnerships/joint-promotion
- SECB 活动推广服务：https://www.visitsingapore.com/mice/en/why-singapore/about-secb/
- Fever 商业模式分析：https://canvasbusinessmodel.com/blogs/how-it-works/fever-how-it-works
- 新加坡 Telegram 频道：https://thesmartlocal.com/read/telegram-channels-bots/
- 小红书 KOL 营销：https://hashmeta.com/xiaohongshu-marketing/
- 新加坡网红营销数据：https://www.goviralglobal.com/post/singapore-influencer-marketing-kol-statistics-2025
- 活动 SEO 指南：https://www.eventcube.io/blog/simple-seo-guide-for-effective-event-marketing
