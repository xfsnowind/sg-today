/**
 * #894: a price names its currency. A bare "$" reads as Singapore dollars here, and a course for
 * US$9,795 printed "$9795". What a price in Singapore dollars looks like has not changed.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Event } from "@sg-today/types";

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
import { formatPriceLine } from "@/lib/markdown/format";
import { buildEventSchema } from "@/lib/seo/event-schema";
import { makeEvent } from "./helpers/event";

const one = { price_min: 100, price_max: 100 };
const range = { price_min: 9, price_max: 53 };
const freeOrPaid = { source: "eventbrite", price_min: 0, price_max: 19 };
const noCurrency = { currency: null } as unknown as Partial<Event>;

describe.each(["en", "zh"] as const)("the event card on the %s page", (locale) => {
  const free = locale === "en" ? "Free" : "免费";
  it.each<[string, Partial<Event>]>([
    ["$100", { ...one, currency: "SGD" }],
    ["$9–$53", { ...range, currency: "SGD" }],
    [`${free} – $19`, { ...freeOrPaid, currency: "SGD" }],
    ["$100", { ...one, ...noCurrency }],
    ["US$100", { ...one, currency: "USD" }],
    ["US$9–US$53", { ...range, currency: "USD" }],
    [`${free} – US$19`, { ...freeOrPaid, currency: "USD" }],
    ["A$100", { ...one, currency: "AUD" }],
    ["£100", { ...one, currency: "GBP" }],
    ["€9–€53", { ...range, currency: "EUR" }],
    ["THB 100", { ...one, currency: "THB" }],
  ])("prints %s", (text, price) => {
    page.locale = locale;
    render(<EventCard event={makeEvent(price)} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});

describe("the price line of the markdown", () => {
  it.each<[string, Partial<Event>]>([
    ["S$100", { ...one, currency: "SGD" }],
    ["S$9–S$53", { ...range, currency: "SGD" }],
    ["From S$9", { price_min: 9, currency: "SGD" }],
    ["S$100", { ...one, ...noCurrency }],
    ["US$100", { ...one, currency: "USD" }],
    ["US$9–US$53", { ...range, currency: "USD" }],
    ["From US$9", { price_min: 9, currency: "USD" }],
    ["Up to €53", { price_max: 53, currency: "EUR" }],
    ["Free – US$19", { ...freeOrPaid, currency: "USD" }],
  ])("is %s", (text, price) => {
    expect(formatPriceLine(makeEvent(price))).toBe(text);
  });
});

describe("the offer in the JSON-LD", () => {
  it.each([
    ["SGD", "$9–$53"],
    ["USD", "US$9–US$53"],
    ["GBP", "£9–£53"],
  ])("is in %s, and so is its range", (currency, priceRange) => {
    expect(buildEventSchema(makeEvent({ ...range, currency })).offers).toMatchObject({
      price: 9,
      priceCurrency: currency,
      priceSpecification: { priceRange },
    });
  });

  it("from a free ticket to a paid one has the currency of the paid one", () => {
    expect(buildEventSchema(makeEvent({ ...freeOrPaid, currency: "USD" })).offers).toMatchObject({
      "@type": "AggregateOffer",
      highPrice: 19,
      priceCurrency: "USD",
    });
  });

  it("is in SGD when the event names no currency", () => {
    expect(buildEventSchema(makeEvent({ ...one, ...noCurrency })).offers).toMatchObject({
      priceCurrency: "SGD",
    });
  });
});
