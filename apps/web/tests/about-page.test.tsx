import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// Mock async Server Components to allow synchronous render in tests
vi.mock("@/components/browse-all-nav", () => ({
  BrowseAllNav: () => <nav aria-label="Browse all" />,
}));

// Mock next-intl server functions (used by async server components)
vi.mock("next-intl/server", () => ({
  getTranslations: async (_opts?: { locale?: string; namespace?: string } | string) => {
    const ns = typeof _opts === "string" ? _opts : (_opts?.namespace ?? "");
    const keys: Record<string, Record<string, string>> = {
      about: {
        metaTitle: "About SG Today",
        metaDescription:
          "A non-commercial Singapore events aggregator covering Eventbrite, SISTIC, NParks, OnePA, NLB and 15+ more — refreshed every 6 hours, free to use, no tickets sold.",
        backLink: "← SG Today",
        h1: "About SG Today",
        introPre: "SG Today is a ",
        introStrong: "non-commercial events aggregator",
        introPost:
          " for Singapore. We pull public listings from official venues, ticketing platforms, and statutory boards (Eventbrite, SISTIC, National Gallery, Esplanade, OnePA, NParks and more — the ",
        introFaqLinkText: "FAQ",
        introPost2:
          " has the full list) and surface them on a single mobile-friendly page so locals and visitors can see what's on today. Built and maintained by an independent Singapore-based team.",
        whatWeDoH2: "What we do",
        doItem1: "Aggregate factual event metadata (title, date, venue, short description)",
        doItem2: "Always link back to the original source for tickets and full details",
        doItem3: "Display events with attribution to the originating site",
        doItem4: "Refresh event data every six hours",
        whatWeDontDoH2: "What we don't do",
        dontItem1: "We don't sell tickets or take payments",
        dontItem2: "We don't republish full descriptions verbatim",
        dontItem3: "We don't host or rehost source images",
        dontItem4: "We don't bypass authentication, rate limits, or anti-bot measures",
        dontItem5: "We don't collect personal data beyond standard analytics",
        questionsH2: "Common questions",
        questionsPre:
          "How we collect data, takedown / cease-and-desist procedure, partnership inquiries, and the full list of data sources are covered in the ",
        questionsFaqLinkText: "FAQ",
        questionsPost: ".",
        touchH2: "Get in touch",
        touchPre: "For data source / takedown requests, partnerships, or press, use the ",
        touchContactLinkText: "contact page",
        touchPost: ". We reply within 48 hours on weekdays.",
        socialPre: "Follow us on ",
        socialInstagramLinkText: "Instagram",
        socialMid: " and ",
        socialXhsLinkText: "小红书",
        socialPost: " for weekly highlights and weekend picks.",
      },
    };
    return (key: string) => keys[ns]?.[key] ?? key;
  },
  getLocale: async () => "en",
}));

// Mock next-intl and i18n navigation (required by LocaleSwitcher in Footer)
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (ns: string) => (key: string, params?: Record<string, unknown>) => {
    const flat: Record<string, Record<string, string>> = {
      nav: {
        mainNavAriaLabel: "Main navigation",
        exhibitions: "Exhibitions",
        feedback: "Feedback",
        savedAria: "{count} saved events",
        switchToZh: "中",
        switchToEn: "EN",
      },
      footer: {
        ariaLabel: "Footer",
        about: "About",
        privacy: "Privacy",
        faq: "FAQ",
        contact: "Contact",
        feedback: "Feedback",
        thisWeekend: "This Weekend",
        family: "Family",
        concerts: "Concerts",
        copyright: `© ${params?.year ?? new Date().getFullYear()} SG Today`,
      },
      cookie: {
        ariaLabel: "Cookie notice",
        messagePre: "We use cookies for analytics — no ads, no third-party tracking. Details in",
        privacyLink: "Privacy",
        messagePost: ".",
        accept: "Got it",
      },
      common: { backToTop: "Scroll to top", loadMore: "Show more events ↓", loading: "Loading…" },
    };
    if (key === "savedAria" && params)
      return `${params.count} saved event${Number(params.count) === 1 ? "" : "s"}`;
    if (key === "copyright" && params) return `© ${params.year} SG Today`;
    return flat[ns]?.[key] ?? key;
  },
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/about",
  useRouter: () => ({ replace: vi.fn() }),
  Link: ({
    children,
    href,
    ...rest
  }: { children: React.ReactNode; href: string } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import AboutPage from "@/app/[locale]/about/page";

// The page takes its locale from params: it is prerendered, so next-intl calls
// must name the locale (see app/[locale]/layout.tsx).
const EN_PARAMS = { params: Promise.resolve({ locale: "en" as const }) };

describe("/about page", () => {
  it("renders the page heading", async () => {
    render(await AboutPage(EN_PARAMS));
    expect(
      screen.getByRole("heading", { name: /about sg today|about/i, level: 1 }),
    ).toBeInTheDocument();
  });

  it("declares non-commercial / aggregator mission", async () => {
    render(await AboutPage(EN_PARAMS));
    const text = document.body.textContent ?? "";
    expect(text.toLowerCase()).toMatch(/non-commercial|aggregat|public interest/);
  });

  it("names a few representative data sources (full list lives in /faq)", async () => {
    render(await AboutPage(EN_PARAMS));
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/Eventbrite/);
    expect(text).toMatch(/SISTIC/i);
    expect(text).toMatch(/National Gallery/i);
  });

  it("links to /faq for detailed questions", async () => {
    render(await AboutPage(EN_PARAMS));
    const links = Array.from(document.querySelectorAll("a"));
    const faqLink = links.find((a) => a.getAttribute("href") === "/faq");
    expect(faqLink).toBeDefined();
  });

  it("links to /contact for direct outreach", async () => {
    render(await AboutPage(EN_PARAMS));
    const links = Array.from(document.querySelectorAll("a"));
    const contactLink = links.find((a) => a.getAttribute("href") === "/contact");
    expect(contactLink).toBeDefined();
  });

  it("mentions attribution / linking back to source", async () => {
    render(await AboutPage(EN_PARAMS));
    const text = document.body.textContent ?? "";
    expect(text.toLowerCase()).toMatch(/attribut|link.*source|source.*link/);
  });
});
