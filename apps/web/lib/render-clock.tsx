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
// Components subscribe to the clock one by one; it is not a context value that
// changes. A context change goes through every block below the provider, also
// one whose streamed HTML is still waiting to be shown, and React answers that
// by dropping the block's server HTML and rendering it again on the client.
// A subscriber only exists once its own block has hydrated.
//
// Event handlers and effects should keep reading the real clock directly —
// only RENDER output has to match the HTML. One that must follow a mocked clock
// too calls `read()`.

import {
  createContext,
  use,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

export interface RenderClock {
  now: Date;
  // false for the render that hydrates server HTML; true once mounted.
  live: boolean;
  // The time at the call, for an effect or a handler. The same function on
  // every tick, so an effect that depends on it does not run again.
  read: () => Date;
}

export const CLOCK_TICK_MS = 600_000;

const readRealClock = () => new Date();

interface ClockStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => RenderClock;
  getServerSnapshot: () => RenderClock;
}

function createClockStore(renderedAt: number): ClockStore & { tick: () => void } {
  const rendered: RenderClock = { now: new Date(renderedAt), live: false, read: readRealClock };
  let current = rendered;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => current,
    getServerSnapshot: () => rendered,
    tick: () => {
      current = { now: new Date(), live: true, read: readRealClock };
      for (const listener of listeners) listener();
    },
  };
}

const RenderClockContext = createContext<ClockStore | null>(null);

export function RenderClockProvider({
  renderedAt,
  children,
}: {
  renderedAt: number;
  children: ReactNode;
}) {
  const [store] = useState(() => createClockStore(renderedAt));
  useEffect(() => {
    store.tick();
    const id = setInterval(store.tick, CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, [store]);
  return <RenderClockContext value={store}>{children}</RenderClockContext>;
}

const neverTicks = () => () => {};

/**
 * Stops the clock at `now` for everything below, whatever reads it. The home
 * page's `?mockDate=` uses it in development; production never renders it.
 */
export function RenderClockOverride({ now, children }: { now: Date; children: ReactNode }) {
  const time = now.getTime();
  const store = useMemo<ClockStore>(() => {
    const stopped = new Date(time);
    const clock: RenderClock = { now: stopped, live: true, read: () => stopped };
    return { subscribe: neverTicks, getSnapshot: () => clock, getServerSnapshot: () => clock };
  }, [time]);
  return <RenderClockContext value={store}>{children}</RenderClockContext>;
}

const noClock = { subscribe: neverTicks, getSnapshot: () => null };

// Outside a provider (admin pages, unit tests) this is the live clock — what
// `new Date()` gave those callers before.
export function useRenderClock(): RenderClock {
  const store = use(RenderClockContext);
  const clock = useSyncExternalStore<RenderClock | null>(
    store?.subscribe ?? noClock.subscribe,
    store?.getSnapshot ?? noClock.getSnapshot,
    store?.getServerSnapshot ?? noClock.getSnapshot,
  );
  return clock ?? { now: new Date(), live: true, read: readRealClock };
}

export function useNow(): Date {
  return useRenderClock().now;
}
