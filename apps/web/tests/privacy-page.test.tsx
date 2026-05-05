import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";

// Mock next-intl and i18n navigation (required by LocaleSwitcher in Footer)
vi.mock("next-intl", () => ({
  useLocale: () => "en",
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
