import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";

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
      browseAll: {
        ariaLabel: "Browse all",
        heading: "Browse all events",
        byDate: "By date",
        byCategory: "By category (today)",
        today: "Today",
        tomorrow: "Tomorrow",
        thisWeekend: "This Weekend",
        thisWeek: "This Week",
        nextWeek: "Next Week",
        music: "Music & Nightlife",
        arts: "Arts & Culture",
        food: "Food & Drink",
        sports: "Sports & Fitness",
        family: "Family & Kids",
        workshops: "Workshops & Classes",
      },
    };
    if (key === "savedAria" && params)
      return `${params.count} saved event${Number(params.count) === 1 ? "" : "s"}`;
    if (key === "copyright" && params) return `© ${params.year} SG Today`;
    return flat[ns]?.[key] ?? key;
  },
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/privacy",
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

import PrivacyPage from "@/app/[locale]/privacy/page";

describe("/privacy page", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders the page heading", () => {
    render(<PrivacyPage />);
    expect(screen.getByRole("heading", { name: /^privacy$/i, level: 1 })).toBeInTheDocument();
  });

  it("mounts <BrowseAllNav /> for internal-link equity (#106)", () => {
    render(<PrivacyPage />);
    expect(screen.getByRole("navigation", { name: /browse all/i })).toBeInTheDocument();
  });

  it("discloses pre-dismiss cookieless pings under Consent Mode v2 (#151)", () => {
    render(<PrivacyPage />);
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/before you accept the cookie notice/i);
    expect(text).toMatch(/consent mode v2/i);
  });

  it("renders a 'Reset cookie preferences' button (#150)", () => {
    render(<PrivacyPage />);
    expect(screen.getByRole("button", { name: /reset cookie preferences/i })).toBeInTheDocument();
  });

  it("clears the cookie-notice key and downgrades GA4 consent to 'denied' on click (#150)", () => {
    const gtagSpy = vi.fn();
    (window as unknown as { gtag?: unknown }).gtag = gtagSpy;
    localStorage.setItem("sg-today-cookie-notice", "dismissed");

    render(<PrivacyPage />);
    const button = screen.getByRole("button", { name: /reset cookie preferences/i });
    act(() => {
      button.click();
    });

    expect(localStorage.getItem("sg-today-cookie-notice")).toBeNull();
    expect(gtagSpy).toHaveBeenCalledWith("consent", "update", { analytics_storage: "denied" });
  });
});
