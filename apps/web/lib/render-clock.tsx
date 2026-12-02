"use client";

// The one clock components read while RENDERING.
//
// Cloudflare Pages has no ISR: a prerendered page's HTML is rendered once at
// build time (03:10 SGT, after the scrape) and served all day. A component
// that calls `new Date()` / `Date.now()` during render therefore computes
// different text in the visitor's browser than the HTML holds — "Last 3 days"
// vs "Last 4 days", "Open now" vs "Closed", which cards a time-filtered rail
// shows — and React 19 answers a mismatch by throwing the server HTML away and
// re-rendering the whole tree on the client. Production /events/today threw
// exactly that (minified #418) on 2026-12-02.
//
// The provider sits in the [locale] layout, which passes the server's render
// time. The hydrating render sees that time, so it reproduces the HTML byte
// for byte; the mount effect then switches to the real clock (`live`), and it
// ticks every ten minutes so countdowns and opening hours keep moving.
//
// Event handlers and effects should keep reading the real clock directly —
// only RENDER output has to match the HTML.

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export interface RenderClock {
  now: Date;
  // false for the render that hydrates server HTML; true once mounted.
  live: boolean;
}

export const CLOCK_TICK_MS = 600_000;

const RenderClockContext = createContext<RenderClock | null>(null);

export function RenderClockProvider({
  renderedAt,
  children,
}: {
  renderedAt: number;
  children: ReactNode;
}) {
  const [clock, setClock] = useState<RenderClock>(() => ({
    now: new Date(renderedAt),
    live: false,
  }));
  useEffect(() => {
    const tick = () => setClock({ now: new Date(), live: true });
    tick();
    const id = setInterval(tick, CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, []);
  return <RenderClockContext.Provider value={clock}>{children}</RenderClockContext.Provider>;
}

// Outside a provider (admin pages, unit tests) this is the live clock — what
// `new Date()` gave those callers before.
export function useRenderClock(): RenderClock {
  return useContext(RenderClockContext) ?? { now: new Date(), live: true };
}

export function useNow(): Date {
  return useRenderClock().now;
}
