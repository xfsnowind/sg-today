import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { HeroSummary } from "@/components/hero-summary";

// The real <HeroSummary>, translating the shipped "hero" copy.
// home-page.test.tsx renders it with a translator of its own.
vi.mock("next-intl", () => import("../helpers/intl").then((m) => m.nextIntl("en")));

// The H1's text as a reader gets it: the heading, then the stat tail
// ("42 events") that sits on its last line.
function heading(): string | null {
  return screen.getByRole("heading", { level: 1 }).textContent;
}

describe("<HeroSummary> stat tail", () => {
  it("ends the H1 with the number of events and nothing else (#595)", () => {
    render(<HeroSummary totalCount={42} variant="home" dateLabel="today" />);
    expect(heading()).toBe("Things to do in Singapore today42 events");
  });

  it("goes when there are no events, and a line says so", () => {
    render(<HeroSummary totalCount={0} variant="home" dateLabel="today" />);
    expect(heading()).toBe("Things to do in Singapore today");
    expect(screen.getByText("No events today — try a different date.")).toBeInTheDocument();
  });
});

describe("<HeroSummary> data-speakable citation (#102)", () => {
  // `p[data-speakable]` is the selector the page's SpeakableSpecification
  // names (components/json-ld.tsx), so it must hold the citation sentence.
  it("flags the citation paragraph with data-speakable for SpeakableSpecification", () => {
    const { container } = render(<HeroSummary totalCount={5} variant="home" dateLabel="today" />);
    expect(container.querySelector("p[data-speakable]")?.textContent).toBe(
      "5 things to do in Singapore today, refreshed daily from 15 official sources.",
    );
  });

  it("names the category and the sources on a category page", () => {
    const { container } = render(
      <HeroSummary
        totalCount={5}
        variant="date-category"
        dateLabel="today"
        categoryLabel="Music"
      />,
    );
    expect(container.querySelector("p[data-speakable]")?.textContent).toBe(
      "5 music events in Singapore today, refreshed daily from 15 official sources.",
    );
  });
});
