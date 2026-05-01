import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { HeroSummary, formatRefreshedAgo } from "@/components/hero-summary";

// Tests for the #108-MIN inline freshness tail and the #102 data-speakable
// attribute on the citation paragraph. Kept in a dedicated file so the
// existing home-page.test.tsx HeroSummary block (which intentionally passes
// no `lastRefreshedISO`) can stay untouched.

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
});

describe("<HeroSummary> freshness tail (#108-MIN)", () => {
  it("renders an inline 'Updated NNm ago' next to the events count when lastRefreshedISO is recent", () => {
    const t = new Date(FAKE_NOW.getTime() - 12 * 60_000).toISOString();
    render(
      <HeroSummary
        events={[]}
        totalCount={42}
        variant="home"
        dateLabel="today"
        lastRefreshedISO={t}
      />,
    );
    expect(screen.getByText(/Updated 12m ago/)).toBeInTheDocument();
    // Lives inline in the H1's stat tail, not in a new lede paragraph.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Updated 12m ago");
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
    expect(screen.queryByText(/Updated/)).not.toBeInTheDocument();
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
    expect(screen.queryByText(/Updated/)).not.toBeInTheDocument();
  });

  it("hides the freshness tail when totalCount is 0 (no stat row to attach to)", () => {
    const t = new Date(FAKE_NOW.getTime() - 12 * 60_000).toISOString();
    render(
      <HeroSummary
        events={[]}
        totalCount={0}
        variant="home"
        dateLabel="today"
        lastRefreshedISO={t}
      />,
    );
    expect(screen.queryByText(/Updated/)).not.toBeInTheDocument();
  });
});

describe("<HeroSummary> data-speakable citation (#102)", () => {
  it("flags the sr-only citation paragraph with data-speakable for SpeakableSpecification", () => {
    const { container } = render(
      <HeroSummary events={[]} totalCount={5} variant="home" dateLabel="today" />,
    );
    const speakable = container.querySelector("p[data-speakable]");
    expect(speakable).not.toBeNull();
    // Same paragraph that carries the citation sentence — sr-only stays.
    expect(speakable?.className).toContain("sr-only");
  });
});
