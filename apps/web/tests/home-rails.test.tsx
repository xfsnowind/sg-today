/**
 * What a visitor reads around the cards of the two home rails, and what GA4
 * gets from their links. The rails share a shell and differ in their words,
 * their page and their event name: under one name GA4 would count the clicks
 * of one rail as the other's.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import type { Event } from "@sg-today/types";
import { makeEvent } from "./helpers/event";

vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl()));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));
const { trackEvent } = vi.hoisted(() => ({ trackEvent: vi.fn() }));
vi.mock("@sg-today/analytics", () => ({ trackEvent }));

import { ConcertRail } from "@/components/concert-rail";
import { ExhibitionRail, RAIL_MAX } from "@/components/exhibition-rail";
import { RenderClockOverride } from "@/lib/render-clock";

const NOW = new Date("2026-09-03T04:00:00Z");
const events = (count: number, rest: Partial<Event>) =>
  Array.from({ length: count }, (_, i) => makeEvent({ id: `e${i}`, ...rest }));

const rails = [
  {
    rail: "concert",
    show: (total: number) => (
      <ConcertRail
        events={events(Math.min(total, RAIL_MAX), { start_time: "2026-12-01T12:00:00Z" })}
        totalCount={total}
        now={NOW}
      />
    ),
    region: "Upcoming concerts",
    heading: "Concerts & Live Music",
    count: "11 upcoming",
    list: "Featured concerts",
    browse: "Browse all concerts",
    href: "/concerts",
    seeAll: "concert_see_all_click",
  },
  {
    rail: "exhibition",
    show: (total: number) => (
      <ExhibitionRail
        events={events(total, {
          source: "natgallery",
          start_time: "2026-01-01T02:00:00Z",
          end_time: "2026-12-31T11:00:00Z",
        })}
      />
    ),
    region: "Exhibitions and Attractions",
    heading: "Exhibitions & Attractions",
    count: "11 ongoing",
    list: "Featured exhibitions",
    browse: "Browse all exhibitions",
    href: "/exhibitions",
    seeAll: "exhibition_see_all_click",
  },
];

describe.each(rails)("the $rail rail", ({ show, ...rail }) => {
  beforeEach(() => trackEvent.mockClear());
  const renderRail = (total: number) => {
    render(<RenderClockOverride now={NOW}>{show(total)}</RenderClockOverride>);
    return within(screen.getByRole("region", { name: rail.region }));
  };

  it("names itself, counts its events, and links twice to all of them", () => {
    const shell = renderRail(RAIL_MAX + 3);
    expect(shell.getByRole("heading", { level: 2, name: rail.heading })).toBeInTheDocument();
    expect(shell.getByText(rail.count)).toBeInTheDocument();
    const list = within(shell.getByRole("list", { name: rail.list }));
    expect(list.getAllByRole("listitem")).toHaveLength(RAIL_MAX);

    const seeAll = shell.getByRole("link", { name: "See all 11 →" });
    const rest = list.getByRole("link", { name: `${rail.browse}, 3 more` });
    expect(rest).toHaveTextContent(`+3more${rail.browse}Open the full guide→`);
    for (const link of [seeAll, rest]) {
      expect(link).toHaveAttribute("href", rail.href);
      fireEvent.click(link);
    }
    expect(trackEvent.mock.calls).toEqual([
      [rail.seeAll, { placement: "rail_header", remaining: 11 }],
      [rail.seeAll, { placement: "rail_end", remaining: 3 }],
    ]);
  });

  it("ends with its last event when all of them are on it", () => {
    const shell = renderRail(RAIL_MAX);
    expect(shell.getAllByRole("listitem")).toHaveLength(RAIL_MAX);
    expect(shell.queryByRole("link", { name: new RegExp(rail.browse) })).toBeNull();
    expect(shell.getByRole("link", { name: "See all 8 →" })).toBeInTheDocument();
  });
});
