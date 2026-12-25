import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import type { Event } from "@sg-today/types";

/**
 * What /concerts prints for a recurring concert (#417), through the real
 * EventCard: the night that falls in the chosen range, a date even when the
 * source publishes no start time, and the next night once one has started.
 */

const mockSearchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useSearchParams: () => mockSearchParams,
  usePathname: () => window.location.pathname,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("next-intl", () => {
  const t = Object.assign((key: string) => key, { rich: (key: string) => key });
  return { useTranslations: () => t, useLocale: () => "en" };
});
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@sg-today/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ getSupabase: () => ({}) }));
vi.mock("@sg-today/supabase-client", () => ({
  getConcerts: () => new Promise(() => {}), // the mount refresh never lands
}));
vi.mock("@/components/footer", () => ({ Footer: () => null }));

import { ConcertsClient } from "@/app/[locale]/concerts/concerts-client";
import { EventCard } from "@/components/event-card";
import { RenderClockProvider } from "@/lib/render-clock";
import { makeEvent } from "./helpers/event";

const nights = (clock: string) =>
  ["13", "17"].map((d) => ({ start_time: `2027-04-${d}T${clock}:00+08:00`, end_time: null }));

function run(clock: string): Event {
  const ahead = nights(clock);
  return makeEvent({
    title: "Two-night run",
    source: "sportshub",
    category: ["music"],
    is_recurring: true,
    ...ahead[0],
    _upcoming_performances: ahead,
  });
}

beforeEach(() => {
  for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T10:00:00+08:00"));
});
afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe("<ConcertsClient> with a recurring concert", () => {
  it("shows its next night, and with a range chosen the night inside the range", () => {
    const { unmount } = render(<ConcertsClient events={[run("20:00")]} />);
    expect(screen.getByText(/Tue, 13 Apr · 8:00 pm/i)).toBeInTheDocument();
    unmount();

    window.history.replaceState(null, "", "/concerts?from=2027-04-17&to=2027-04-18");
    mockSearchParams.set("from", "2027-04-17");
    mockSearchParams.set("to", "2027-04-18");
    render(<ConcertsClient events={[run("20:00")]} />);
    expect(screen.getByText(/Sat, 17 Apr · 8:00 pm/i)).toBeInTheDocument();
    expect(screen.queryByText(/13 Apr/)).toBeNull();
  });

  it("shows the date alone when the source publishes no start time", () => {
    render(<ConcertsClient events={[run("00:00")]} />);
    expect(screen.getByText("Tue, 13 Apr")).toBeInTheDocument();
  });

  it("leaves that card as it was on every other page", () => {
    render(<EventCard event={run("00:00")} />);
    expect(screen.queryByText(/13 Apr/)).toBeNull();
  });
});

// The query lists such a run at the day it plays next, with the days after it
// (#461). The HTML is built in the night, so day two's visitor may get day one's.
describe.each(["sportshub", "sistic"])(
  "<ConcertsClient> with a %s run stored as one row without clock times",
  (source) => {
    const ahead = ["09", "10"].map((d) => ({
      start_time: `2027-01-${d}T00:00:00+08:00`,
      end_time: null,
    }));
    const twoDays = makeEvent({
      title: "Two-day festival",
      source,
      category: ["music"],
      ...ahead[0],
      _upcoming_performances: ahead,
    });
    const openOn = (day: string) => {
      vi.setSystemTime(new Date(`2027-01-${day}T12:00:00+08:00`));
      return render(<ConcertsClient events={[twoDays]} />);
    };

    it("dates its card at day one, then at day two, and drops it the day after", () => {
      const first = openOn("09");
      expect(screen.getByText("Sat, 9 Jan")).toBeInTheDocument();
      first.unmount();
      const second = openOn("10");
      expect(screen.getByText("Sun, 10 Jan")).toBeInTheDocument();
      second.unmount();
      openOn("11");
      expect(screen.queryByText("Two-day festival")).toBeNull();
    });

    it("finds it by its second day in the date range", () => {
      window.history.replaceState(null, "", "/concerts?from=2027-01-10&to=2027-01-10");
      mockSearchParams.set("from", "2027-01-10");
      mockSearchParams.set("to", "2027-01-10");
      openOn("07");
      expect(screen.getByText("Sun, 10 Jan")).toBeInTheDocument();
    });
  },
);

describe("<ConcertsClient> left open while a night of a run starts", () => {
  const openAt = (sgt: string) => {
    vi.useRealTimers(); // beforeEach fakes Date alone, and a second fake is a no-op
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date(`${sgt}+08:00`));
  };
  const inLayout = (page: React.ReactElement) => (
    <RenderClockProvider renderedAt={Date.now()}>{page}</RenderClockProvider>
  );
  /** The clock of the layout ticks every 10 minutes. */
  const tenMinutesPass = () => act(() => void vi.advanceTimersByTime(600_000));
  const chooseRange = (from: string, to: string) => {
    window.history.replaceState(null, "", `/concerts?from=${from}&to=${to}`);
    mockSearchParams.set("from", from);
    mockSearchParams.set("to", to);
  };

  it("moves the run to its next night, then drops it after the last", () => {
    openAt("2027-04-13T19:55:00");
    const { unmount } = render(inLayout(<ConcertsClient events={[run("20:00")]} />));
    expect(screen.getByText("Two-night run")).toBeInTheDocument();
    tenMinutesPass();
    expect(screen.getByText(/Sat, 17 Apr · 8:00 pm/i)).toBeInTheDocument();
    unmount();

    openAt("2027-04-17T19:55:00");
    render(inLayout(<ConcertsClient events={[run("20:00")]} />));
    expect(screen.getByText("Two-night run")).toBeInTheDocument();
    tenMinutesPass();
    expect(screen.queryByText("Two-night run")).toBeNull();
  });

  it("keeps a range on the later night, and empties one on the night that started", () => {
    openAt("2027-04-13T19:55:00");
    chooseRange("2027-04-17", "2027-04-17");
    const { unmount } = render(inLayout(<ConcertsClient events={[run("20:00")]} />));
    tenMinutesPass();
    expect(screen.getByText(/Sat, 17 Apr · 8:00 pm/i)).toBeInTheDocument();
    unmount();

    openAt("2027-04-13T19:55:00");
    chooseRange("2027-04-13", "2027-04-13");
    render(inLayout(<ConcertsClient events={[run("20:00")]} />));
    expect(screen.getByText("Two-night run")).toBeInTheDocument();
    tenMinutesPass();
    expect(screen.queryByText("Two-night run")).toBeNull();
    expect(screen.getByText("noResults")).toBeInTheDocument();
  });
});
