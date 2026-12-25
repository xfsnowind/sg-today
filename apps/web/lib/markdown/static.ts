import { FAQ_SECTIONS } from "@/app/[locale]/faq/faq-data.en";
import { ISSUE_CATEGORIES } from "@/app/[locale]/contact/issue-categories";
import { SOURCE_COUNT } from "@/lib/source-utils";
import { SITE_URL } from "@/lib/page-metadata";

export function renderAboutMarkdown(): string {
  return `# About SG Today

SG Today is a **non-commercial events aggregator** for Singapore. We pull public listings from ${SOURCE_COUNT} sources: official venues, ticketing platforms, and statutory boards (Eventbrite, SISTIC, National Gallery, Esplanade, OnePA and NParks among them — the [FAQ](${SITE_URL}/faq) has the full list) and surface them on a single mobile-friendly page so locals and visitors can see what's on today. Built and maintained by an independent Singapore-based team.

## What we do

- Aggregate factual event metadata (title, date, venue, short description)
- Always link back to the original source for tickets and full details
- Display events with attribution to the originating site
- Refresh event data once a day

## What we don't do

- We don't sell tickets or take payments
- We don't republish full descriptions verbatim
- We don't host or rehost source images
- We don't bypass authentication, rate limits, or anti-bot measures
- We don't collect personal data beyond standard analytics

## Common questions

How we collect data, takedown / cease-and-desist procedure, partnership inquiries, and the full list of data sources are covered in the [FAQ](${SITE_URL}/faq).

## Get in touch

For data source / takedown requests, partnerships, or press, use the [contact page](${SITE_URL}/contact). We reply within 48 hours on weekdays.

Follow us on [Instagram](https://www.instagram.com/sgtodaysg/), [Facebook](https://www.facebook.com/profile.php?id=61589266501043) and [小红书](https://www.xiaohongshu.com/user/profile/6990235d000000002101375b) for weekly highlights and weekend picks.
`;
}

export function renderFaqMarkdown(): string {
  const lines: string[] = [
    "# Frequently asked questions",
    "",
    `Public FAQ for [SG Today](${SITE_URL}). Each item is anchor-linkable — e.g. [\`/faq#takedown\`](${SITE_URL}/faq#takedown).`,
    "",
  ];

  for (const section of FAQ_SECTIONS) {
    lines.push(`## ${section.title}`);
    if (section.description) {
      lines.push("");
      lines.push(section.description);
    }
    lines.push("");

    for (const item of section.items) {
      lines.push(`### ${item.question}`);
      lines.push("");
      lines.push(item.plainAnswer);
      lines.push("");
      lines.push(`Anchor: [${SITE_URL}/faq#${item.id}](${SITE_URL}/faq#${item.id})`);
      lines.push("");
    }
  }

  return lines.join("\n").trimEnd() + "\n";
}

export function renderContactMarkdown(): string {
  const lines: string[] = [
    "# Contact",
    "",
    `Reach SG Today via [the contact form](${SITE_URL}/contact) or by emailing [ops@sgtoday.sg](mailto:ops@sgtoday.sg). We reply within 48 hours on weekdays.`,
    "",
    "## Pick the right category",
    "",
    "The form supports the following issue categories — picking the right one helps us route your message faster:",
    "",
  ];

  for (const cat of ISSUE_CATEGORIES) {
    lines.push(
      `- **${cat.label}** — preselect via [\`/contact?category=${cat.value}\`](${SITE_URL}/contact?category=${cat.value})`,
    );
  }

  lines.push("");
  lines.push("## Direct email");
  lines.push("");
  lines.push(
    "For formal legal notices, urgent takedown requests, or anything that doesn't fit a form category, email [ops@sgtoday.sg](mailto:ops@sgtoday.sg) directly.",
  );
  lines.push("");
  lines.push("## Response time");
  lines.push("");
  lines.push(
    "We aim to respond within **48 hours on weekdays**. Data-source / takedown requests are reviewed on the same SLA — see [the FAQ entry](" +
      SITE_URL +
      "/faq#takedown) for what we'll do once we receive one.",
  );

  return lines.join("\n") + "\n";
}

export function renderPrivacyMarkdown(): string {
  return `# Privacy

SG Today is a non-commercial events aggregator. We keep data collection to the minimum needed to run the site and reply to your messages.

## What we collect

We use Google Analytics (GA4) to understand anonymised site usage — pages viewed, approximate region, device type. GA4 sets \`_ga\` and \`_ga_*\` cookies in your browser. We don't collect any personal information beyond what you choose to submit through the contact or feedback forms.

We also use Cloudflare Web Analytics to measure page views and page speed. It doesn't set cookies or track you across sites, and it isn't loaded for visitors in the European Union.

The footer shows a "Listed on NewName.ai" badge. The badge image is loaded from newname.ai, so like any image from another site, your browser sends NewName.ai your IP address and the address of the page you're on. We don't send them anything else.

Even before you accept the cookie notice, anonymised pings without cookies are sent so we can measure how many people see this site (Consent Mode v2 default).

## Cookies

- \`_ga\` / \`_ga_*\` — Google Analytics, used to distinguish anonymous visitors. Retained by Google for around 13 months.

## Forms

When you fill in the contact or feedback forms, the email, optional name, and message are stored only so we can deliver the email to our inbox and reply. We don't use form submissions for marketing and don't share them with third parties.

## Your rights (PDPA)

Under Singapore PDPA, you can ask us to access, correct, or delete any personal data you've submitted. Email [ops@sgtoday.sg](mailto:ops@sgtoday.sg) and we'll action the request within a reasonable time.

## Manage cookies

If you've previously dismissed the cookie notice, you can reset that choice on the [HTML privacy page](${SITE_URL}/privacy) (look for the "Manage cookies" button). Resetting clears the cookie-notice dismissal stored on this device and tells GA4 to stop using analytics cookies.

## Updates

If anything material changes we'll revise this page — fetch [${SITE_URL}/privacy](${SITE_URL}/privacy) for the current version.
`;
}
