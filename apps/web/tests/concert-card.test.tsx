import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Event } from "@sg-today/types";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => {
    const table: Record<string, string> = {
      thisWeek: "This week",
      justOnSale: "Just on sale",
      onSale: "On sale",
      soldOut: "Sold out",
    };
    return table[key] ?? key;
  },
}));

vi.mock("next/image", () => ({
  default: ({ alt, sizes, quality }: { alt: string; sizes?: string; quality?: number }) => (
    <img alt={alt} data-sizes={sizes} data-quality={quality} />
  ),
}));

import { ConcertCard } from "@/components/concert-card";
import { CARD_IMAGE_QUALITY, CARD_IMAGE_SIZES } from "@/lib/image-variants";

const NOW = new Date("2026-09-03T12:00:00+08:00");
const DAY = 86_400_000;

function makeConcert(over: Partial<Event> = {}): Event {
  return {
    title: "Some Concert",
    // Far enough out that "this week" does not fire unless a test wants it.
    start_time: new Date(NOW.getTime() + 90 * DAY).toISOString(),
    source: "sistic",
    source_url: "https://sistic.com.sg/x",
    ticket_url: null,
    image_url: "https://example.com/a.jpg",
    on_sale_at: null,
    is_sold_out: false,
    is_sold_out_known: false,
    venue: { name: "Esplanade" },
    ...over,
  } as unknown as Event;
}

describe("<ConcertCard>", () => {
  it("fits a rail slot — it must not be a horizontal row", () => {
    // The bug this component exists to fix: EventCard is `flex` with a
    // flex-shrink-0 220px image beside its text, so it needed ~536px in a
    // 300px slot and spilled across its neighbour. A rail card is a COLUMN
    // with its own width, which is what jsdom can actually check here; the
    // pixel geometry is pinned in e2e (test13-concerts).
    const { container } = render(<ConcertCard event={makeConcert()} now={NOW} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain("flex-col");
    expect(root.className).toMatch(/w-\[200px\]/);
    expect(root.className).toContain("shrink-0");
  });

  it("renders the badge, so the release work is visible and not analytics-only", () => {
    // Until this component existed, concertBadge fed the analytics payload and
    // nothing else — a user never saw it.
    render(
      <ConcertCard
        event={makeConcert({ on_sale_at: new Date(NOW.getTime() - 3 * DAY).toISOString() })}
        now={NOW}
      />,
    );
    expect(screen.getByText("Just on sale")).toBeTruthy();
  });

  it("shows no badge before the clock arrives", () => {
    // now=null is the SSR/first-client render. A badge there would appear in
    // one tree and not the other and React would discard the subtree.
    render(
      <ConcertCard
        event={makeConcert({ on_sale_at: new Date(NOW.getTime() - 3 * DAY).toISOString() })}
        now={null}
      />,
    );
    expect(screen.queryByText("Just on sale")).toBeNull();
    expect(screen.queryByText("On sale")).toBeNull();
  });

  it("claims sold-out only when a source actually observed it", () => {
    const unobserved = render(
      <ConcertCard
        event={makeConcert({ is_sold_out: true, is_sold_out_known: false })}
        now={NOW}
      />,
    );
    expect(unobserved.queryByText("Sold out")).toBeNull();
    unobserved.unmount();

    render(
      <ConcertCard event={makeConcert({ is_sold_out: true, is_sold_out_known: true })} now={NOW} />,
    );
    expect(screen.getByText("Sold out")).toBeTruthy();
  });

  it("falls back to a pretty source name when there is no venue", () => {
    render(<ConcertCard event={makeConcert({ venue: null })} now={NOW} />);
    // Never the bare slug.
    expect(screen.queryByText("sistic")).toBeNull();
    expect(screen.getByText(/SISTIC/i)).toBeTruthy();
  });

  it("links out to the source and opens in a new tab", () => {
    const { container } = render(<ConcertCard event={makeConcert()} now={NOW} />);
    const a = container.querySelector("a")!;
    expect(a.getAttribute("href")).toBe("https://sistic.com.sg/x");
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toContain("noopener");
  });

  it("renders a placeholder rather than a broken image for a non-http src", () => {
    const { container } = render(
      <ConcertCard event={makeConcert({ image_url: "/relative.jpg" })} now={NOW} />,
    );
    expect(container.querySelector("img")).toBeNull();
  });
});

// One quality across every card (#66): concert-card used q=55 while EventCard
// used q=50, so a concert shown in both the rail and a list cost two billed
// transformations per width.
describe("<ConcertCard> image variant (#66)", () => {
  it("asks for the shared card quality and the fixed rail sizes", () => {
    const { container } = render(<ConcertCard event={makeConcert()} now={NOW} />);
    const img = container.querySelector("img");
    expect(img?.dataset.quality).toBe(String(CARD_IMAGE_QUALITY));
    expect(img?.dataset.sizes).toBe(CARD_IMAGE_SIZES);
  });
});
