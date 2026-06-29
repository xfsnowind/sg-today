/**
 * FAQ content for /faq — Simplified Chinese (zh).
 *
 * Sections are grouped by audience (visitors / publishers / partners) so
 * each reader can scan only the questions relevant to them. Item ids double
 * as URL anchors (e.g. /zh/faq#takedown) so external sites can deep-link.
 *
 * NOTE: anchor `id` fields intentionally stay English so cross-locale links
 * like /faq#takedown continue to work in both locales.
 */

import { Link } from "@/i18n/navigation";
import type { ReactNode } from "react";

export interface FaqItem {
  id: string;
  question: string;
  answer: ReactNode;
  plainAnswer: string;
}

export interface FaqSection {
  id: string;
  title: string;
  description?: string;
  items: FaqItem[];
}

const ContactLink = ({ category, children }: { category?: string; children: ReactNode }) => (
  <Link
    href={category ? `/contact?category=${category}` : "/contact"}
    className="text-[var(--color-orange)] hover:underline font-medium"
  >
    {children}
  </Link>
);

const ExtLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className="text-[var(--color-orange)] hover:underline font-medium"
  >
    {children}
  </a>
);

export const FAQ_SECTIONS: readonly FaqSection[] = [
  {
    id: "visitors",
    title: "面向访客",
    description: "使用 SG Today 发现活动。",
    items: [
      {
        id: "what-is-sg-today",
        question: "SG Today 是什么？",
        answer: (
          <p>
            SG Today
            是一个专为新加坡打造的非商业性活动聚合平台。我们从官方场馆、售票平台及法定机构收集公开活动信息，汇聚于一个移动端友好的页面，让本地居民和游客随时掌握今日活动。了解我们的使命，请访问{" "}
            <Link href="/about" className="underline">
              关于
            </Link>
            。
          </p>
        ),
        plainAnswer:
          "SG Today 是一个专为新加坡打造的非商业性活动聚合平台。我们从官方场馆、售票平台及法定机构收集公开活动信息，汇聚于一个移动端友好的页面，让本地居民和游客随时掌握今日活动。",
      },
      {
        id: "how-often-updated",
        question: "活动数据多久更新一次？",
        answer: (
          <p>
            所有来源每天更新一次。Eventbrite、SISTIC、OnePA 在新加坡时间 00:00
            抓取；更新较慢的场馆和博物馆来源在新加坡时间凌晨 03:00
            抓取。每张活动卡片都链接回原始来源，以获取最新详情。
          </p>
        ),
        plainAnswer:
          "所有来源每天更新一次。Eventbrite、SISTIC、OnePA 在新加坡时间 00:00 抓取；更新较慢的场馆和博物馆来源在新加坡时间凌晨 03:00 抓取。每张活动卡片都链接回原始来源，以获取最新详情。",
      },
      {
        id: "events-verified",
        question: "活动信息是否经过核实？",
        answer: (
          <p>
            我们按来源场馆发布的内容原样展示活动，不独立核实日期或可用性——出发前请查看各卡片链接的来源页面。发现错误？点击活动卡片上的旗帜图标即可反馈。
          </p>
        ),
        plainAnswer:
          "我们按来源场馆发布的内容原样展示活动，不独立核实日期或可用性。出发前请查看各卡片链接的来源页面，并可点击旗帜图标反馈活动错误。",
      },
      {
        id: "missing-event",
        question: "为什么找不到我喜欢的活动？",
        answer: (
          <p>
            我们可能尚未收录该场馆，或该活动未出现在公开日历中。请通过
            <ContactLink>联系页面</ContactLink>告诉我们缺少的活动，我们会研究是否添加该来源。
          </p>
        ),
        plainAnswer:
          "我们可能尚未收录该场馆，或该活动未出现在公开日历中。请通过 /contact 告诉我们缺少的活动，我们会研究是否添加该来源。",
      },
      {
        id: "submit-event",
        question: "我可以自行提交活动吗？",
        answer: (
          <p>
            目前暂不支持直接提交——我们收录的每个活动均来自已追踪的公开日历。最便捷的方式是将活动发布到
            Eventbrite 或 SISTIC，下次刷新时应会自动收录。如果你的场馆不在支持的平台上，请通过
            <ContactLink>联系页面</ContactLink>与我们联系。
          </p>
        ),
        plainAnswer:
          "目前暂不支持直接提交——我们收录的每个活动均来自已追踪的公开日历。最便捷的方式是将活动发布到 Eventbrite 或 SISTIC，下次刷新时应会自动收录。如果你的场馆不在支持的平台上，请通过 /contact 与我们联系。",
      },
      {
        id: "is-it-free",
        question: "SG Today 免费吗？你们卖票吗？",
        answer: (
          <p>
            SG Today
            完全免费，不出售门票，也不收取任何费用——每个票务链接都会跳转至原始来源（Eventbrite、SISTIC
            或场馆官网），实际购票在那里完成。
          </p>
        ),
        plainAnswer:
          "SG Today 完全免费，不出售门票，也不收取任何费用——每个票务链接都会跳转至原始来源（如 Eventbrite、SISTIC 或场馆官网），实际购票在那里完成。",
      },
      {
        id: "follow-us",
        question: "在哪里关注 SG Today 的社交媒体？",
        answer: (
          <p>
            关注我们的{" "}
            <ExtLink href="https://www.instagram.com/sgtodaysg/">Instagram (@sgtodaysg)</ExtLink>、{" "}
            <ExtLink href="https://www.facebook.com/profile.php?id=61589266501043">
              Facebook
            </ExtLink>{" "}
            获取英文每周精选，以及{" "}
            <ExtLink href="https://www.xiaohongshu.com/user/profile/6990235d000000002101375b">
              小红书
            </ExtLink>{" "}
            获取中文周末推荐。所有账号的内容均来自首页每日更新的同一活动数据源。
          </p>
        ),
        plainAnswer:
          "关注 SG Today 的 Instagram（instagram.com/sgtodaysg/）和 Facebook 获取英文每周精选，以及小红书（xiaohongshu.com/user/profile/6990235d000000002101375b）获取中文周末推荐。所有账号的内容均来自首页每日更新的同一活动数据源。",
      },
    ],
  },
  {
    id: "publishers",
    title: "面向场馆、主办方与发布者",
    description: "运营场馆或活动来源？本节说明我们如何处理你的内容。",
    items: [
      {
        id: "takedown",
        question: "如何申请移除我的活动（下架/停止侵权）？",
        answer: (
          <p>
            请使用{" "}
            <ContactLink category="data-source">
              联系表单并选择「数据来源/下架请求」选项
            </ContactLink>
            ，并告知相关 URL 或活动标题。我们在 <strong>48 小时</strong>
            内处理下架和数据来源请求，届时将停止抓取该来源并移除现有条目——除非你要求仅限于移除特定项目。如需发送正式法律通知，请直接发送邮件至{" "}
            <ExtLink href="mailto:ops@sgtoday.sg">ops@sgtoday.sg</ExtLink>。
          </p>
        ),
        plainAnswer:
          "请使用 /contact 上的联系表单并选择「数据来源/下架请求」选项，告知相关 URL 或活动标题。我们在 48 小时内处理下架和数据来源请求，届时将停止抓取该来源并移除现有条目，除非你要求仅限于移除特定项目。如需发送正式法律通知，请直接发送邮件至 ops@sgtoday.sg。",
      },
      {
        id: "do-we-help-traffic",
        question: "SG Today 会给我的网站带来流量吗？",
        answer: (
          <p>
            会——每张活动卡片都直接链接到你的活动详情页（不设{" "}
            <code className="text-xs">rel=&quot;nofollow&quot;</code>）。链接是购票、RSVP
            或查看完整说明的行动入口。我们的目标是发现活动，交易留在你这里。
          </p>
        ),
        plainAnswer:
          '会。每张活动卡片都直接链接到你的活动详情页，不设 rel="nofollow"。链接是购票、RSVP 或查看完整说明的行动入口——我们的目标是发现活动，交易留在你这里。',
      },
      {
        id: "what-data-stored",
        question: "你们实际存储哪些数据？",
        answer: (
          <p>
            每个活动存储：标题、开始/结束时间、场馆、不超过 500 字的改写简介、热链接至你 CDN 的图片
            URL，以及返回你页面的深度链接。我们不存储完整正文、全分辨率图片、主办方个人联系信息或参会者数据。
          </p>
        ),
        plainAnswer:
          "每个活动存储：标题、开始/结束时间、场馆、不超过 500 字的改写简介、热链接至你 CDN 的图片 URL，以及返回你页面的深度链接。我们不存储完整正文、全分辨率图片、主办方个人联系信息或参会者数据。",
      },
      {
        id: "is-it-legal-singapore",
        question: "在新加坡法律下这是合法的吗？",
        answer: (
          <p>
            是的——我们维护着涵盖《个人数据保护法》、《计算机滥用法》和《版权法》的内部合规审查，包含逐来源的服务条款分析及善意立场（明确标识来源、尊重发布者的退出请求、注明来源、48
            小时下架 SLA）。如果你的法律团队希望共同审查我们的合规立场，请通过
            <ContactLink category="data-source">联系表单</ContactLink>与我们联系。
          </p>
        ),
        plainAnswer:
          "是的——我们维护着涵盖《个人数据保护法》、《计算机滥用法》和《版权法》的内部合规审查，包含逐来源的服务条款分析及善意立场（明确标识来源、尊重发布者的退出请求、注明来源、48 小时下架 SLA）。如果你的法律团队希望共同审查我们的合规立场，请通过 /contact 与我们联系。",
      },
    ],
  },
  {
    id: "partners",
    title: "面向合作伙伴与媒体",
    description: "数据授权、合作及媒体咨询。",
    items: [
      {
        id: "data-licensing",
        question: "可以探讨数据授权合作吗？",
        answer: (
          <p>
            可以——尤其欢迎售票平台和旅游局。请通过{" "}
            <ContactLink category="partnership">联系表单并选择「合作」选项</ContactLink>{" "}
            与我们联系，我们会跟进。
          </p>
        ),
        plainAnswer:
          "可以——尤其欢迎售票平台和旅游局。请通过 /contact 上的联系表单并选择「合作」选项与我们联系，我们会跟进。",
      },
      {
        id: "press",
        question: "我是记者，该联系谁？",
        answer: (
          <p>
            请使用 <ContactLink category="press">联系表单并选择「媒体咨询」选项</ContactLink>{" "}
            或发送邮件至 <ExtLink href="mailto:ops@sgtoday.sg">ops@sgtoday.sg</ExtLink>。工作日内 48
            小时回复。
          </p>
        ),
        plainAnswer:
          "请使用 /contact 上的联系表单并选择「媒体咨询」选项，或发送邮件至 ops@sgtoday.sg。工作日内 48 小时回复。",
      },
      {
        id: "open-source",
        question: "SG Today 是开源的吗？",
        answer: (
          <p>暂时还不是——源代码目前未公开。如果你有研究或开源方面的使用需求，欢迎与我们联系。</p>
        ),
        plainAnswer:
          "暂时还不是——源代码目前未公开。如果你有研究或开源方面的使用需求，欢迎通过 /contact 与我们联系。",
      },
    ],
  },
] as const;

export function findFaqItem(id: string): FaqItem | undefined {
  for (const section of FAQ_SECTIONS) {
    const found = section.items.find((i) => i.id === id);
    if (found) return found;
  }
  return undefined;
}
