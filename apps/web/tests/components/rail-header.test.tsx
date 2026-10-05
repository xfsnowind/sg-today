import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/i18n/navigation", () => ({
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

import { RailHeader } from "@/components/rail-header";

function renderHeader(onSeeAllClick = vi.fn()) {
  render(
    <RailHeader
      icon="🎤"
      title="Concerts & Live Music"
      countLabel="227 upcoming"
      href="/concerts"
      seeAllLabel="See all 227 →"
      onSeeAllClick={onSeeAllClick}
    />,
  );
  return onSeeAllClick;
}

describe("<RailHeader />", () => {
  it("renders the title as an h2 whose accessible name excludes the icon", () => {
    renderHeader();
    expect(
      screen.getByRole("heading", { level: 2, name: "Concerts & Live Music" }),
    ).toBeInTheDocument();
  });

  it("renders the count and a see-all link to the full page", () => {
    renderHeader();
    expect(screen.getByText("227 upcoming")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /See all 227/ })).toHaveAttribute("href", "/concerts");
  });

  it("fires the see-all callback on click", () => {
    const onClick = renderHeader();
    screen.getByRole("link", { name: /See all 227/ }).click();
    expect(onClick).toHaveBeenCalledOnce();
  });

  // The rail headers were text-base / text-xs while the time-section
  // headers below them are text-2xl / text-3xl, so the rails read as
  // captions rather than sections. Pin the step below the time sections.
  it("sizes the title one step below the time-section headers", () => {
    renderHeader();
    const h2 = screen.getByRole("heading", { level: 2 });
    expect(h2.className).toContain("text-xl");
    expect(h2.className).toContain("sm:text-2xl");
    expect(h2.className).toContain("font-extrabold");
  });

  it("gives the see-all link readable text and a real tap target", () => {
    renderHeader();
    const link = screen.getByRole("link", { name: /See all 227/ });
    expect(link.className).toContain("text-sm");
    expect(link.className).not.toContain("text-xs");
    expect(link.className).toContain("min-h-9");
  });
});
