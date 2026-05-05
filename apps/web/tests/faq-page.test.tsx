import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// Mock next-intl and i18n navigation (required by LocaleSwitcher in Footer)
vi.mock("next-intl", () => ({
  useLocale: () => "en",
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
