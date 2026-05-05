import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// Mock async Server Components to allow synchronous render in tests
vi.mock("@/components/browse-all-nav", () => ({
  BrowseAllNav: () => <nav aria-label="Browse all" />,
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
        rss: "RSS",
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

describe("/about page", () => {
  it("renders the page heading", () => {
    render(<AboutPage />);
    expect(
      screen.getByRole("heading", { name: /about sg today|about/i, level: 1 }),
    ).toBeInTheDocument();
  });

  it("declares non-commercial / aggregator mission", () => {
    render(<AboutPage />);
    const text = document.body.textContent ?? "";
    expect(text.toLowerCase()).toMatch(/non-commercial|aggregat|public interest/);
  });

  it("names a few representative data sources (full list lives in /faq)", () => {
    render(<AboutPage />);
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/Eventbrite/);
    expect(text).toMatch(/SISTIC/i);
    expect(text).toMatch(/National Gallery/i);
  });

  it("links to /faq for detailed questions", () => {
    render(<AboutPage />);
    const links = Array.from(document.querySelectorAll("a"));
    const faqLink = links.find((a) => a.getAttribute("href") === "/faq");
    expect(faqLink).toBeDefined();
  });

  it("links to /contact for direct outreach", () => {
    render(<AboutPage />);
    const links = Array.from(document.querySelectorAll("a"));
    const contactLink = links.find((a) => a.getAttribute("href") === "/contact");
    expect(contactLink).toBeDefined();
  });

  it("mentions attribution / linking back to source", () => {
    render(<AboutPage />);
    const text = document.body.textContent ?? "";
    expect(text.toLowerCase()).toMatch(/attribut|link.*source|source.*link/);
  });
});
