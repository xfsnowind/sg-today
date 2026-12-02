import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";

// Mock async Server Components to allow synchronous render in tests
vi.mock("@/components/browse-all-nav", () => ({
  BrowseAllNav: () => <nav aria-label="Browse all" />,
}));

// Mock next-intl server functions (used by async server components)
vi.mock("next-intl/server", () => ({
  getTranslations: async (_opts?: { locale?: string; namespace?: string } | string) => {
    const ns = typeof _opts === "string" ? _opts : (_opts?.namespace ?? "");
    const keys: Record<string, Record<string, string>> = {
      privacy: {
        metaTitle: "Privacy",
        metaDescription:
          "How SG Today handles analytics and form data — PDPA-compliant, no marketing emails, no third-party data sharing, anonymised GA4 only.",
        backLink: "← SG Today",
        h1: "Privacy",
        intro:
          "SG Today is a non-commercial events aggregator. We keep data collection to the minimum needed to run the site and reply to your messages. This page explains what we collect and how to reach us.",
        collectH2: "What we collect",
        collectPara:
          "We use Google Analytics (GA4) to understand anonymised site usage — pages viewed, approximate region, device type. GA4 sets ",
        collectGaCookie1: "_ga",
        collectGaMid: " and ",
        collectGaCookie2: "_ga_*",
        collectGaPost:
          " cookies in your browser. We don't collect any personal information beyond what you choose to submit through the contact or feedback forms.",
        collectCfPara:
          "We also use Cloudflare Web Analytics to measure page views and page speed. It doesn't set cookies or track you across sites, and it isn't loaded for visitors in the European Union.",
        collectBadgePara:
          "The footer shows a \"Listed on NewName.ai\" badge. The badge image is loaded from newname.ai, so like any image from another site, your browser sends NewName.ai your IP address and the address of the page you're on. We don't send them anything else.",
        collectConsentPara:
          "Even before you accept the cookie notice, anonymised pings without cookies are sent so we can measure how many people see this site (Consent Mode v2 default).",
        cookiesH2: "Cookies",
        cookiesItem:
          " — Google Analytics, used to distinguish anonymous visitors. Retained by Google for around 13 months.",
        formsH2: "Forms",
        formsPara:
          "When you fill in the contact or feedback forms, the email, optional name, and message are stored only so we can deliver the email to our inbox and reply. We don't use form submissions for marketing and don't share them with third parties.",
        rightsH2: "Your rights",
        rightsPre:
          "Under Singapore PDPA, you can ask us to access, correct, or delete any personal data you've submitted. Email ",
        rightsEmailLinkText: "ops@sgtoday.sg",
        rightsPost: " and we'll action the request within a reasonable time.",
        manageH2: "Manage cookies",
        managePara:
          "Changed your mind? Resetting clears the cookie-notice dismissal stored on this device and tells GA4 to stop using analytics cookies. The notice will reappear next time you load a page.",
        updatesH2: "Updates",
        updatesPara:
          "Last updated 2026-04-30. If anything material changes we'll revise this page — check back for the current version.",
        resetButton: "Reset cookie preferences",
        resetDone: "Done — analytics consent set to ",
        resetDoneCode: "denied",
        resetDonePost: ". Refresh the page to see the cookie notice again.",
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
      privacy: {
        resetButton: "Reset cookie preferences",
        resetDone: "Done — analytics consent set to ",
        resetDoneCode: "denied",
        resetDonePost: ". Refresh the page to see the cookie notice again.",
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

// The page takes its locale from params: it is prerendered, so next-intl calls
// must name the locale (see app/[locale]/layout.tsx).
const EN_PARAMS = { params: Promise.resolve({ locale: "en" as const }) };

describe("/privacy page", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders the page heading", async () => {
    render(await PrivacyPage(EN_PARAMS));
    expect(screen.getByRole("heading", { name: /^privacy$/i, level: 1 })).toBeInTheDocument();
  });

  it("mounts <BrowseAllNav /> for internal-link equity (#106)", async () => {
    render(await PrivacyPage(EN_PARAMS));
    expect(screen.getByRole("navigation", { name: /browse all/i })).toBeInTheDocument();
  });

  it("discloses pre-dismiss cookieless pings under Consent Mode v2 (#151)", async () => {
    render(await PrivacyPage(EN_PARAMS));
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/before you accept the cookie notice/i);
    expect(text).toMatch(/consent mode v2/i);
  });

  it("discloses the Cloudflare Web Analytics beacon", async () => {
    render(await PrivacyPage(EN_PARAMS));
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/Cloudflare Web Analytics/);
  });

  it("discloses the NewName.ai footer badge", async () => {
    render(await PrivacyPage(EN_PARAMS));
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/footer shows a "Listed on NewName\.ai" badge/);
  });

  it("renders a 'Reset cookie preferences' button (#150)", async () => {
    render(await PrivacyPage(EN_PARAMS));
    expect(screen.getByRole("button", { name: /reset cookie preferences/i })).toBeInTheDocument();
  });

  it("clears the cookie-notice key and downgrades GA4 consent to 'denied' on click (#150)", async () => {
    const gtagSpy = vi.fn();
    (window as unknown as { gtag?: unknown }).gtag = gtagSpy;
    localStorage.setItem("sg-today-cookie-notice", "dismissed");

    render(await PrivacyPage(EN_PARAMS));
    const button = screen.getByRole("button", { name: /reset cookie preferences/i });
    act(() => {
      button.click();
    });

    expect(localStorage.getItem("sg-today-cookie-notice")).toBeNull();
    expect(gtagSpy).toHaveBeenCalledWith("consent", "update", { analytics_storage: "denied" });
  });
});
