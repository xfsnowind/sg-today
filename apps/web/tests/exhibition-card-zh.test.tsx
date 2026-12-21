import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Event } from "@sg-today/types";
import zh from "../messages/zh.json";

// Serve the real zh catalogue so the badge must come from exhibitionCard.free.
vi.mock("next-intl", async () => {
  const messages = (await import("../messages/zh.json")).default as Record<
    string,
    Record<string, unknown>
  >;
  return {
    useLocale: () => "zh",
    useTranslations: (ns: string) => (key: string) => {
      const value = messages[ns]?.[key];
      return typeof value === "string" ? value : key;
    },
  };
});

import { ExhibitionCard } from "@/components/exhibition-card";

function freeExhibition(): Event {
  return {
    id: "1",
    title: "Tang Da Wu Retrospective",
    description: null,
    language: "en",
    start_time: "2026-04-01T02:00:00Z",
    end_time: "2026-08-30T11:00:00Z",
    venue_id: null,
    category: ["arts"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: true,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "natgallery",
    source_id: "1",
    source_url: "https://example.com",
    status: "active",
  } as unknown as Event;
}

describe("<ExhibitionCard> free badge on /zh", () => {
  it.each(["rail", "grid"] as const)("%s variant shows the zh free label", (variant) => {
    render(
      <ExhibitionCard
        event={freeExhibition()}
        variant={variant}
        now={new Date("2026-05-01T02:00:00Z")}
      />,
    );
    expect(screen.getByText(zh.exhibitionCard.free)).toBeInTheDocument();
    expect(screen.queryByText("Free")).toBeNull();
  });
});
