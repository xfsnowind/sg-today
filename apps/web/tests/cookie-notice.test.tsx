import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: (ns: string) => (key: string) => {
    const flat: Record<string, Record<string, string>> = {
      cookie: {
        ariaLabel: "Cookie notice",
        messagePre: "We use cookies for analytics — no ads, no third-party tracking. Details in",
        privacyLink: "Privacy",
        messagePost: ".",
        accept: "Got it",
      },
    };
    return flat[ns]?.[key] ?? key;
  },
}));

vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/",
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

import { CookieNotice } from "@/components/cookie-notice";

describe("CookieNotice", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders the updated copy: 'cookies for analytics — no ads, no third-party tracking'", async () => {
    render(<CookieNotice />);
    await screen.findByRole("region", { name: /cookie notice/i });
    const text = document.body.textContent ?? "";
    // #149: previous wording said "anonymous analytics"; we now say "analytics"
    expect(text).toMatch(/cookies for analytics — no ads, no third-party tracking/);
    expect(text).not.toMatch(/anonymous analytics/);
  });

  it("calls gtag('consent','update', granted) on dismiss and stores the dismissal", async () => {
    const gtagSpy = vi.fn();
    (window as unknown as { gtag?: unknown }).gtag = gtagSpy;

    render(<CookieNotice />);
    const button = await screen.findByRole("button", { name: /got it/i });
    act(() => {
      button.click();
    });

    expect(gtagSpy).toHaveBeenCalledWith("consent", "update", { analytics_storage: "granted" });
    expect(localStorage.getItem("sg-today-cookie-notice")).toBe("dismissed");
  });
});
