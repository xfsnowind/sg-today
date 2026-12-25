/**
 * #869: an event with a free ticket and a paid one is stored as paid, with a price from 0. Every
 * place that prints a price names both tickets, and the free filter does not take it for free.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const page = vi.hoisted(() => ({ locale: "en" as "en" | "zh" }));
vi.mock("next-intl", async () => {
  const { nextIntl } = await import("./helpers/intl");
  const intl = { en: await nextIntl("en"), zh: await nextIntl("zh") };
  return {
    useLocale: () => intl[page.locale].useLocale(),
    useTranslations: (namespace?: string) => intl[page.locale].useTranslations(namespace),
  };
});

import { EventCard } from "@/components/event-card";
import { StaticEventsForCrawlers } from "@/components/static-events";
import { exhibitionFilterCounts, matchesExhibitionFilter } from "@/lib/exhibition-filters";
import { formatPriceLine } from "@/lib/markdown/format";
import { buildEventSchema } from "@/lib/seo/event-schema";
import { makeEvent } from "./helpers/event";

/** Eventbrite 2006239306773 on 2026-12-25: "Free entry", or a drink and a booster pack for 10 to 19. */
const FREE_OR_PAID = { is_free: false, price_min: 0, price_max: 19 };
const event = makeEvent(FREE_OR_PAID);

describe("the event card", () => {
  it.each([
    ["en", "Free – $19"],
    ["zh", "免费 – $19"],
  ] as const)("prints both ends on the %s page", (locale, text) => {
    page.locale = locale;
    render(<EventCard event={event} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("prints Sold out when no ticket is left", () => {
    page.locale = "en";
    render(<EventCard event={{ ...event, is_sold_out: true, is_sold_out_known: true }} />);
    expect(screen.queryByText(/Free/)).toBeNull();
    expect(screen.getAllByText("Sold out")).not.toHaveLength(0);
  });

  // The free ticket is the news here. An event that is free as a whole prints no price, as before.
  it.each([
    ["a free event", { is_free: true, price_min: 0, price_max: 0 }],
    ["an event with no price", { price_min: null, price_max: null }],
    ["a price of 0 with nothing dearer", { price_min: 0, price_max: null }],
  ])("prints no price for %s", (_what, price) => {
    page.locale = "en";
    render(<EventCard event={makeEvent(price)} />);
    expect(screen.queryByText(/Free|\$/)).toBeNull();
  });
});

describe("what crawlers read", () => {
  it("is the same in the markdown", () => {
    expect(formatPriceLine(event)).toBe("Free – S$19");
  });

  it("is the same in the static list, in the currency of the event", () => {
    const { container } = render(
      <StaticEventsForCrawlers events={[event, { ...event, id: "2", currency: "USD" }]} />,
    );
    const costs = [...container.querySelectorAll("dl")].map(
      (dl) => dl.querySelector("dd:last-of-type")?.textContent,
    );
    expect(costs).toEqual(["Free – SGD 19", "Free – USD 19"]);
  });

  it("is an offer from 0 to the dearest ticket in the JSON-LD, and no free event", () => {
    const schema = buildEventSchema({
      ...event,
      is_sold_out_known: true,
      ticket_url: "https://example.com/tickets",
    });
    expect(schema.offers).toEqual({
      "@type": "AggregateOffer",
      lowPrice: 0,
      highPrice: 19,
      priceCurrency: "SGD",
      availability: "https://schema.org/InStock",
      url: "https://example.com/tickets",
    });
    expect(schema).not.toHaveProperty("isAccessibleForFree");
  });
});

describe("the free filter", () => {
  it("returns the same events as when the free ticket was left out", () => {
    const now = new Date("2026-12-25T04:00:00Z");
    const free = makeEvent({ id: "free", is_free: true });
    const without = makeEvent({ id: "both", is_free: false, price_min: 10, price_max: 19 });
    const kept = (rows: (typeof free)[]) =>
      rows.filter((row) => matchesExhibitionFilter(row, "free", now)).map(({ id }) => id);

    expect(kept([free, without])).toEqual(["free"]);
    expect(kept([free, { ...without, ...FREE_OR_PAID }])).toEqual(["free"]);
    expect(exhibitionFilterCounts([free, { ...without, ...FREE_OR_PAID }], now).free).toBe(1);
  });
});
