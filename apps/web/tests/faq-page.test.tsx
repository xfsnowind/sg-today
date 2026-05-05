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
  usePathname: () => "/faq",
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

import FaqPage from "@/app/[locale]/faq/page";

describe("/faq page", () => {
  it("renders the page heading", () => {
    render(<FaqPage />);
    expect(
      screen.getByRole("heading", { level: 1, name: /faq|frequently asked/i }),
    ).toBeInTheDocument();
  });

  it("renders three audience-based section headings", () => {
    render(<FaqPage />);
    // Each section should be an h2 (or labelled in a way users can identify)
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/visitor/i);
    expect(text).toMatch(/publisher|venue|organi[sz]er/i);
    expect(text).toMatch(/partner|press/i);
  });

  it("renders questions as expandable details elements (no JS required)", () => {
    render(<FaqPage />);
    const detailsElements = document.querySelectorAll("details");
    expect(detailsElements.length).toBeGreaterThanOrEqual(9); // 3 sections × 3+ items
  });

  it("renders a takedown question linking to the contact page with category preselected", () => {
    render(<FaqPage />);
    const links = Array.from(document.querySelectorAll("a"));
    const takedownLink = links.find((a) =>
      a.getAttribute("href")?.includes("category=data-source"),
    );
    expect(takedownLink).toBeDefined();
    expect(takedownLink!.getAttribute("href")).toMatch(/category=data-source/);
  });

  it("links back to /about for mission context", () => {
    render(<FaqPage />);
    const links = Array.from(document.querySelectorAll("a"));
    const aboutLink = links.find((a) => a.getAttribute("href") === "/about");
    expect(aboutLink).toBeDefined();
  });

  it("each FAQ item has a stable anchor id for direct linking", () => {
    render(<FaqPage />);
    const detailsElements = document.querySelectorAll("details[id]");
    expect(detailsElements.length).toBeGreaterThanOrEqual(9);
    for (const el of Array.from(detailsElements)) {
      expect(el.id).toMatch(/^[a-z0-9-]+$/);
    }
  });
});
