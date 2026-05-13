# Instagram Single-Image Post — 照片型参考库

**最近更新：** 2026-05-13（方向调整：从"纯设计 IG 帖子"重定向为"照片为主视觉的 IG 帖子"）

**任务范围：** "一张图独立成立"、**以真实照片为主视觉** 的 Instagram 帖子参考。视觉重心是照片本身，可能叠加少量文字（标题 / 地点 / 日期 / 价格），但不是纯设计 / 纯排版 / 纯插画 / typography poster。

**总数：**
- 主目录 82 张照片型样本（含 78 张新抓取的 Unsplash 真实场景照 + 4 张早期保留的 photo-mockup 风格）
- `_pure-design/` 子目录 60 张已归档的纯设计 / 纯排版 / 插画 / 商品模板（保留作为对照，**不再视为可用样图**）

**来源平台：**
- 新照片样本（`photo-*.jpg`，78 张）：[Unsplash](https://unsplash.com)（免费可商用，无需署名）
- 历史保留样本（`event-flyer-02`, `magazine-02/03`, `photo-overlay-03`，4 张）：Dribbble（早期工作流抓取，属"照片 + 排版"中间地带）

**比例：** 全部 1:1（1080×1080，Unsplash 端裁剪好，符合 IG 标准）

---

## 抓取策略说明

最初的工作流（Dribbble + 设计搜索词）抓回来的 90% 是纯设计稿（typography poster / gradient / club flyer / 插画 / 模板商品页），不符合"照片为主视觉"的方向。

**重抓策略：**
1. Pinterest 被 PageVisibility API + SPA 反爬挡住（后台 tab 不渲染），放弃
2. Google Images 也只返回 base64 thumbnail，质量不够
3. 改用 **Unsplash 真实场景照片** 直接构建素材库 —— 这是 sg-today 实际 IG 排版会用到的"照片层"，layouts 模块负责文字叠加层
4. 按 sg-today 事件场景分类抓取：hawker / market / concert / exhibition / food / streetfair / outdoor / skyline / family / stage / gbtb

每张图通过 Unsplash 的 `?w=1080&h=1080&fit=crop&q=80&auto=format` 参数直接获得 1:1 高质量截图，无需后处理。

---

## 按场景分组

### Hawker / 熟食中心 — 5 张（新加坡夜景）
适用主题：**weekend-free**, **weekend-guide**, hawker culture, food 类活动；文字叠加方式建议 **top-bar**（深色横幅压标题）或 **bottom-corner**（角落叠加店名+地点）。
- `photo-hawker-01.jpg` — Lau Pa Sat 熟食中心夜景实拍（高楼背景 + 摊位灯光）
- `photo-hawker-02.jpg` — Hawker 女摊主整理调料瓶
- `photo-hawker-03.jpg` — 熟食中心食客就餐特写
- `photo-hawker-04.jpg` — Hawker 食客手持餐具进食
- `photo-hawker-05.jpg` — Hawker 店面外景白天人流

### Market / 市集摊位 — 9 张
适用主题：**weekend-free**, **weekend-guide**, 周末市集, flea market, 农夫市集；文字叠加方式建议 **bottom-bar**（彩色横幅压日期+地点）。
- `photo-market-01.jpg` — 牛车水/Chinatown 灯笼街景夜景（人流走街，节日彩灯）
- `photo-market-02.jpg` — 夜市油炸食物特写托盘
- `photo-market-03.jpg` — 长椅上的男人（街景人物）
- `photo-market-04.jpg` — 水果摊红绿苹果筐
- `photo-market-05.jpg` — 拥挤街道夜市摊位（多摊位灯光）
- `photo-market-06.jpg` — 摊位食物琳琅满目
- `photo-market-07.jpg` — 餐厅厨房后台台面
- `photo-market-08.jpg` — 霓虹灯下街道行人（夜生活氛围）
- `photo-market-09.jpg` — 户外市集餐桌区俯拍

### Concert / 音乐会 — 10 张
适用主题：**music**, 演唱会, 现场演出, music festival；文字叠加方式建议 **large-title**（顶部艺人名大字）+ **bottom-corner**（日期场馆小字）。
- `photo-concert-01.jpg` — 演唱会观众举手剪影 + 舞台灯光（经典视觉）
- `photo-concert-02.jpg` — 黑白演唱会观众
- `photo-concert-03.jpg` — Festival 人群 + 泡泡效果
- `photo-concert-04.jpg` — 单色演唱会观众
- `photo-concert-05.jpg` — 观众举手氛围照
- `photo-concert-06.jpg` — 浅景深观众特写
- `photo-concert-07.jpg` — 室内场馆灯光全景
- `photo-concert-08.jpg` — 舞台灯光面向观众
- `photo-concert-09.jpg` — 举手观众群像
- `photo-concert-10.jpg` — 乐队演出观众视角

### Exhibition / 美术馆展览 — 8 张
适用主题：**exhibitions**, arts, 美术馆, 画廊；文字叠加方式建议 **top-left-corner**（小字展览名+期）或 **no-text**（让作品自己说话，配长 caption）。
- `photo-exhibition-01.jpg` — 美术馆观众背影 + 多幅画作墙
- `photo-exhibition-02.jpg` — 展品装置艺术
- `photo-exhibition-03.jpg` — 现代美术馆展厅空间
- `photo-exhibition-04.jpg` — 雕塑展示
- `photo-exhibition-05.jpg` — 展览开幕氛围
- `photo-exhibition-06.jpg` — 艺术装置近景
- `photo-exhibition-07.jpg` — 画廊白墙挂画
- `photo-exhibition-08.jpg` — 美术馆内部建筑感

### Food / 食物 — 6 张
适用主题：餐厅, 美食评测, hawker, 美食活动；文字叠加方式建议 **bottom-bar**（餐厅名+地点+价格区间）或 **top-corner**（小品类标签）。
- `photo-food-01.jpg` — 食物 flatlay 俯拍（相机 + 盘饰）
- `photo-food-02.jpg` — 餐厅出品料理特写
- `photo-food-03.jpg` — 咖啡甜品组合
- `photo-food-04.jpg` — 摆盘精致主菜
- `photo-food-05.jpg` — 烹饪过程动态
- `photo-food-06.jpg` — 食物近景质感

### Exhibition / Gardens by the Bay — 8 张
适用主题：**gardens-by-the-bay**, exhibitions, 景区, 户外打卡；文字叠加方式建议 **large-title**（在天空区压大字）+ **no-text**（保留景观纯净）。
- `photo-gbtb-01.jpg` — Supertree Grove 网状空中走廊全景
- `photo-gbtb-02.jpg` — Supertree 树冠仰拍
- `photo-gbtb-03.jpg` — Cloud Forest 室内瀑布
- `photo-gbtb-04.jpg` — Flower Dome 内景
- `photo-gbtb-05.jpg` — Marina Bay Sands + Gardens 远景
- `photo-gbtb-06.jpg` — Supertree 夜景灯光秀
- `photo-gbtb-07.jpg` — Gardens 廊桥与游客
- `photo-gbtb-08.jpg` — Bay East Garden 树影

### Outdoor / 户外节庆 — 7 张
适用主题：**outdoor**, 户外节, food truck, 草地音乐会, 节日；文字叠加方式建议 **bottom-bar**（活动名+日期）+ **top-corner**（"Free" 角标）。
- `photo-outdoor-01.jpg` — 户外节场景人群
- `photo-outdoor-02.jpg` — 草地 picnic 节庆氛围
- `photo-outdoor-03.jpg` — Sun-flare 三角彩旗市集（夕阳下三角旗 + 帐篷）— 黄金视觉
- `photo-outdoor-04.jpg` — 户外活动家庭
- `photo-outdoor-05.jpg` — 灯泡串挂户外
- `photo-outdoor-06.jpg` — 夜晚 outdoor 市集
- `photo-outdoor-07.jpg` — 户外舞台远景

### Streetfair / 街头市集 — 7 张
适用主题：bazaar, 早市, 跳蚤市场, 步行街；文字叠加方式建议 **bottom-corner**（小字日期+地点）+ **top-right**（价格标签）。
- `photo-streetfair-01.jpg` — 农夫市集果蔬摊特写（多色蔬果筐）
- `photo-streetfair-02.jpg` — 街头摊位食物展示
- `photo-streetfair-03.jpg` — 步行街人群 + 摊位
- `photo-streetfair-04.jpg` — 市集卖家与买家互动
- `photo-streetfair-05.jpg` — 商品陈列美陈
- `photo-streetfair-06.jpg` — 街头美食小吃车
- `photo-streetfair-07.jpg` — 街头集市俯拍

### Skyline / 新加坡天际线 — 5 张
适用主题：城市观光, **week-preview**, 新加坡综合品牌, 跨年/国庆；文字叠加方式建议 **center-large-title**（在天空黑色区压大字）。
- `photo-skyline-01.jpg` — Marina Bay 金融区夜景天际线（HSBC + OUE + UBS 楼）
- `photo-skyline-02.jpg` — Singapore CBD 夜景
- `photo-skyline-03.jpg` — Marina Bay 河岸夜景
- `photo-skyline-04.jpg` — Esplanade 榴莲剧院剪影
- `photo-skyline-05.jpg` — Singapore 港湾全景

### Family / 家庭活动 — 6 张
适用主题：**family**, 亲子, 儿童活动, 公园；文字叠加方式建议 **top-bar**（"For families" 横幅）+ **bottom-corner**（年龄+价格）。
- `photo-family-01.jpg` — 公园水道孩童玩水（Bishan-AMK 风格）
- `photo-family-02.jpg` — 家长带孩子户外
- `photo-family-03.jpg` — 孩童在公园奔跑
- `photo-family-04.jpg` — 家庭野餐场景
- `photo-family-05.jpg` — 儿童户外活动
- `photo-family-06.jpg` — 公园游乐场

### Stage / 舞台演出 — 7 张
适用主题：**theatre**, **music**, 戏剧, 现场表演；文字叠加方式建议 **bottom-bar**（演出名 + 场馆）。
- `photo-stage-01.jpg` — 空舞台 + 灯光氛围
- `photo-stage-02.jpg` — 红丝绒大幕（剧院开演前氛围）— 经典留白可压大字
- `photo-stage-03.jpg` — 灯光秀舞台
- `photo-stage-04.jpg` — 演员在台上
- `photo-stage-05.jpg` — 舞台特写
- `photo-stage-06.jpg` — 戏剧场景
- `photo-stage-07.jpg` — 演出过程动态

### Mixed photo + text overlay 示例（历史保留）— 4 张
作为"照片 + 文字叠加完成态"的最直接参考。
- `event-flyer-02.jpg` — 巴士站广告 mockup（街景实拍 + 海报展示）— **bottom-bar 风格示范**
- `magazine-02.png` — 黑白人像 + 编辑型大字排版 — **large-title 风格示范**
- `magazine-03.jpg` — 三联人物照 + 西里尔字体排版 — **multi-photo + typography 示范**
- `photo-overlay-03.png` — Amsterdam Centraal 火车站照片 + 半透明字体压在上方 — **半透明 overlay 风格示范**

---

## 文字叠加方式速查

| 叠加方式 | 适合场景 | 样本参考 |
|---------|---------|---------|
| **top-bar**（顶部色块横幅） | 标题简短、要"点击感"的活动卡 | hawker, family, food |
| **bottom-bar**（底部色块横幅） | 标题+地点+日期成行排版 | market, streetfair, outdoor |
| **large-title**（大字压图中央） | 单焦点视觉（skyline, stage, gbtb） | skyline, stage, gbtb |
| **center-large**（半透明色块+居中大字） | 黑色天空区 / 红丝绒大幕等留白多的视觉 | skyline-01, stage-02 |
| **bottom-corner**（角落小字） | 角标式品牌+日期，照片占绝大部分 | exhibition, food |
| **top-corner**（角标小字+pill） | "Free" / 价格 / 类别 pill | outdoor, streetfair |
| **no-text**（照片纯出，长 caption） | 让作品/景观自己说话 | exhibition, gbtb |

---

## 使用建议（对接 sg-today layouts/）

1. **抓取层** ↔ Unsplash / 事件源原图。所有 78 张 photo-* 都是 1080×1080，可直接用作 `event-image-square` 输入
2. **叠加层** ↔ `apps/scraper/src/social/layouts/` 模块负责，按上表的"文字叠加方式速查"映射到不同 layout 函数
3. **样本选择**：在 IG 模板 PRD 阶段，把"场景 → 文字叠加方式"作为 layout 决策树的输入
4. 不要直接把照片本身当成 IG 帖子最终成品 —— 它们是**视觉素材库**，layouts 模块会在上面加品牌 chrome（logo / hashtag / "SG Today" 角标 / 日期 pill 等）

---

## 归档说明（`_pure-design/`）

60 张已归档纯设计 / 纯排版 / 插画 / 模板商品页样本，**不符合"照片为主视觉"的新方向**，但保留以供未来需要 typography poster / illustration 风格时参考：
- typography 1-8（大字标题独立成图）
- gradient 1-5（渐变背景）
- illustration 1-10（插画 / typography 字体展示）
- magazine 1/4/5（设计模板商品页）
- music-festival 4-9（俱乐部 flyer / 节庆插画海报）
- neon 6-10（俱乐部 "Friday Hangover" 系列 mockup）
- retro 4-8（复古 typography / illustration）
- color-block 1-5（纯色块/纯文字）
- event-flyer 1/3/4/5（mockup 商品页 / flyer 设计）
- minimal 1/3/4/5/6（纯设计模板）
- city-guide 6-9（应用 UI / 插画）
- photo-overlay 1/2/4/5（设计资源商品页 mockup）
