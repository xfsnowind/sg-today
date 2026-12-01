import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// Mock next-intl — ExhibitionCard and ExhibitionTimeLine use useTranslations + useLocale
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (ns: string) => (key: string, params?: Record<string, unknown>) => {
    if (ns === "exhibitionCard") {
      if (key === "free") return "Free";
      if (key === "openNow") return "Open now";
      if (key === "closingSoon") return "Closing soon";
      if (key === "openingSoon") return "Opening soon";
      if (key === "closed") return "Closed";
    }
    if (ns === "eventCard") {
      if (key === "openingSoon") return `Opens ${params?.date ?? ""}`;
      if (key === "lastChanceDays")
        return `Last ${params?.days ?? 0} ${Number(params?.days) === 1 ? "day" : "days"} · ends ${params?.weekday ?? ""}`;
      if (key === "newOpened") return `New · ${params?.since ?? ""}`;
      if (key === "openedToday") return "opened today";
      if (key === "openedYesterday") return "opened yesterday";
      if (key === "openedDaysAgo") return `opened ${params?.days ?? 0}d ago`;
      if (key === "daily") return "Daily";
      if (key === "until") return `Until ${params?.date ?? ""} · ${params?.days ?? 0}d left`;
    }
    return key;
  },
}));

import { ExhibitionCard } from "@/components/exhibition-card";
import {
  CARD_IMAGE_QUALITY,
  CARD_IMAGE_SIZES,
  CARD_IMAGE_SIZES_RESPONSIVE,
} from "@/lib/image-variants";
import type { Event } from "@sg-today/types";

function makeEvent(overrides: Partial<Event> = {}): Event {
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
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "natgallery",
    source_id: "1",
    source_url: "https://example.com",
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
    venue: {
      id: "v",
      name: "National Gallery",
      address: null,
      area: null,
      location: null,
      website: null,
    },
    ...overrides,
  };
}

describe("<ExhibitionCard>", () => {
  it("renders title and venue", () => {
    render(<ExhibitionCard event={makeEvent()} now={new Date("2026-05-01T02:00:00Z")} />);
    expect(screen.getByText("Tang Da Wu Retrospective")).toBeInTheDocument();
    expect(screen.getByText(/National Gallery/)).toBeInTheDocument();
  });

  // Audit #89 parity with EventCard: a missing venue must not surface the
  // country-wide "Singapore" placeholder — the source name (which for venue
  // sources IS the venue: National Gallery, Gardens by the Bay, …) says
  // something useful instead.
  it("falls back to the pretty source name when venue is missing (grid variant)", () => {
    render(
      <ExhibitionCard event={makeEvent({ venue: null })} now={new Date("2026-05-01T02:00:00Z")} />,
    );
    expect(screen.getByText("National Gallery Singapore")).toBeInTheDocument();
    expect(screen.queryByText("Singapore")).toBeNull();
  });

  it("falls back to the pretty source name when venue is missing (rail variant)", () => {
    render(
      <ExhibitionCard
        event={makeEvent({ venue: null, source: "gbtb" })}
        now={new Date("2026-05-01T02:00:00Z")}
        variant="rail"
      />,
    );
    expect(screen.getByText("Gardens by the Bay")).toBeInTheDocument();
    expect(screen.queryByText("Singapore")).toBeNull();
  });

  it("renders Free pill when is_free", () => {
    render(
      <ExhibitionCard
        event={makeEvent({ is_free: true })}
        now={new Date("2026-05-01T02:00:00Z")}
      />,
    );
    expect(screen.getByText("Free")).toBeInTheDocument();
  });

  it("renders limited time line", () => {
    render(<ExhibitionCard event={makeEvent()} now={new Date("2026-05-01T02:00:00Z")} />);
    expect(screen.getByText(/Until 30 Aug/)).toBeInTheDocument();
  });

  it("renders Open now status when showStatus + venue is open", () => {
    const noon = new Date("2026-05-01T04:00:00Z"); // 12:00 SGT
    render(<ExhibitionCard event={makeEvent()} now={noon} showStatus />);
    expect(screen.getByText(/Open now/i)).toBeInTheDocument();
  });

  it("hides status when showStatus=false (non-today filter)", () => {
    render(<ExhibitionCard event={makeEvent()} now={new Date("2026-05-01T02:00:00Z")} />);
    expect(screen.queryByText(/Open now/i)).toBeNull();
  });
});

// Real next/image here (no mock), so the rendered `sizes` and the `q` in every
// srcset candidate are what a browser would actually request (#66).
describe("ExhibitionCard — image variant (#66)", () => {
  function qualities(img: HTMLImageElement | null): string[] {
    const srcset = img?.getAttribute("srcset") ?? "";
    return [
      ...new Set(
        srcset
          .split(", ")
          .map((c) => new URL(c.split(" ")[0], "http://x").searchParams.get("q") ?? ""),
      ),
    ];
  }

  it.each([
    ["grid", CARD_IMAGE_SIZES_RESPONSIVE],
    ["rail", CARD_IMAGE_SIZES],
  ] as const)("the %s variant uses the shared quality and sizes %j", (variant, sizes) => {
    const { container } = render(
      <ExhibitionCard
        event={makeEvent({ image_url: "https://example.com/a.jpg" })}
        now={new Date("2026-05-01T02:00:00Z")}
        variant={variant}
      />,
    );
    const img = container.querySelector("img");
    expect(img?.getAttribute("sizes")).toBe(sizes);
    expect(qualities(img)).toEqual([String(CARD_IMAGE_QUALITY)]);
  });
});

// /exhibitions opts in to Cloudflare Images (`r=cf-image` on the proxy URL —
// the Worker cannot tell pages apart). ExhibitionCard is only used by the
// exhibitions page and the home ExhibitionRail, so it uses cfImageLoader
// directly and the rail follows. Real next/image: every srcset candidate.
describe("ExhibitionCard — Cloudflare Images opt-in", () => {
  it.each(["grid", "rail"] as const)("the %s variant asks the proxy for r=cf-image", (variant) => {
    const { container } = render(
      <ExhibitionCard
        event={makeEvent({ image_url: "https://example.com/a.jpg" })}
        now={new Date("2026-05-01T02:00:00Z")}
        variant={variant}
      />,
    );
    const srcset = container.querySelector("img")?.getAttribute("srcset") ?? "";
    const candidates = srcset.split(", ").map((c) => new URL(c.split(" ")[0], "http://x"));
    expect(candidates.length).toBeGreaterThan(0);
    for (const u of candidates) {
      expect(u.searchParams.get("r")).toBe("cf-image");
      expect(u.searchParams.get("url")).toBe("https://example.com/a.jpg");
    }
  });
});
