import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import AboutPage from "@/app/[locale]/about/page";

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

  it("names a few representative data sources (full list lives in /faq)", () => {
    render(<AboutPage />);
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/Eventbrite/);
    expect(text).toMatch(/SISTIC/i);
    expect(text).toMatch(/National Gallery/i);
  });

  it("links to /faq for detailed questions", () => {
    render(<AboutPage />);
    const links = Array.from(document.querySelectorAll("a"));
    const faqLink = links.find((a) => a.getAttribute("href") === "/faq");
    expect(faqLink).toBeDefined();
  });

  it("links to /contact for direct outreach", () => {
    render(<AboutPage />);
    const links = Array.from(document.querySelectorAll("a"));
    const contactLink = links.find((a) => a.getAttribute("href") === "/contact");
    expect(contactLink).toBeDefined();
  });

  it("mentions attribution / linking back to source", () => {
    render(<AboutPage />);
    const text = document.body.textContent ?? "";
    expect(text.toLowerCase()).toMatch(/attribut|link.*source|source.*link/);
  });
});
