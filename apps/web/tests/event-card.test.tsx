import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

// EventCard uses next-intl, next/image, analytics, and reads saved-events from
// localStorage — mock the environment-coupled ones so the component renders in
// jsdom. The behavior under test (M7) is purely the href derivation.
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));
vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt, sizes, quality, loader } = props as {
      src?: string;
      alt?: string;
      sizes?: string;
      quality?: number;
      loader?: (p: { src: string; width: number; quality?: number }) => string;
    };
    // Like next/image: a per-image `loader` prop builds the URL; without one
    // the next.config loaderFile (the Photon-default proxy URL) applies.
    const url = typeof src === "string" ? src : "";
    return (
      <img
        src={loader ? loader({ src: url, width: 256, quality }) : url}
        alt={alt ?? ""}
        data-sizes={sizes}
        data-quality={quality}
      />
    );
  },
}));
const trackEvent = vi.hoisted(() => vi.fn());
vi.mock("@sg-today/analytics", () => ({ trackEvent }));

import { EventCard } from "@/components/event-card";
import { cfImageLoader } from "@/lib/image-loader";
import { CARD_IMAGE_QUALITY, CARD_IMAGE_SIZES_RESPONSIVE } from "@/lib/image-variants";
import type { Event } from "@sg-today/types";

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "1",
    title: "Some Concert",
    description: null,
    language: "en",
    start_time: "2026-04-01T12:00:00Z",
    end_time: "2026-04-01T15:00:00Z",
    venue_id: null,
    category: ["music"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "sistic",
    source_id: "1",
    source_url: "https://example.com/event",
    status: "active",
    created_at: "2026-04-01T00:00:00Z",
    updated_at: "2026-04-01T00:00:00Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue: null,
    ...overrides,
  };
}

describe("<EventCard> outbound href scheme validation (M7)", () => {
  it("renders an http(s) source_url as a link", () => {
    const { container } = render(<EventCard event={makeEvent()} />);
    const anchor = container.querySelector("a[href]");
    expect(anchor).not.toBeNull();
    expect(anchor?.getAttribute("href")).toContain("https://example.com/event");
  });

  it("does NOT render a javascript: source_url as a link (defense-in-depth)", () => {
    const { container } = render(
      // eslint-disable-next-line no-script-url
      <EventCard event={makeEvent({ source_url: "javascript:alert(document.cookie)" })} />,
    );
    // No anchor should carry the javascript: scheme…
    const anchors = Array.from(container.querySelectorAll("a[href]"));
    for (const a of anchors) {
      expect(a.getAttribute("href")?.toLowerCase().startsWith("javascript:")).toBe(false);
    }
    // …and the title still renders (card degrades to a non-link).
    expect(screen.getByText("Some Concert")).toBeInTheDocument();
  });

  it("does NOT render a data: source_url as a link", () => {
    const { container } = render(
      <EventCard event={makeEvent({ source_url: "data:text/html,<script>1</script>" })} />,
    );
    const anchors = Array.from(container.querySelectorAll("a[href]"));
    for (const a of anchors) {
      expect(a.getAttribute("href")?.toLowerCase().startsWith("data:")).toBe(false);
    }
  });
});

describe("EventCard — a click on the card", () => {
  const click = (event: Event) => {
    trackEvent.mockClear();
    render(<EventCard event={event} />);
    fireEvent.click(screen.getByRole("heading"));
    return trackEvent.mock.calls;
  };

  it("reports the event and its link, without the link's query", () => {
    const event = makeEvent({
      source_url: "https://example.com/event?ref=1",
      image_url: "https://example.com/a.jpg",
      is_sold_out: true,
      price_min: 25,
    });
    expect(click(event)).toEqual([
      [
        "event_card_click",
        {
          event_title: "Some Concert",
          event_source: "sistic",
          event_category: "music",
          is_free: false,
          is_sold_out: true,
          has_image: true,
          price_min: 25,
          link_url: "https://example.com/event",
        },
      ],
    ]);
  });

  it("calls an event without a category arts", () => {
    expect(click(makeEvent({ category: [] }))[0][1]).toMatchObject({
      event_category: "arts",
      is_sold_out: false,
      has_image: false,
      price_min: null,
    });
  });

  it("reports nothing on a card without a link", () => {
    expect(click(makeEvent({ source_url: null }))).toEqual([]);
  });
});

/**
 * The concert release badge on EventCard (#61 follow-up).
 *
 * 🚨 THE GAP THIS CLOSES. `concertBadge` shipped rendering only in
 * `ConcertCard`, the home-page rail. But `/concerts` — the page the whole
 * feature was built for — renders `EventCard`, which had no release badge at
 * all. So every `opening-soon` / `on-sale` signal was invisible on the one
 * surface a user browsing concerts actually sees.
 *
 * Priority is documented in the component: sold-out beats a release badge
 * beats "new". A release badge outranks "new" because "tickets open Thursday"
 * is actionable and "we added this listing 6 hours ago" is not.
 */
describe("EventCard — concert release badge", () => {
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

  it("shows opening-soon when tickets have not opened yet", () => {
    render(
      <EventCard
        event={makeEvent({ start_time: inDays(60), on_sale_at: inDays(5), category: ["music"] })}
      />,
    );
    expect(screen.getByText("ticketsOpenSoon")).toBeTruthy();
  });

  it("shows on-sale for a release that already opened", () => {
    // The case the scraper used to discard: BTS, The Weeknd and Jay Chou all
    // have every tier in the past and used to render no badge whatsoever.
    render(
      <EventCard
        event={makeEvent({ start_time: inDays(60), on_sale_at: inDays(-90), category: ["music"] })}
      />,
    );
    expect(screen.getByText("ticketsOnSale")).toBeTruthy();
  });

  it("shows just-on-sale for a recent release", () => {
    render(
      <EventCard
        event={makeEvent({ start_time: inDays(60), on_sale_at: inDays(-5), category: ["music"] })}
      />,
    );
    expect(screen.getByText("ticketsJustOnSale")).toBeTruthy();
  });

  // 🚨 Distinct keys from the exhibition badge. `eventCard.openingSoon`
  // already means "Opens {date}" — a gallery run starting, with a required
  // date placeholder — so reusing it would render an unfilled placeholder and
  // conflate two different facts.
  it("does not reuse the exhibition openingSoon key", () => {
    render(
      <EventCard
        event={makeEvent({ start_time: inDays(60), on_sale_at: inDays(5), category: ["music"] })}
      />,
    );
    expect(screen.queryByText("openingSoon")).toBeNull();
  });

  it("renders no release badge when no release time was captured", () => {
    // null means "never read", not "opening soon" — it must stay silent.
    render(<EventCard event={makeEvent({ start_time: inDays(60), on_sale_at: null })} />);
    expect(screen.queryByText("ticketsOpenSoon")).toBeNull();
    expect(screen.queryByText("ticketsOnSale")).toBeNull();
    expect(screen.queryByText("ticketsJustOnSale")).toBeNull();
  });

  it("lets a confirmed sold-out win over a release badge", () => {
    render(
      <EventCard
        event={makeEvent({
          start_time: inDays(60),
          on_sale_at: inDays(-5),
          is_sold_out: true,
          is_sold_out_known: true,
        })}
      />,
    );
    // Two legitimate renders: the image badge and the price text (:359).
    expect(screen.getAllByText("soldOut").length).toBeGreaterThan(0);
    expect(screen.queryByText("ticketsJustOnSale")).toBeNull();
  });

  it("lets a release badge win over New", () => {
    render(
      <EventCard
        event={makeEvent({
          created_at: inDays(0),
          start_time: inDays(60),
          on_sale_at: inDays(5),
        })}
      />,
    );
    expect(screen.getByText("ticketsOpenSoon")).toBeTruthy();
    expect(screen.queryByText("newBadge")).toBeNull();
  });

  // The card prints the date, so "this week" would repeat it.
  it("does not badge a concert as this week, which leaves the place to New", () => {
    const thisWeek = { start_time: inDays(3), on_sale_at: inDays(-90) };
    const { rerender } = render(<EventCard event={makeEvent(thisWeek)} />);
    expect(screen.queryByText("thisWeek")).toBeNull();
    expect(screen.queryByText("ticketsOnSale")).toBeNull();
    rerender(<EventCard event={makeEvent({ ...thisWeek, created_at: inDays(0) })} />);
    expect(screen.getByText("newBadge")).toBeTruthy();
  });

  it("does not badge a non-concert that happens to carry a release time", () => {
    // 🚨 EventCard renders every category. A release badge on an exhibition or
    // a fun run would be nonsense, so the badge is gated on the event being a
    // concert rather than on the column being populated.
    render(
      <EventCard
        event={makeEvent({ start_time: inDays(60), on_sale_at: inDays(5), category: ["arts"] })}
      />,
    );
    expect(screen.queryByText("ticketsOpenSoon")).toBeNull();
  });
});

// Search results deliberately include events that have already ended (see the
// getEvents search carve-out: a lookup for a named thing must not silently hide
// it). The card is what tells the user it is over — greyed, with an "Ended"
// badge — so `markEnded` is the caller's opt-in. Browse views leave it off and
// never receive an expired event in the first place.
describe("EventCard — ended state", () => {
  const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
  const hoursAhead = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();

  it("greys the card and badges it Ended when the event is over", () => {
    const { container } = render(
      <EventCard event={makeEvent({ start_time: hoursAgo(5), end_time: hoursAgo(2) })} markEnded />,
    );
    expect(screen.getAllByText("ended").length).toBeGreaterThan(0);
    expect(container.firstElementChild?.className).toContain("grayscale");
  });

  it("leaves an event that is still running untouched", () => {
    const { container } = render(
      <EventCard
        event={makeEvent({ start_time: hoursAgo(1), end_time: hoursAhead(2) })}
        markEnded
      />,
    );
    expect(screen.queryByText("ended")).toBeNull();
    expect(container.firstElementChild?.className).not.toContain("grayscale");
  });

  it("does nothing without markEnded, so today's dimmed sections don't compound", () => {
    const { container } = render(
      <EventCard event={makeEvent({ start_time: hoursAgo(5), end_time: hoursAgo(2) })} />,
    );
    expect(screen.queryByText("ended")).toBeNull();
    expect(container.firstElementChild?.className).not.toContain("grayscale");
  });

  it("prefers Ended over Sold out — a past event cannot be bought either way", () => {
    render(
      <EventCard
        event={makeEvent({
          start_time: hoursAgo(5),
          end_time: hoursAgo(2),
          is_sold_out: true,
          is_sold_out_known: true,
        })}
        markEnded
      />,
    );
    // The image badge is the Ended one; "soldOut" survives only as price text.
    expect(screen.getAllByText("ended").length).toBe(1);
  });

  it("treats a timeless all-day row as still on, not ended", () => {
    // An SGT-midnight start with no end_time is "no time known", not "over at
    // 03:00". isEventOver already encodes this; the badge must inherit it or
    // every exhibition in a search result renders as expired.
    render(
      <EventCard
        event={makeEvent({
          start_time: "2020-01-01T00:00:00+08:00",
          end_time: null,
          source: "natgallery",
        })}
        markEnded
      />,
    );
    expect(screen.queryByText("ended")).toBeNull();
  });
});

// Each (image, width, quality) is one billed Cloudflare Images transformation
// a month (#66). A card-local quality or a desktop-only `sizes` silently adds
// variants: the row thumbnail is 120px on phones, not 220px.
describe("EventCard — image variant (#66)", () => {
  it("asks for the shared card quality with the phone-aware sizes value", () => {
    const { container } = render(
      <EventCard event={makeEvent({ image_url: "https://example.com/a.jpg" })} />,
    );
    const img = container.querySelector("img");
    expect(img?.dataset.quality).toBe(String(CARD_IMAGE_QUALITY));
    expect(img?.dataset.sizes).toBe(CARD_IMAGE_SIZES_RESPONSIVE);
  });
});

// EventCard is shared by the home timeline (EventGrid) and /concerts. Only
// /concerts opts in to Cloudflare Images, so the loader is a prop the caller
// passes — never hard-wired into the card.
describe("EventCard — per-page image loader", () => {
  const event = makeEvent({ image_url: "https://example.com/a.jpg" });

  it("uses the loader it is given (r=cf-image from cfImageLoader)", () => {
    const { container } = render(<EventCard event={event} imageLoader={cfImageLoader} />);
    const src = container.querySelector("img")?.getAttribute("src") ?? "";
    expect(new URL(src).searchParams.get("r")).toBe("cf-image");
    expect(new URL(src).searchParams.get("url")).toBe("https://example.com/a.jpg");
  });

  it("passes no loader by default, leaving the site-wide (Photon) one", () => {
    const { container } = render(<EventCard event={event} />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://example.com/a.jpg");
  });
});
