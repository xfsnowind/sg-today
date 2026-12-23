import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

// The nav hides its "Concerts" / "Exhibitions" link on that page. On a
// PRERENDERED English page, next/navigation's usePathname() is the internal
// route during the build ("/en/concerts") but the visitor's URL in the browser
// ("/concerts" — English has no prefix, the middleware rewrites). Deciding on
// the raw pathname rendered the link into the HTML and hid it on hydration —
// React #418 on /concerts and /exhibitions, English only, on 2026-12-02. The
// locale-stripped pathname from @/i18n/navigation is "/concerts" in both.

let rawPathname = "/";
let localePathname = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => rawPathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => localePathname,
  useRouter: () => ({ replace: vi.fn() }),
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
vi.mock("@/components/search-bar", () => ({ SearchBar: () => null }));
vi.mock("@/components/locale-switcher", () => ({ LocaleSwitcher: () => null }));

import { Nav } from "@/components/nav";

const navLink = (href: string) =>
  screen.queryAllByRole("link").find((a) => a.getAttribute("href") === href) ?? null;

describe("<Nav> current-page links on a prerendered page", () => {
  beforeEach(() => {
    rawPathname = "/";
    localePathname = "/";
  });

  it.each([
    ["/en/concerts", "/concerts"],
    ["/en/exhibitions", "/exhibitions"],
    ["/zh/concerts", "/concerts"],
  ])("hides its own link when the build renders %s", (raw, page) => {
    rawPathname = raw; // what usePathname() says while prerendering
    localePathname = page;
    render(<Nav />);
    expect(navLink(page)).toBeNull();
  });

  it("keeps the other section's link", () => {
    rawPathname = "/en/concerts";
    localePathname = "/concerts";
    render(<Nav />);
    expect(navLink("/exhibitions")).not.toBeNull();
  });

  // It rendered nothing there while it sat in the root layout, above the admin
  // pages (#30). Now only the 404 page can put it on an /admin path, and that
  // page's HTML is built once for every unknown path (not-found-page.test.tsx).
  it("renders on an unknown /admin path too", () => {
    rawPathname = "/admin/typo";
    localePathname = "/admin/typo";
    render(<Nav />);
    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });
});
