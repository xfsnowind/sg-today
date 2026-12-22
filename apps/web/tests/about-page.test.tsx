import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// An async Server Component, which a client render cannot mount.
vi.mock("@/components/browse-all-nav", () => ({
  BrowseAllNav: () => <nav aria-label="Browse all" />,
}));

// The page and its Footer read the shipped copy in messages/en.json.
vi.mock("next-intl/server", () => import("./helpers/intl").then((m) => m.nextIntlServer()));
vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("en")));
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

// Links to `href` in the page's own copy. The footer links to /faq and
// /contact on every page, so counting it would pass with the copy's links gone.
function bodyLinks(href: string): HTMLAnchorElement[] {
  const footer = screen.getByRole("contentinfo");
  return screen
    .getAllByRole<HTMLAnchorElement>("link")
    .filter((a) => a.getAttribute("href") === href && !footer.contains(a));
}

describe("/about page", () => {
  it("renders the page heading", async () => {
    render(await AboutPage(EN_PARAMS));
    expect(screen.getByRole("heading", { name: "About SG Today", level: 1 })).toBeInTheDocument();
  });

  it("declares non-commercial / aggregator mission", async () => {
    render(await AboutPage(EN_PARAMS));
    // The lede's own phrase: "Aggregate factual event metadata" further down
    // matched a looser /aggregat/ check by itself.
    expect(screen.getByText("non-commercial events aggregator")).toBeInTheDocument();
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
    expect(bodyLinks("/faq").map((a) => a.textContent)).toEqual(["FAQ", "FAQ"]);
  });

  it("links to /contact for direct outreach", async () => {
    render(await AboutPage(EN_PARAMS));
    expect(bodyLinks("/contact").map((a) => a.textContent)).toEqual(["contact page"]);
  });

  it("mentions attribution / linking back to source", async () => {
    render(await AboutPage(EN_PARAMS));
    const text = document.body.textContent ?? "";
    expect(text.toLowerCase()).toMatch(/attribut|link.*source|source.*link/);
  });
});
