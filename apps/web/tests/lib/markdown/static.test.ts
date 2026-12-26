import { describe, it, expect, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: vi.fn() }),
  Link: "a",
}));

import {
  renderAboutMarkdown,
  renderFaqMarkdown,
  renderContactMarkdown,
  renderPrivacyMarkdown,
} from "@/lib/markdown/static";
import { FAQ_SECTIONS } from "@/app/[locale]/faq/faq-data.en";
import { ISSUE_CATEGORIES } from "@/app/[locale]/contact/issue-categories";

describe("renderAboutMarkdown", () => {
  it("starts with an H1 about the site", () => {
    const md = renderAboutMarkdown();
    expect(md.split("\n")[0]).toMatch(/^# About SG Today/);
  });

  it("describes mission and key principles", () => {
    const md = renderAboutMarkdown();
    expect(md.toLowerCase()).toContain("non-commercial");
    expect(md.toLowerCase()).toContain("eventbrite");
    expect(md).toContain("sgtoday.sg/faq");
    expect(md).toContain("sgtoday.sg/contact");
  });

  it("names the number of sources and how often they are read", () => {
    const md = renderAboutMarkdown();
    expect(md).toContain("15 sources");
    expect(md).toContain("once a day");
  });

  it("mentions the no-tickets-sold policy", () => {
    const md = renderAboutMarkdown();
    expect(md.toLowerCase()).toContain("don't sell tickets");
  });
});

describe("renderFaqMarkdown", () => {
  it("starts with an H1 + contains every section title as H2", () => {
    const md = renderFaqMarkdown();
    expect(md.split("\n")[0]).toMatch(/^# Frequently asked questions/i);
    for (const section of FAQ_SECTIONS) {
      expect(md).toContain(`## ${section.title}`);
    }
  });

  it("renders every FAQ item's question and plain answer", () => {
    const md = renderFaqMarkdown();
    for (const section of FAQ_SECTIONS) {
      for (const item of section.items) {
        expect(md).toContain(`### ${item.question}`);
        // First sentence of plainAnswer should appear verbatim
        const firstSentence = item.plainAnswer.split(". ")[0];
        expect(md).toContain(firstSentence);
      }
    }
  });

  it("emits anchor-friendly links to each item id", () => {
    const md = renderFaqMarkdown();
    expect(md).toContain("https://sgtoday.sg/faq#takedown");
    expect(md).toContain("https://sgtoday.sg/faq#how-often-updated");
  });
});

describe("renderContactMarkdown", () => {
  it("starts with an H1 and includes the ops email", () => {
    const md = renderContactMarkdown();
    expect(md.split("\n")[0]).toMatch(/^# Contact/);
    expect(md).toContain("ops@sgtoday.sg");
    expect(md).toContain("mailto:ops@sgtoday.sg");
  });

  it("lists every issue category as a bullet", () => {
    const md = renderContactMarkdown();
    for (const cat of ISSUE_CATEGORIES) {
      expect(md).toContain(cat.label);
    }
  });

  it("includes a deep-link template that preselects a category", () => {
    const md = renderContactMarkdown();
    expect(md).toMatch(/\?category=/);
    expect(md).toContain("data-source");
  });
});

describe("renderPrivacyMarkdown", () => {
  it("starts with an H1 and covers GA4, cookies, forms, PDPA", () => {
    const md = renderPrivacyMarkdown();
    expect(md.split("\n")[0]).toMatch(/^# Privacy/);
    expect(md).toContain("Google Analytics");
    expect(md).toMatch(/_ga/);
    expect(md).toContain("PDPA");
    expect(md).toContain("ops@sgtoday.sg");
  });

  it("discloses Cloudflare Web Analytics: cookieless, EU excluded", () => {
    const md = renderPrivacyMarkdown();
    expect(md).toContain("Cloudflare Web Analytics");
    expect(md).toMatch(/doesn't set cookies/);
    expect(md).toMatch(/European Union/);
  });

  it("discloses the NewName.ai footer badge image request", () => {
    const md = renderPrivacyMarkdown();
    expect(md).toContain("NewName.ai");
    expect(md).toMatch(/IP address/);
  });
});
