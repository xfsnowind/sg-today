import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { HeroSummary, formatRefreshedAgo } from "@/components/hero-summary";

// Tests for the #108-MIN inline freshness tail and the #102 data-speakable
// attribute on the citation paragraph. Kept in a dedicated file so the
// existing home-page.test.tsx HeroSummary block (which intentionally passes
// no `lastRefreshedISO`) can stay untouched.

// The real <HeroSummary>, translating the shipped "hero" copy.
vi.mock("next-intl", () => import("../helpers/intl").then((m) => m.nextIntl("en")));

const FAKE_NOW = new Date("2026-04-15T06:00:00Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FAKE_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("formatRefreshedAgo", () => {
  it("returns null when the timestamp is missing", () => {
    expect(formatRefreshedAgo(null)).toBeNull();
    expect(formatRefreshedAgo(undefined)).toBeNull();
    expect(formatRefreshedAgo("")).toBeNull();
  });

  it("returns null on unparseable timestamps", () => {
    expect(formatRefreshedAgo("not-a-date")).toBeNull();
  });

  it("returns null for future timestamps so we never render a negative tail", () => {
    const future = new Date(FAKE_NOW.getTime() + 5 * 60_000).toISOString();
    expect(formatRefreshedAgo(future)).toBeNull();
  });

  it("buckets sub-minute deltas as 'just now'", () => {
    const t = new Date(FAKE_NOW.getTime() - 30_000).toISOString();
    expect(formatRefreshedAgo(t)).toBe("just now");
  });

  it("buckets minute deltas as 'Nm ago'", () => {
    const t = new Date(FAKE_NOW.getTime() - 17 * 60_000).toISOString();
    expect(formatRefreshedAgo(t)).toBe("17m ago");
  });

  it("buckets hour deltas as 'Nh ago'", () => {
    const t = new Date(FAKE_NOW.getTime() - 3 * 3600_000 - 12 * 60_000).toISOString();
    expect(formatRefreshedAgo(t)).toBe("3h ago");
  });

  it("buckets day deltas as 'Nd ago'", () => {
    const t = new Date(FAKE_NOW.getTime() - 2 * 86_400_000).toISOString();
    expect(formatRefreshedAgo(t)).toBe("2d ago");
  });

  // The hero passes the render clock (lib/render-clock.tsx): on a prerendered
  // page "Updated 5m ago" was computed at build time, and the hydrating render
  // must say the same or React discards the server tree.
  it("measures the delta from the caller's clock when given one", () => {
    const t = new Date(FAKE_NOW.getTime() - 5 * 60_000).toISOString();
    const builtAt = FAKE_NOW.getTime() - 4.5 * 60_000; // 30s after the run
    expect(formatRefreshedAgo(t, builtAt)).toBe("just now");
  });
});

// The H1's text as a reader gets it: the heading, then the stat tail
// ("42 events · Updated 12m ago") that sits on its last line.
function heading(): string | null {
  return screen.getByRole("heading", { level: 1 }).textContent;
}

describe("<HeroSummary> freshness tail (#108-MIN)", () => {
  it("renders an inline 'Updated NNm ago' next to the events count when lastRefreshedISO is recent", () => {
    const ts = new Date(FAKE_NOW.getTime() - 12 * 60_000).toISOString();
    render(
      <HeroSummary
        events={[]}
        totalCount={42}
        variant="home"
        dateLabel="today"
        lastRefreshedISO={ts}
      />,
    );
    // Lives inline in the H1's stat tail, not in a new lede paragraph.
    expect(heading()).toBe("Things to do in Singapore today42 events · Updated 12m ago");
  });

  it("hides the freshness tail entirely when lastRefreshedISO is null", () => {
    render(
      <HeroSummary
        events={[]}
        totalCount={42}
        variant="home"
        dateLabel="today"
        lastRefreshedISO={null}
      />,
    );
    expect(heading()).toBe("Things to do in Singapore today42 events");
  });

  it("hides the freshness tail when lastRefreshedISO is unparseable", () => {
    render(
      <HeroSummary
        events={[]}
        totalCount={42}
        variant="home"
        dateLabel="today"
        lastRefreshedISO="not-a-date"
      />,
    );
    expect(heading()).toBe("Things to do in Singapore today42 events");
  });

  it("hides the freshness tail when totalCount is 0 (no stat row to attach to)", () => {
    const ts = new Date(FAKE_NOW.getTime() - 12 * 60_000).toISOString();
    render(
      <HeroSummary
        events={[]}
        totalCount={0}
        variant="home"
        dateLabel="today"
        lastRefreshedISO={ts}
      />,
    );
    expect(heading()).toBe("Things to do in Singapore today");
    expect(screen.getByText("No events today — try a different date.")).toBeInTheDocument();
  });
});

describe("<HeroSummary> data-speakable citation (#102)", () => {
  // `p[data-speakable]` is the selector the page's SpeakableSpecification
  // names (components/json-ld.tsx), so it must hold the citation sentence.
  it("flags the citation paragraph with data-speakable for SpeakableSpecification", () => {
    const { container } = render(
      <HeroSummary events={[]} totalCount={5} variant="home" dateLabel="today" />,
    );
    expect(container.querySelector("p[data-speakable]")?.textContent).toBe(
      "5 things to do in Singapore today, refreshed daily from 20+ official sources.",
    );
  });
});
