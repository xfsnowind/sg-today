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
import { makeEvent } from "./helpers/event";

function freeExhibition(): Event {
  return makeEvent({
    title: "Tang Da Wu Retrospective",
    start_time: "2026-04-01T02:00:00Z",
    end_time: "2026-08-30T11:00:00Z",
    category: ["arts"],
    is_free: true,
    source: "natgallery",
    source_url: "https://example.com",
  });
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
