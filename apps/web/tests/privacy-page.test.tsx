import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";

// An async Server Component, which a client render cannot mount.
vi.mock("@/components/browse-all-nav", () => ({
  BrowseAllNav: () => <nav aria-label="Browse all" />,
}));

// The page, its Footer and <ManageCookies> read the shipped copy in
// messages/en.json.
vi.mock("next-intl/server", () => import("./helpers/intl").then((m) => m.nextIntlServer()));
vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("en")));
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
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done — analytics consent set to denied. Refresh the page to see the cookie notice again.",
    );
  });
});
