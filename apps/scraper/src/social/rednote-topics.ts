/**
 * RedNote 话题 that are safe to tag — measured in the composer, not guessed.
 *
 * Why (2026-11-20): the owner found posts carrying low-traffic or brand-new
 * topics, which the recommender does not surface. Two causes, both measured:
 *
 *  1. The 话题 dropdown shows `#tag | 新建话题` the instant the name is typed;
 *     the server's real rows (`#tag | 2239.9万浏览`) arrive 1–8s later. A picker
 *     that takes the first row whose NAME equals the tag can click the
 *     placeholder and mint a new, empty topic. `pickTopicRow` is the rule: only
 *     a row whose second line is a 浏览 count, at or above the floor.
 *  2. The skill's own tag palette carried dead topics: #新加坡本周 had 868 浏览
 *     (its id was minted in 2026, very likely by this account) and #新加坡周五
 *     4.7万. A tag that is not in this table has not been measured and may not
 *     exist at all, so caption-lint rejects it.
 *
 * Adding a topic: type it in the composer's 话题 picker, wait ~10s for the
 * server rows, and copy the exact row's 浏览 count and the chip's
 * `data-topic` id (see `.claude/skills/sg-today-social-publish/references/
 * xiaohongshu.md`, "Measuring a topic"). ADD freely; re-measure when a count
 * looks stale. `use` redirects a tag to a busier same-meaning spelling, or past
 * one under the floor.
 */

/** Owner's floor (2026-11-20): a 话题 under 10万 浏览 is not worth a slot. */
export const RN_TOPIC_MIN_VIEWS = 100_000;

/** Date the counts below were read off the composer. */
export const RN_TOPICS_MEASURED = "2026-11-20";

export interface RnTopic {
  /** `data-topic` id of the chip — identifies the real topic, not a same-name new one. */
  id: string;
  /** 浏览 count shown in the dropdown on RN_TOPICS_MEASURED. */
  views: number;
  /** Use this tag instead (busier same-meaning spelling, or this one is under the floor). */
  use?: string;
}

export const RN_TOPICS: Record<string, RnTopic> = {
  // General
  新加坡: { id: "534dbacdb4c4d6682871cfd6", views: 7440000000 }, // 74.4亿浏览
  狮城: { id: "5f3e7f4700000000010059d4", views: 12665000 }, // 1266.5万浏览
  新加坡生活: { id: "5bfb78649c1d8200012064ea", views: 3550000000 }, // 35.5亿浏览
  新加坡旅游: { id: "57adc98b783623520630ad49", views: 2020000000 }, // 20.2亿浏览
  新加坡攻略: { id: "5c19990c00000000030003d3", views: 100000000 }, // 1亿浏览
  新加坡活动: { id: "613969d00000000001006a82", views: 22399000 }, // 2239.9万浏览
  新加坡本地: { id: "6113b94f0000000001000bdc", views: 9784000 }, // 978.4万浏览
  新加坡周末: { id: "5e11b49f0000000001003af8", views: 42796000 }, // 4279.6万浏览
  周末去哪玩: { id: "57134111b46c5d2f191cb02a", views: 6810000000 }, // 68.1亿浏览
  新加坡周末好去处: { id: "5e5a87980000000001004df5", views: 70255000 }, // 7025.5万浏览
  新加坡周末去哪: { id: "607530a6000000000100751f", views: 7595000 }, // 759.5万浏览
  今天做什么: { id: "5c074f93ca4702000133ae0d", views: 13597000 }, // 1359.7万浏览
  下雨天去哪: { id: "616569e8000000000101e247", views: 1774000 }, // 177.4万浏览
  新加坡打卡: { id: "5c3b4313000000000d03f082", views: 68858000 }, // 6885.8万浏览
  小众景点: { id: "5a52dc7881f6d12662c2ec24", views: 1520000000 }, // 15.2亿浏览
  新加坡探店: { id: "5c1e7f860000000008005fbf", views: 710000000 }, // 7.1亿浏览
  新加坡留学生: { id: "5d529d65000000000f02dd17", views: 180000000 }, // 1.8亿浏览
  新加坡新移民: { id: "6294cd6e000000000100895f", views: 1827000 }, // 182.7万浏览
  // Free
  免费活动: { id: "5c2cac1d000000000a017e4c", views: 49093000 }, // 4909.3万浏览
  新加坡免费: { id: "614edaca00000000010015bb", views: 17400000 }, // 1740万浏览
  薅羊毛新加坡: { id: "61fa55e400000000010039be", views: 7083000 }, // 708.3万浏览
  省钱攻略: { id: "54943300b4c4d667ee19ac5a", views: 9670000000 }, // 96.7亿浏览
  // Family
  新加坡亲子: { id: "5c7f6f07000000000d02e742", views: 13303000 }, // 1330.3万浏览
  新加坡亲子游: { id: "5c073f9973cb73000174c657", views: 66329000 }, // 6632.9万浏览
  新加坡遛娃: { id: "5c19099300000000030362d7", views: 46527000 }, // 4652.7万浏览
  亲子活动: { id: "5beed55e51875e0001103441", views: 1830000000 }, // 18.3亿浏览
  新加坡带娃: { id: "5f9eae610000000001001f8b", views: 11517000 }, // 1151.7万浏览
  新加坡陪读: { id: "5d4306f2000000000e031bdd", views: 26617000 }, // 2661.7万浏览
  新加坡图书馆: { id: "5fb4f35a00000000010040bb", views: 2728000 }, // 272.8万浏览
  // Music / shows
  新加坡演唱会: { id: "5d5a55e600000000010393d2", views: 66588000 }, // 6658.8万浏览
  新加坡音乐: { id: "602e973a000000000101c695", views: 1971000 }, // 197.1万浏览
  新加坡livehouse: { id: "640ec54a000000001803ae69", views: 2222000 }, // 222.2万浏览
  新加坡音乐会: { id: "612db1130000000001006e7b", views: 2977000 }, // 297.7万浏览
  新加坡脱口秀: { id: "618b4505000000000101e3bd", views: 1864000 }, // 186.4万浏览
  新加坡话剧: { id: "61ae398e00000000010071e7", views: 173000 }, // 17.3万浏览
  露天电影: { id: "60da7bbc0000000001009d8f", views: 64861000 }, // 6486.1万浏览
  // Tech
  新加坡科技: { id: "61b0464a000000000101c7fd", views: 272000 }, // 27.2万浏览
  新加坡AI: { id: "62397060000000000101c567", views: 615000 }, // 61.5万浏览
  新加坡程序员: { id: "620fb99a0000000001000422", views: 1670000 }, // 167万浏览
  新加坡创业: { id: "5fd7252e00000000010095f7", views: 32568000 }, // 3256.8万浏览
  新加坡工作坊: { id: "610fef530000000001009553", views: 246000 }, // 24.6万浏览
  // Night
  新加坡夜生活: { id: "5de54d05000000000100b054", views: 6779000 }, // 677.9万浏览
  新加坡下班去哪里: { id: "632c6a80000000000101ec0c", views: 354000 }, // 35.4万浏览
  新加坡酒吧: { id: "5c1b411a000000000900f9c7", views: 25472000 }, // 2547.2万浏览
  // Culture / places
  新加坡展览: { id: "5fd62e0c0000000001000388", views: 6188000 }, // 618.8万浏览
  新加坡博物馆: { id: "5d761c720000000002000fe6", views: 6148000 }, // 614.8万浏览
  新加坡艺术: { id: "5f114cf7000000000101e718", views: 3611000 }, // 361.1万浏览
  新加坡植物园: { id: "5c3c096d000000000f02d5e1", views: 10024000 }, // 1002.4万浏览
  滨海湾花园: { id: "5c13d386000000000303a9fd", views: 37562000 }, // 3756.2万浏览
  // Acts (per post)
  齐秦: { id: "5c6cc4a0000000000f02c548", views: 51562000 }, // 5156.2万浏览
  光良: { id: "5c7aa046000000000d009809", views: 74713000 }, // 7471.3万浏览
  林峯: { id: "5bec2a84ad39ce000169d3d3", views: 610000000 }, // 6.1亿浏览
  海贼王: { id: "5364c56ab4c4d6211826aa33", views: 4420000000 }, // 44.2亿浏览
  BABYMONSTER: { id: "6232f0b4000000000100088d", views: 360000000 }, // 3.6亿浏览
  // Redirected — below the floor or a busier spelling exists
  新加坡本周: { id: "6aaeb7f40000000023024fff", views: 868, use: "新加坡" }, // 868浏览
  新加坡周五: { id: "6235a64d000000000100be18", views: 47000, use: "新加坡周末" }, // 4.7万浏览
  新加坡下班去哪: { id: "656b1a130000000020006bbb", views: 115000, use: "新加坡下班去哪里" }, // 11.5万浏览
};

/** "2239.9万浏览" → 22_399_000; "新建话题" (the placeholder row) → null. */
export function parseTopicViews(sub: string): number | null {
  const m = /^\s*([\d.]+)\s*(万|亿)?\s*浏览/.exec(sub ?? "");
  if (!m) return null;
  const mult = m[2] === "亿" ? 1e8 : m[2] === "万" ? 1e4 : 1;
  return Math.round(Number(m[1]) * mult);
}

/**
 * Index of the dropdown row to click for `tag`, or null to keep waiting / give up.
 * `rows` are the visible `.tippy-box .item`s as `{name: "#新加坡活动", sub: "2239.9万浏览"}`.
 * Only the exact name, only a real row (a 浏览 count — never 新建话题), only at
 * or above the floor. Never falls back to another row.
 */
export function pickTopicRow(
  rows: { name: string; sub: string }[],
  tag: string,
  minViews = RN_TOPIC_MIN_VIEWS,
): number | null {
  const want = "#" + tag.replace(/^#/, "");
  const i = rows.findIndex((r) => {
    if (r.name.trim() !== want) return false;
    const v = parseTopicViews(r.sub);
    return v !== null && v >= minViews;
  });
  return i === -1 ? null : i;
}

function fmt(views: number): string {
  if (views >= 1e8) return `${+(views / 1e8).toFixed(1)}亿`;
  if (views >= 1e4) return `${+(views / 1e4).toFixed(1)}万`;
  return String(views);
}

/** One message per tag that must not ship; [] when every tag is a measured, live topic. */
export function rednoteTagProblems(tags: string[]): string[] {
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.replace(/^#/, "");
    const t = RN_TOPICS[tag];
    if (!t) {
      out.push(
        `#${tag}: unmeasured 话题 — pick one from RN_TOPICS (src/social/rednote-topics.ts), or measure it in the composer and add it`,
      );
      continue;
    }
    if (t.use) {
      const u = RN_TOPICS[t.use];
      out.push(
        t.views < RN_TOPIC_MIN_VIEWS
          ? `#${tag}: ${fmt(t.views)} 浏览 < ${fmt(RN_TOPIC_MIN_VIEWS)} floor — use #${t.use} (${fmt(u.views)})`
          : `#${tag}: ${fmt(t.views)} 浏览 — use the same-meaning #${t.use} (${fmt(u.views)})`,
      );
      continue;
    }
    if (t.views < RN_TOPIC_MIN_VIEWS)
      out.push(`#${tag}: ${fmt(t.views)} 浏览 < ${fmt(RN_TOPIC_MIN_VIEWS)} floor`);
  }
  return out;
}
