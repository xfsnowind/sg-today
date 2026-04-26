import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import AboutPage from "@/app/about/page";

describe("/about page", () => {
  it("renders the page heading", () => {
    render(<AboutPage />);
    expect(
      screen.getByRole("heading", { name: /about sg today|about/i, level: 1 }),
    ).toBeInTheDocument();
  });

  it("declares non-commercial / aggregator mission", () => {
    render(<AboutPage />);
    const text = document.body.textContent ?? "";
    expect(text.toLowerCase()).toMatch(/non-commercial|aggregat|public interest/);
  });

  it("lists data sources", () => {
    render(<AboutPage />);
    const text = document.body.textContent ?? "";
    // At least a few representative sources should be named
    expect(text).toMatch(/Eventbrite/);
    expect(text).toMatch(/SISTIC/i);
    expect(text).toMatch(/National Gallery/i);
  });

  it("links to /contact for takedown / questions", () => {
    render(<AboutPage />);
    const link = screen.getByRole("link", { name: /contact/i }) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/contact");
  });

  it("mentions attribution / linking back to source", () => {
    render(<AboutPage />);
    const text = document.body.textContent ?? "";
    expect(text.toLowerCase()).toMatch(/attribut|link.*source|source.*link/);
  });
});
