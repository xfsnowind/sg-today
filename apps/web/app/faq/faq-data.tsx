/**
 * FAQ content for /faq.
 *
 * Sections are grouped by audience (visitors / publishers / partners) so
 * each reader can scan only the questions relevant to them. Item ids double
 * as URL anchors (e.g. /faq#takedown) so external sites can deep-link.
 */

import Link from "next/link";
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
    title: "For visitors",
    description: "Using SG Today to discover events.",
    items: [
      {
        id: "what-is-sg-today",
        question: "What is SG Today?",
        answer: (
          <p>
            SG Today is a non-commercial public-interest event aggregator for Singapore. We collect
            publicly listed events from official venues, ticketing platforms, and statutory boards,
            and present them on a single mobile-friendly page so locals and visitors can discover
            what is happening today. See{" "}
            <Link href="/about" className="underline">
              About
            </Link>{" "}
            for our mission.
          </p>
        ),
        plainAnswer:
          "SG Today is a non-commercial public-interest event aggregator for Singapore. We collect publicly listed events from official venues, ticketing platforms, and statutory boards, and present them on a single mobile-friendly page so locals and visitors can discover what is happening today.",
      },
      {
        id: "how-often-updated",
        question: "How often is event data updated?",
        answer: (
          <p>
            Most fast-changing sources (Eventbrite, SISTIC, OnePA) refresh every six hours.
            Slower-changing venue and museum sources refresh once daily, around 03:00 SGT. Each
            event card links back to the original source for the most current details.
          </p>
        ),
        plainAnswer:
          "Most fast-changing sources like Eventbrite, SISTIC, and OnePA refresh every six hours. Slower-changing venue and museum sources refresh once daily, around 03:00 SGT. Each event card links back to the original source for the most current details.",
      },
      {
        id: "events-verified",
        question: "Are listed events verified?",
        answer: (
          <p>
            We display events as published by their source venues. We do not independently verify
            dates or availability — please check the source page (linked from each card) before you
            travel. If you spot an error, tap the flag icon on any event card to report it.
          </p>
        ),
        plainAnswer:
          "We display events as published by their source venues and do not independently verify dates or availability. Please check the source page linked from each card before you travel, and tap the flag icon on any event card to report errors.",
      },
      {
        id: "missing-event",
        question: "Why is my favourite event missing?",
        answer: (
          <p>
            We may not yet scrape that source, or the event may not be listed on a public calendar.
            Tell us what we are missing on the <ContactLink>contact page</ContactLink> and we will
            look into adding the source.
          </p>
        ),
        plainAnswer:
          "We may not yet scrape that source, or the event may not be listed on a public calendar. Tell us what is missing via /contact and we will look into adding the source.",
      },
      {
        id: "submit-event",
        question: "Can I submit my own event?",
        answer: (
          <p>
            Not directly today — every event we display comes from a source we scrape. The best path
            is to list your event on Eventbrite or SISTIC; we will pick it up automatically on the
            next scrape. Reach out via <ContactLink>contact</ContactLink> if your venue does not use
            a supported platform.
          </p>
        ),
        plainAnswer:
          "Not directly today, since every event we display comes from a source we scrape. The best path is to list your event on Eventbrite or SISTIC and we will pick it up automatically on the next scrape. Reach out via /contact if your venue does not use a supported platform.",
      },
      {
        id: "is-it-free",
        question: "Is SG Today free? Do you sell tickets?",
        answer: (
          <p>
            SG Today is free to use. We do not sell tickets and never take a payment — every ticket
            link sends you to the original source (Eventbrite, SISTIC, the venue) where the actual
            purchase happens.
          </p>
        ),
        plainAnswer:
          "SG Today is free to use. We do not sell tickets and never take a payment — every ticket link sends you to the original source such as Eventbrite, SISTIC, or the venue, where the actual purchase happens.",
      },
      {
        id: "follow-us",
        question: "Where can I follow SG Today on social media?",
        answer: (
          <p>
            Follow us on{" "}
            <ExtLink href="https://www.instagram.com/sgtoday.sg">Instagram (@sgtoday.sg)</ExtLink>{" "}
            for English weekly highlights, and on{" "}
            <ExtLink href="https://www.xiaohongshu.com/user/profile/6990235d000000002101375b">
              小红书
            </ExtLink>{" "}
            for Chinese-language weekend picks. Both feeds are curated from the same daily-fresh
            source data you see on the homepage.
          </p>
        ),
        plainAnswer:
          "Follow SG Today on Instagram at instagram.com/sgtoday.sg for English weekly highlights, and on 小红书 (Xiaohongshu) at xiaohongshu.com/user/profile/6990235d000000002101375b for Chinese-language weekend picks. Both feeds are curated from the same daily-fresh source data you see on the homepage.",
      },
    ],
  },
  {
    id: "publishers",
    title: "For venues, organisers and publishers",
    description: "Run a venue or event source? Read this section for how we handle your content.",
    items: [
      {
        id: "how-data-collected",
        question: "How do you collect events from my site?",
        answer: (
          <p>
            We follow each source&apos;s <code className="text-xs">robots.txt</code>, identify our
            scraper with a real <code className="text-xs">User-Agent</code> string (
            <code className="text-xs">SGToday/1.0 (+https://sgtoday.sg/about; ops@sgtoday.sg)</code>
            ), rate-limit conservatively, and only retain factual metadata (title, date, venue,
            short description). Original images stay on your CDN — we link to them, we do not
            rehost. Each event card links back to your page for tickets and full details.
          </p>
        ),
        plainAnswer:
          "We follow each source's robots.txt, identify our scraper with a real User-Agent string (SGToday/1.0 +https://sgtoday.sg/about; ops@sgtoday.sg), rate-limit conservatively, and only retain factual metadata like title, date, venue, and a short description. Original images stay on your CDN — we link to them rather than rehost — and each event card links back to your page for tickets and full details.",
      },
      {
        id: "do-you-respect-robots",
        question: "Do you respect robots.txt?",
        answer: (
          <p>
            Yes. If a path is <code className="text-xs">Disallow</code>-ed for our user agent we do
            not fetch it. We also honour <code className="text-xs">Crawl-delay</code> when present
            and apply additional polite throttling on top. Where a sitemap is publicly advertised we
            prefer it over scraping HTML, since sitemaps are an explicit signal that the operator
            intends those URLs to be discovered.
          </p>
        ),
        plainAnswer:
          "Yes. If a path is Disallow-ed for our user agent we do not fetch it, and we honour Crawl-delay when present plus additional polite throttling. Where a sitemap is publicly advertised we prefer it over scraping HTML, since sitemaps are an explicit signal that the operator intends those URLs to be discovered.",
      },
      {
        id: "takedown",
        question: "How do I request my events be removed (takedown / cease-and-desist)?",
        answer: (
          <p>
            Use our{" "}
            <ContactLink category="data-source">
              contact form with the &quot;Data source / takedown&quot; option
            </ContactLink>{" "}
            and tell us the URL or event titles in question. We review takedown and data-source
            requests within <strong>48 hours</strong>. We will stop scraping the source and remove
            existing entries unless you ask us only to remove specific items. For formal legal
            notices, email <ExtLink href="mailto:ops@sgtoday.sg">ops@sgtoday.sg</ExtLink> directly.
          </p>
        ),
        plainAnswer:
          'Use our contact form at /contact with the "Data source / takedown" option and tell us the URL or event titles in question. We review takedown and data-source requests within 48 hours and will stop scraping the source and remove existing entries unless you ask us only to remove specific items. For formal legal notices, email ops@sgtoday.sg directly.',
      },
      {
        id: "do-we-help-traffic",
        question: "Does SG Today drive traffic back to my site?",
        answer: (
          <p>
            Yes — every event card is a deep-link to your event detail page (no{" "}
            <code className="text-xs">rel=&quot;nofollow&quot;</code>). The link is the
            call-to-action for ticket purchase, RSVP, or full description. Our purpose is discovery;
            the transaction stays with you.
          </p>
        ),
        plainAnswer:
          'Yes. Every event card is a deep-link to your event detail page with no rel="nofollow". The link is the call-to-action for ticket purchase, RSVP, or full description — our purpose is discovery and the transaction stays with you.',
      },
      {
        id: "what-data-stored",
        question: "What data do you actually store?",
        answer: (
          <p>
            For each event: title, start/end time, venue, a short paraphrased description (≤500
            characters), an image URL hot-linked to your CDN, and a deep link back to your page. We
            do not store full body text, full-resolution images, organiser personal contact info, or
            attendee data.
          </p>
        ),
        plainAnswer:
          "For each event we store the title, start/end time, venue, a short paraphrased description (≤500 characters), an image URL hot-linked to your CDN, and a deep link back to your page. We do not store full body text, full-resolution images, organiser personal contact info, or attendee data.",
      },
      {
        id: "is-it-legal-singapore",
        question: "Is this lawful under Singapore law?",
        answer: (
          <p>
            We have published an internal compliance audit covering the Personal Data Protection Act
            2012, the Computer Misuse Act 1993, and the Copyright Act 2021, including per-source ToS
            analysis and a documented good-faith posture (identifying User-Agent, robots.txt
            compliance, attribution, takedown SLA). If your legal team would like to review our
            posture together, contact us via the{" "}
            <ContactLink category="data-source">contact form</ContactLink>.
          </p>
        ),
        plainAnswer:
          "We maintain an internal compliance audit covering the Personal Data Protection Act 2012, the Computer Misuse Act 1993, and the Copyright Act 2021, including per-source ToS analysis and a documented good-faith posture (identifying User-Agent, robots.txt compliance, attribution, 48-hour takedown SLA). If your legal team would like to review our posture together, contact us via /contact.",
      },
    ],
  },
  {
    id: "partners",
    title: "For partners and press",
    description: "Data licensing, partnerships, press inquiries.",
    items: [
      {
        id: "data-licensing",
        question: "Can we discuss a data-licensing partnership?",
        answer: (
          <p>
            Yes — particularly welcome from ticketing platforms and tourism boards. Please reach out
            via the{" "}
            <ContactLink category="partnership">
              contact form with the &quot;Partnership&quot; option
            </ContactLink>{" "}
            and we will follow up.
          </p>
        ),
        plainAnswer:
          'Yes — particularly welcome from ticketing platforms and tourism boards. Please reach out via the contact form at /contact with the "Partnership" option and we will follow up.',
      },
      {
        id: "press",
        question: "I'm a journalist — who do I contact?",
        answer: (
          <p>
            Use the{" "}
            <ContactLink category="press">
              contact form with the &quot;Press inquiry&quot; option
            </ContactLink>{" "}
            or email <ExtLink href="mailto:ops@sgtoday.sg">ops@sgtoday.sg</ExtLink>. We reply within
            48 hours on weekdays.
          </p>
        ),
        plainAnswer:
          'Use the contact form at /contact with the "Press inquiry" option, or email ops@sgtoday.sg. We reply within 48 hours on weekdays.',
      },
      {
        id: "open-source",
        question: "Is SG Today open source?",
        answer: (
          <p>
            Source code is currently private. If you have a research or open-source use case in
            mind, get in touch.
          </p>
        ),
        plainAnswer:
          "Source code is currently private. If you have a research or open-source use case in mind, get in touch via /contact.",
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
