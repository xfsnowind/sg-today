# SG Today — 新加坡法律合规审查报告

**日期:** 2026-04-26
**范围:** SG Today 事件聚合平台所抓取的全部 15 个数据源
**司法管辖:** 新加坡
**性质:** 研究综述,**非正式法律意见**
**2026-12-25 更新:** Reddit 和 HeritageSG 两个来源已删除,下文关于它们的内容不用再处理。

---

## ⚠️ 免责声明

本报告由 AI 撰写,作内部风险评估之用,**不构成法律意见**。在采取任何依赖本报告的行动之前 (尤其是回复下架函、商业化上线、融资),请聘请合资格的新加坡知识产权/科技律师 (如 Drew & Napier、Allen & Gledhill、Bird & Bird Singapore) 出具正式法律意见。新加坡爬虫案例法尚不充分,本报告若干判断系基于域外判例与学术评论的推论。

---

## 一、执行摘要

### 风险等级总表

| 等级 | 数据源 | 建议行动 |
|------|---------|---------------------|
| 🔴 **高风险** | Meetup、ActiveSG、National Gallery、Mandai、NParks、SISTIC、Reddit | 暂停使用,或先取得书面许可 |
| 🟡 **中风险** | NLB、OnePA、STB/VisitSingapore、Esplanade、Sports Hub (The Kallang) | 继续使用 + 缓解措施;同步发邮件协商 |
| 🟢 **低风险** | Eventbrite (官方 API)、Gardens by the Bay、Sentosa | 继续使用;少量合规修正 |

### 五项立即行动

1. **下架或正式授权 Meetup** — 全代码库**最高法律风险**:robots.txt 明文 `Disallow: /gql*`,且 ToS §5.4 明文禁止商业用途的数据抓取。
2. **暂停 ActiveSG** — ToS Cl. 2.3(b) 明文禁止 robots/spiders;加上拼错 (typo) 的未公开 HubSpot endpoint 与反爬指纹机制,这是**唯一**真正可能触及《计算机滥用法》(CMA) 第 3 条的配置。
3. **立即停止访问 National Gallery 的 `.ngs.json` endpoint** — robots.txt 明文 `Disallow: /content/nationalgallerysg*`;改用公开许可的 `/whats-on/` HTML 页面。
4. **将 Reddit 由 `.json` 抓取改为 OAuth 免费层 Data API** — Reddit 现行 robots.txt 已对所有 bot `Disallow: /`,User Agreement 禁止未授权抓取。
5. **Eventbrite 合规修补** — 落实 §3.1 过期事件清除 (其 ToS 禁止存储已结束活动),核查外链未带 `rel="nofollow"`,加上"与 Eventbrite 无关联"声明。

---

## 二、新加坡法律框架

### 1. 个人数据保护法 2012 (PDPA)

事件记录 (标题、日期、时间、场地、价格、主办方提供的描述) 属于**事实信息**,**不构成**第 2(1) 条所定义的"个人数据"。因此 PDPA **不触发**于 SG Today 抓取的大部分内容。当抓取页面附带主办方个人联系方式、表演者传记或观众/RSVP 信息时,Second/Third/Fourth Schedules 的"公开可得数据例外"通常允许在无同意情况下收集,但第 18 条的"目的限制"仍适用。**实务规则:** 不存储个人邮箱与主办方电话,不照抄个人联系方式。

### 2. 计算机滥用法 1993 (CMA) 第 3 条

第 3(1) 条将"为了未经授权地访问任何程序或数据"使计算机执行任何功能定为犯罪 — 初次违法最高 S$5,000 罚款 / 2 年监禁。**新加坡尚无明确判决就民事爬取公开网页定性。** 已报案件 (*PP v James Raj* [2015] SGDC 36;*Lim Siong Khee v PP* [2001] SGHC 69) 均涉及绕过身份认证或攻击非公开系统。新加坡评论 (Singapore Law Review 2022;SingaporeLegalAdvice.com) 倾向认为:在不绕过技术屏障的前提下抓取公开 URL **不大可能**构成第 3 条意义上的"未经授权"访问 — 但部分评论警告:**违反 ToS 中明文禁止自动化访问的条款,可能将原本经授权的访问转化为"未经授权"** — 此点在新加坡**尚未有判决定论**。风险升高的情形包括:(a) 绕过限流、CAPTCHA 或反爬指纹;(b) 访问未公开的内部 endpoint;(c) 复用他人凭证。

### 3. 著作权法 2021 (Copyright Act)

- **事实信息** (日期、时间、场地地址、票价):**不受版权保护**。新加坡采"创意标准"而非"汗水标准";纯事实再列示是安全的。
- **活动描述/简介**:属可版权保护的文学作品。**全文逐字复制**属表面侵权;**少量摘录**可能在第 190–194 条的"合理使用" (fair use) 范围内 (考虑目的、性质、使用比例、市场影响)。
- **图片/照片**:受版权保护。**热链** (由源站 CDN 直接交付图片) 风险低于本地缓存/转载,因为聚合者本身未生成副本。
- **数据库/汇编权**:新加坡**没有**类似欧盟的 sui generis 数据库权。汇编仅在"选择或编排具备独创性"时受保护。
- **第 244 条 计算分析例外** (Computational Data Analysis):允许为了计算分析 (数据挖掘、机器学习、分析) 制作副本,前提是合法接触并不作其他用途;**不能被 browsewrap ToS 覆盖** (仅个别协商的合同可覆盖)。该例外可用于内部分类/AI 处理,**但不授权公开再展示**。

### 4. 合同法 — Browse-wrap 与 Click-wrap

- **Click-wrap** (用户点击"我同意"):依 *Chwee Kin Keong v Digilandmall.com Pte Ltd* [2005] SGCA 2 与《电子交易法 2010》,通常可执行。
- **Browse-wrap** (页脚链接,无点击确认):仅在用户具有实际或推定知晓时方可执行。本审查涉及的 15 个站点均为 browse-wrap。
- **一旦发出下架函/cease-and-desist,即建立实际知晓**,继续抓取的抗辩难度大幅提升。
- ***PropertyGuru Pte Ltd v 99 Pte Ltd* [2018] SGHC 52** — 经核实唯一一宗新加坡民事爬虫案,落点是版权与和解协议,而非 CMA 第 3 条。确认 ToS 可作为违约请求的依据。

### 5. 侵犯动产 (Trespass to Chattels)

新加坡尚无该侵权应用于网络爬取的判决。境外案例 (*eBay v Bidder's Edge*、*hiQ v LinkedIn*) 均要求**可证明的实际损害**。礼貌限速的爬虫几乎不可能达到该门槛。若爬虫负载过高造成损害,CMA 第 7 条 (未经授权阻碍) 是更可能适用的成文法对应。

### 6. robots.txt 的法律地位

robots.txt 在新加坡**不具法律约束力** — 它只是自愿协议。但**遵守 robots.txt 是善意的强力证据**,可降低 CMA "未经授权"指控的风险。反之,无视 `Disallow` 指令是构成"未经授权访问"最强的可得证据。

---

## 三、逐数据源风险细节

### 🟢 低风险

#### 1. Eventbrite (使用官方 API)
- **访问方式**:经授权的 API + key,受 [Eventbrite API Terms of Use](https://www.eventbrite.com/help/en-us/articles/833731/) 约束。
- **待修补的合规缺口**:
  - **§3.1** — 仅可存储**未来事件**;**已结束事件必须清除**。建议加 cron 任务:`DELETE WHERE end_time < now()`。
  - **§3.2** — 每个事件须有指向 Eventbrite 页面的**直接、可被搜索引擎抓取**的链接;链接**不可加 `nofollow`**。
  - **§3.3** — Application 须明示与 Eventbrite **无关联**。在页脚加上:*"Event data via Eventbrite API. SG Today is not affiliated with Eventbrite."*
  - **§3.5** — 每个 OAuth token 限速 ≤ 1,000 次/小时。
  - **§3.6** — 不可加入与 Eventbrite 竞争的售票功能。
- **风险**:完成合规修补后为低风险。

#### 2. Gardens by the Bay
- **robots.txt**:完全开放,无任何 `Disallow` 规则。
- **[ToS](https://www.gardensbythebay.com.sg/en/terms-of-use.html)**:仅有通用 IP 所有权声明,**未发现反爬虫或 robot/spider 条款**。
- **风险**:低风险。继续低速抓取;仅存事实数据;描述需改写或截取;不要转存图片 (链向 GBTB CDN 并标注来源)。

#### 3. Sentosa
- **运营方**:Sentosa Development Corporation (法定机构)。
- **[消费者站 ToS](https://www.sentosa.com.sg/en/terms-and-conditions/)**:页面是**占位文本** — 仅显示 "This section contains the description of the terms and conditions."。`sentosa.com.sg` 上**未公布**任何反爬条款。
- **robots.txt**:`/en/things-to-do/events/` **未被禁止**。
- **APIM 密钥 `26789059376f45f887c4ecea04fab146`**:这是支撑公开活动列表的 Azure APIM 网关的**公开/匿名层订阅密钥**,**有意公开** (任何浏览器 DevTools 即可见,同一 XHR 也驱动公开页面)。这是**反滥用限流 token,而非身份认证凭证**。复用同一密钥访问相同公开数据,不构成 CMA 第 3 条的"未经授权访问"。
- **风险**:低风险。建议:发送可识别的 `User-Agent`,限速 ≤ 1 次/秒;若密钥轮换则从前端重新获取;可向 `webmaster@sentosa.com.sg` 发邮件知会用法 (礼节性)。

### 🟡 中风险

#### 4. NLB (国家图书馆管理局)
- **[ToS](https://www.nlb.gov.sg/main/Terms-of-Use)** (释义版,页面客户端渲染,未能直接抓取):广义版权/禁止再用条款,包含 "hyperlinked" 与 "framed";**未确认有明文 robot/automated access 条款**。
- **公开 API**:在 data.gov.sg 上有 Library API 与 Catalogue Search API (Open Data Licence) — 但**不含活动数据**;`/main/api/Event/EventFilter` 是未公开的内部 endpoint。
- **风险**:中风险。继续审慎使用 + 限速;发邮件给 NLB Digital Library 申请按 Open Data Licence 提供活动数据集。

#### 5. OnePA (人民协会)
- **robots.txt**:`User-agent: */ Allow: /` — `/pacesapi/eventsearch/searchjson` **未被禁止**。
- **ToS**:页面客户端渲染,无法逐字核实;**很可能**含有人协 boilerplate 中标准的 "robot, spider, automatic device" 条款。
- **风险**:中–高风险。建议:浏览器中人工核实 ToS;若含上述条款,向人协企业传讯部申请书面授权;期间继续限速使用。

#### 6. STB / VisitSingapore (新加坡旅游局)
- **[ToS](https://www.visitsingapore.com/terms-of-use/)** (已逐字核实):"you will not … use any **robot, spider, other automatic device**, or manual process to monitor or copy any pages." **但同时**:"**You may cache, hyperlink to, and frame the websites or any of the Content**" — 并明确预期通过 API 进行开发者使用。
- **robots.txt**:`/whats-happening/all-happenings/` **未被禁止** (仅 admin/api/json 路径被禁)。
- **STB Tourism Information Hub (TIH)** — 曾是包含 Events 的公开 Open-Data-as-a-Service API,**预计于 2025-07-31 停用**。**请核查现状。** 若仍可用或有继任 API,立即切换。
- **风险**:HTML 抓取为高风险;若 TIH 或继任 API 可用则降为低风险。
- **行动**:发邮件 STB 确认继任 API。在确认前,HTML 抓取保持限速,仅存事实元数据 + 反向链接。

#### 7. Esplanade (滨海艺术中心)
- **未设独立的 Terms of Use 页面**。反爬条款位于 [Data Protection Policy](https://www.esplanade.com/the-esplanade-co-ltd/data-protection-policy)。
- **反爬条款 (15 个数据源中**最强**)**:
  - "shall not use any **'robot,' 'spider', 'crawler' or other automated device**"
  - "shall not transmit … any web pages, data or content … for mass distribution or for use in any commercial enterprise"
- **robots.txt**:与政策**直接矛盾** — `/whats-on` 与 `/whats-on/*` 对 `User-agent: *` **明文允许**。
- robots.txt 白名单是允许聚合器访问活动页的强证据;ToU 又是反对的强证据。两者方向相反。
- **行动**:发邮件 `corporate@esplanade.com`,引用 robots.txt 白名单 + 非商业公益使命,申请明确书面许可。在收到回复前:仅停留在 `/whats-on`,仅存事实元数据,反向链接,不转存图片。
- **风险**:ToS 视角为高风险;robots.txt 视角为低风险。综合视为中风险;**邮件协商是关键**。

#### 8. Sports Hub / The Kallang (新加坡体育城)
- **运营方**:The Kallang Group Pte. Ltd. (私营 PPP — **非**法定机构,无"公共部门数据"抗辩)。
- **[ToS](https://www.thekallang.com.sg/terms-use)**:内容 "shall not be reproduced, republished, uploaded, posted, transmitted or otherwise distributed in any way, without the prior permission of the Company";"**caching and links to, and the framing of this Website or any of the Contents are prohibited**"。**无 robots/spiders 条款** — 风险点是版权/合同,而非 CMA。
- **robots.txt**:`/events` 隐含允许。
- **行动**:邮寄 Marketing Department, The Kallang Group Pte. Ltd., 1 Stadium Drive Singapore 397629 申请许可。仅展示 标题/日期/场地/简介 + 反向链接;不要转存图片 (热链或省略)。
- **风险**:版权/合同视角为中–高风险;CMA 风险低。

### 🔴 高风险

#### 9. NParks (国家公园局)
- **robots.txt**:`Allow: /` — 完全开放。
- **[ToS](https://www.nparks.gov.sg/terms-of-use)**:"Use or attempt to use any engine, software, tool, agent or other device or mechanism (including without limitation **browsers, robots, spiders, other automatic devices**) to navigate, search, monitor or copy any pages within the Website … **without the National Parks Board's prior written consent**."
- **公开 API**:NParks 在 data.gov.sg 上发布地理数据集 (SG Open Data Licence),但**无公开活动 API**。
- **风险**:高风险。行动:向 NParks 数字/传讯部申请**书面同意**,引用非商业公益聚合定位。备选:仅展示事实 + 反向链接,不存描述/图片。

#### 10. National Gallery Singapore (新加坡国家美术馆)
- **robots.txt**:`User-agent: *` 允许 `/`,但**明文禁止** `/content/nationalgallerysg*` — 旧版 `listing.ngs.json` 抓取走的就是这条路径,**已于 commit 5ca44b6 (2026-04-27) 切到**公开允许的 sitemap + 详情页 JSON-LD 管道。同时屏蔽 LLM bot (`anthropic-ai`、`ClaudeBot`、`GPTBot`)。
- **[ToS](https://www.nationalgallery.sg/terms-of-use)**:"No part of the Content shall be reproduced, copied, published, adapted, uploaded, posted, transmitted or otherwise distributed in any way, **without the prior written permission of the Gallery**."
- **状态**:robots.txt 合规已恢复。但切换到 JSON-LD 时 commit message 误判了 schema.org 数据质量,丢失了详情页 "When:" prose 中的真实排期 (导致大量"12:00 am"/"8:00 am" 占位时间被显示为真实时间)。已通过 commits `f55b8dc` + `e2b1f42` 修复——见 `docs/audits/natgallery-2026-04-28-{before,after}.md` 与 `docs/superpowers/plans/2026-04-28-natgallery-fix.md`。
- **风险**:中风险。继续走 sitemap + JSON-LD;未拿到书面许可前发邮件 `content@nationalgallery.sg` 申请。

#### 11. Mandai (动物园集团)
- **robots.txt**:屏蔽 `*.json`、`/api/`、`/services/` 等;但 `/en/discover-mandai/events.html` **未禁止**。
- **[ToS](https://www.mandai.com/en/terms-of-use.html) §5.3**:"No part … may be reproduced, reverse engineered, decompiled, disassembled, separated, altered, distributed, republished, displayed, broadcast, **hyperlinked, mirrored, framed, transferred or transmitted**". 这是 15 个数据源中**唯一**连超链接也禁止的 ToS。
- **风险**:高风险。行动:仅抓取活动 HTML 页 (避开 `*.json` 与 `/api/`);仅存事实元数据;限速;通过 Media Centre 联系 Mandai 传讯团队申请书面聚合许可。不要转存图片。

#### 12. SISTIC (新加坡主流票务公司)
- **运营方**:SISTIC.com Pte Ltd (**新加坡注册**,直接适用新加坡法律)。
- **访问方式**:未公开的内部 CMS API (`cms.sistic.com.sg/sistic/docroot/api/events`),无身份认证、无公开速率上限、无开发者条款。
- **robots.txt**:404 (未发布)。
- **ToS**:动态渲染,无法直接抓取;**很可能**含有反爬条款,需人工核实。
- **风险**:高风险。新加坡注册的权利人 + 内部 API + 可版权的描述/图片 + 票务竞争关系 = 商业类数据源中**最高**的合同/版权风险。
- **行动**:寻求正式合作/数据授权对话。在此之前:每个事件须设 "Buy on SISTIC" 按钮直链 SISTIC 商品页;不要转存全文描述;通过 SISTIC CDN 热链图片;接到下架请求立即响应。

#### 13. ActiveSG
- **运营方**:Sport Singapore (SportSG) — 法定机构。
- **[ToS PDF](https://file.go.gov.sg/activesg-terms-of-use.pdf) Cl. 2.3(b)**:"not to use or launch any automated system, entry devices, programmes and/or bot script, including without limitation, **'robots,' 'spiders,' or 'offline readers'**"; "if the use of Automated Devices … is detected, you may be required to complete certain measures … including but not limited to fulfilling certain challenge-response authentication tests."
- **Endpoint**:`/_hcms/api/evnetsCalendarData` — **拼错** (typo) 的、未公开的 HubSpot Serverless Functions / HubDB endpoint,需要浏览器指纹上下文。
- **CMA 第 3 条暴露面**:**这是代码库中唯一**有可信 CMA s.3 论点的配置 — 明文 robots/spiders 禁止 + 未公开 endpoint + 浏览器指纹要求,集齐 Singapore Law Review 文章中标记的全部风险因子。
- **风险**:高风险 (CMA + ToS)。行动:**先停用**,同时发邮件 `enquiry@sportsingapore.gov.sg` 申请非商业活动数据 feed。**不要模拟浏览器指纹绕过 HubSpot 的 bot challenge** — 这正是最可能触发 CMA s.3 的行为。

#### 14. Meetup
- **robots.txt** (15 个数据源中**最明确**):**`Disallow: /gql*`** — 直接屏蔽 SG Today 使用的 GraphQL endpoint。`User-agent: GPTBot / Disallow: /` 屏蔽 AI 爬虫。
- **[ToS](https://help.meetup.com/hc/en-us/articles/360027447252-Terms-of-Service) §5.4**:"you agree you will not, either directly or indirectly, **extract data from the Platform for a commercial purpose** not permitted by these Terms, whether through use of an automated system or software ('screen scraping,' 'data scraping,' or 'web scraping')"
- **API 历史**:Meetup 开放 API 已于 2019 年关闭;商业使用需 Meetup Pro (~USD 200+/月) 并审核。
- **风险**:高风险 — **三重违规** (robots.txt、ToS §5.4、绕过付费 API)。
- **行动**:**下架 Meetup**。这是代码库中**最高单点法律风险**。备选:若新加坡 Meetup 量足够大,评估 Meetup Pro 付费;或通过合作/RSS 手工策展。

#### 15. Reddit
- **robots.txt** (2026-04-26 抓取):`User-agent: * / Disallow: /` — **全面屏蔽所有 bot**。
- **[User Agreement](https://www.redditinc.com/policies/user-agreement)**:"Access, search, or collect data from the Services by any means (automated or otherwise) **except as permitted in these Terms or in a separate agreement with Reddit** (we conditionally grant permission to crawl the Services in accordance with the parameters set forth in our robots.txt file, but **scraping the Services without Reddit's prior written consent is prohibited**)"
- **API 政策 (2023 年 7 月之后)**:免费层 OAuth ~100 QPM,仅限非商业用途;商业层从约 USD 12,000/年起。Reddit 已在 2024–2025 起诉 Anthropic、Perplexity、SerpApi。
- **风险**:中–高风险。SG Today 流量虽小,但 Reddit 当前执法立场积极。
- **行动**:由 `.json` 抓取改为**带身份的 OAuth Data API 免费层**,使用可识别的 User-Agent (`SGToday/1.0 by u/<username>`) + 限速 1 req/秒,严格保持非商业定位;商业化前重新评估。

---

## 四、跨数据源缓解清单 (一律落实)

1. **自我标识** — 所有爬虫请求携带 `User-Agent: SGToday/1.0 (+https://sgtoday.sg/about; ops@sgtoday.sg)`。这是最高杠杆的善意信号。
2. **按主机限速** — 目标 ≤ 1 次/2 秒;遇 4xx/5xx 指数退避。
3. **遵守 robots.txt** — 遇 `Disallow` 不抓取。(NatGallery `.ngs.json` 已于 commit 5ca44b6 切到合规 sitemap + JSON-LD 路径。Reddit、Meetup `/gql*` 仍违规。)
4. **优先使用官方 API / RSS / sitemap** — STB 若恢复则切到 TIH;Reddit 切到 OAuth API;评估 Meetup Pro。
5. **仅存事实 + 改写后的简短描述** — 不存储原文;描述上限约 200 字符。
6. **图片热链** (保留 referrer) 而非转存;若源站屏蔽热链则降级处理。
7. **每事件标注来源** — 显示 `Source: <site>` + 可点击链接,有助于 fair-use 抗辩与好感度。
8. **发布联系/下架页** (`/about` 或 `/contact`) 列出邮箱;48 小时内响应下架请求。
9. **不绕过技术屏障** — 不破 CAPTCHA、不用住宅代理轮换、不假账号登录、不模拟浏览器指纹。这些行为会把灰色地带变成明确的 CMA s.3 / ToS 违规。
10. **季度性合规审计** — 抓取时记录 robots.txt + ToS (已通过 `scraper_runs` 表部分实现);商业化时重新评估。

---

## 四 ½、数据源切换的迁移验证清单

每当本审计推动**已上线数据源切换抓取路径**时,实施者必须在停用旧路径前完成以下全部步骤:

1. **新旧路径并行采样 ≥ 10 条事件**。逐条 diff `(start_time, end_time, raw_date_text)` 三元组,要求**零语义回归**才允许切换。不要相信 commit message 中"数据更优"之类的说法。
2. **结构化数据源必须排查占位符**。schema.org / JSON-LD / API 响应在没有具体时间的情况下经常使用占位符:
   - 源时区午夜 `T00:00:00`(常用作"全天"/"时间未知");
   - `endDate` 年份 ≥ 2099(例如 `3000-04-02`)用于长期内容;
   - `startDate ≈ endDate`(相差 ≤ 1 分钟)用于非瞬时事件。
   命中这些信号意味着**真实排期住在页面别处**(可见的 "When:" prose、独立 tab、API 元数据字段);要去把那段 prose 捞回来,而不是把占位符当事实落库。
3. **提交一次性数据审计脚本**到 `apps/scraper/scripts/audit-<source>.ts`,量化切换前后的占位符比例。两份报告归档到 `docs/audits/<source>-<date>.md`。
4. **after 报告达标后**才允许停用旧路径;典型门槛为:无 `endYear ≥ 2099`、占位符比例至少减半、UI 不再多出重复行。
5. **JSON-LD end 是占位符的 `is_recurring=true` 事件**必须显式给 occurrence 生成器加上限(例如从今日起 1 年),否则一个占位符会瞬间生成数千条投机性 occurrence。

本节于 2026-04-28 加入,起因是 NatGallery 路径切换 (commit 5ca44b6) 因相信 schema.org JSON-LD 占位符而静默回退事件时间,真实排期只存在于详情页可见的 "When:" prose 块。详见 `docs/superpowers/plans/2026-04-28-natgallery-fix.md` 与 `docs/audits/natgallery-2026-04-28-{before,after}.md`。

---

## 五、建议发送的许可邮件清单

向以下方发邮件申请许可:
- NParks 数字/传讯部
- NLB Digital Library
- 人民协会 (PA) 企业传讯部
- STB (询问 TIH 继任 API)
- `corporate@esplanade.com`
- `content@nationalgallery.sg`
- Mandai 传讯部 (通过 Media Centre 表单)
- The Kallang Group 市场部 (1 Stadium Drive Singapore 397629)
- SISTIC 合作部门
- SportSG (`enquiry@sportsingapore.gov.sg`)
- `webmaster@sentosa.com.sg` (礼节性)

**标准邮件结构:** 自我介绍 SG Today;说明非商业公益聚合定位;描述数据范围 (仅事实元数据);承诺标注与点击导流;承诺遵守 robots.txt 与限速;提供下架联系方式。

只要拿到**一封**书面"无异议",即对该数据源构成针对 CMA s.3 与 ToS 合同请求的**完整抗辩**。

---

## 六、引用与核实来源

- [《计算机滥用法 1993》(新加坡法令在线)](https://sso.agc.gov.sg/Act/CMA1993)
- [《个人数据保护法 2012》](https://sso.agc.gov.sg/Act/PDPA2012)
- [《著作权法 2021》](https://sso.agc.gov.sg/Act/CA2021) — 第 190–194 条 (合理使用)、第 244 条 (计算分析例外)
- [《电子交易法 2010》](https://sso.agc.gov.sg/Act/ETA2010)
- [Chwee Kin Keong v Digilandmall.com Pte Ltd [2005] SGCA 2](https://www.elitigation.sg/gd/s/2005_SGCA_2)
- [PropertyGuru Pte Ltd v 99 Pte Ltd [2018] SGHC 52](https://www.elitigation.sg/gd/s/2018_SGHC_52)
- [Lim Siong Khee v PP [2001] SGHC 69](https://www.elitigation.sg/gd/s/2001_SGHC_69)
- [Singapore Law Review — *The Web Scraper's World of Copyright Exceptions and Contractual Overrides* (2022)](https://www.singaporelawreview.com/juris-illuminae-entries/2022/the-web-scrapers-world-of-copyright-exceptions-and-contractual-overrides)
- [SingaporeLegalAdvice.com — *Is Web Scraping or Crawling Legal in Singapore?*](https://singaporelegaladvice.com/law-articles/legal-scrape-crawl-websites-data-singapore/)
- [Singapore Open Data Licence v1.0](https://data.gov.sg/open-data-licence)

域外案例 (供参考,不约束新加坡法院):*hiQ Labs v LinkedIn* (9th Cir. 2022);*Ryanair v PR Aviation* (CJEU 2015);*eBay v Bidder's Edge* (N.D. Cal. 2000)。

---

## 附:与英文版的对应

本文档为 [docs/legal-compliance-audit.md](./legal-compliance-audit.md) 的中文译本。所有 ToS / robots.txt 原文引用保留英文以保留证据效力;法律条文以中文释义为主。**两版应保持同步更新**。
