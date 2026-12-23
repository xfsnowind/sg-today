import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Event } from "@sg-today/types";

/**
 * What /concerts prints for a recurring concert (#417), through the real
 * EventCard: the night that falls in the chosen range, and a date even when
 * the source publishes no start time.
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
  getEvents: () => new Promise(() => {}), // the mount refresh never lands
}));
vi.mock("@/components/footer", () => ({ Footer: () => null }));

import { ConcertsClient } from "@/app/[locale]/concerts/concerts-client";
import { EventCard } from "@/components/event-card";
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
