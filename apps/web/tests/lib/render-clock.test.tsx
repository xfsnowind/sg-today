import React from "react";
import { act, Suspense } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLOCK_TICK_MS,
  RenderClockOverride,
  RenderClockProvider,
  useNow,
  useRenderClock,
} from "@/lib/render-clock";

// Cloudflare Pages has no ISR, so a prerendered page's HTML carries the clock
// of the BUILD, and a visitor hydrates it hours later. A component that reads
// `new Date()` while rendering then produces different text than the HTML,
// and React 19 throws the server HTML away (minified #418 on production
// /events/today, 2026-12-02). The render clock hands every consumer the
// server's render time for the hydrating render, then the real time.

const BUILD = new Date("2026-12-02T19:10:00Z"); // 03:10 SGT, after the scrape
const VISIT = new Date("2026-12-03T12:00:00Z"); // 20:00 SGT the next day

function Stamp() {
  const { now, live } = useRenderClock();
  return (
    <p data-testid="stamp">
      {now.toISOString()} {live ? "live" : "rendered"}
    </p>
  );
}

function DayLabel() {
  // Text that changes with the date — the shape of "Last 3 days" / "Today".
  return <span>{useNow().toISOString().slice(0, 10)}</span>;
}

describe("render clock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("hydrates prerendered HTML hours later without a mismatch", async () => {
    vi.setSystemTime(BUILD);
    const html = renderToString(
      <RenderClockProvider renderedAt={BUILD.getTime()}>
        <DayLabel />
      </RenderClockProvider>,
    );
    expect(html).toContain("2026-12-02");

    vi.setSystemTime(VISIT);
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    const onRecoverableError = vi.fn();
    await act(async () => {
      hydrateRoot(
        container,
        <RenderClockProvider renderedAt={BUILD.getTime()}>
          <DayLabel />
        </RenderClockProvider>,
        { onRecoverableError },
      );
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
    // …and the label then moves to the visitor's day.
    expect(container.textContent).toBe("2026-12-03");
    container.remove();
  });

  // Next streams a page as a shell plus content in a hidden <div>, and swaps
  // the content in on the next animation frames. Hydration can win that race:
  // the provider mounts while the swap is still queued ("<!--$~-->", React's
  // marker). When the first tick then reached the queued block, React gave up
  // on its server HTML, rendered it again on the client and left the server
  // copy in the page until the swap ran: two <h1>s, and four flaky E2E tests.
  it("keeps the server HTML of a block that is still waiting to be shown", async () => {
    vi.setSystemTime(BUILD);
    const content = renderToString(
      <RenderClockProvider renderedAt={BUILD.getTime()}>
        <DayLabel />
      </RenderClockProvider>,
    );

    vi.setSystemTime(VISIT);
    const container = document.createElement("div");
    container.innerHTML = "<!--$~--><p>Loading</p><!--/$-->";
    document.body.appendChild(container);
    const onRecoverableError = vi.fn();
    await act(async () => {
      hydrateRoot(
        container,
        <RenderClockProvider renderedAt={BUILD.getTime()}>
          <Suspense fallback={<p>Loading</p>}>
            <DayLabel />
          </Suspense>
        </RenderClockProvider>,
        { onRecoverableError },
      );
    });
    expect(container.textContent).toBe("Loading");

    // The swap, as the inline script of the page does it.
    const marker = container.firstChild as Comment & { _reactRetry?: () => void };
    container.querySelector("p")!.outerHTML = content;
    const serverNode = container.querySelector("span");
    marker.data = "$";
    await act(async () => marker._reactRetry?.());

    expect(container.querySelectorAll("span")).toHaveLength(1);
    expect(container.querySelector("span")).toBe(serverNode);
    expect(container.textContent).toBe("2026-12-03");
    expect(onRecoverableError).not.toHaveBeenCalled();
    container.remove();
  });

  it("serves the render time first, then the live clock after mount", () => {
    vi.setSystemTime(VISIT);
    const seen: string[] = [];
    function Spy() {
      const { now, live } = useRenderClock();
      seen.push(`${now.toISOString()} ${live}`);
      return null;
    }
    render(
      <RenderClockProvider renderedAt={BUILD.getTime()}>
        <Spy />
      </RenderClockProvider>,
    );
    expect(seen[0]).toBe(`${BUILD.toISOString()} false`);
    expect(seen.at(-1)).toBe(`${VISIT.toISOString()} true`);
  });

  it("ticks every ten minutes so countdowns and opening hours move", () => {
    vi.setSystemTime(VISIT);
    render(
      <RenderClockProvider renderedAt={BUILD.getTime()}>
        <Stamp />
      </RenderClockProvider>,
    );
    expect(screen.getByTestId("stamp")).toHaveTextContent(`${VISIT.toISOString()} live`);

    // Fake timers move Date along with the timers.
    const later = new Date(VISIT.getTime() + CLOCK_TICK_MS);
    act(() => {
      vi.advanceTimersByTime(CLOCK_TICK_MS);
    });
    expect(screen.getByTestId("stamp")).toHaveTextContent(`${later.toISOString()} live`);
  });

  it("stops ticking on unmount", () => {
    vi.setSystemTime(VISIT);
    const { unmount } = render(
      <RenderClockProvider renderedAt={BUILD.getTime()}>
        <Stamp />
      </RenderClockProvider>,
    );
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  // The date picker reads the time when it opens, in an effect. A new function
  // on each tick would run that effect again and move an open calendar.
  it("read() gives the time at the call and stays one function across ticks", () => {
    vi.setSystemTime(VISIT);
    const seen: Array<() => Date> = [];
    function Spy() {
      seen.push(useRenderClock().read);
      return null;
    }
    render(
      <RenderClockProvider renderedAt={BUILD.getTime()}>
        <Spy />
      </RenderClockProvider>,
    );
    act(() => {
      vi.advanceTimersByTime(CLOCK_TICK_MS);
    });
    expect(seen.length).toBeGreaterThan(2);
    expect(new Set(seen).size).toBe(1);

    vi.setSystemTime(BUILD);
    expect(seen[0]()).toEqual(BUILD);
  });

  it("an override stops the clock for what is below it, and only there", () => {
    vi.setSystemTime(VISIT);
    const mocked = new Date("2026-04-15T06:00:00Z");
    const reads: Date[] = [];
    function Reader() {
      reads.push(useRenderClock().read());
      return null;
    }
    render(
      <RenderClockProvider renderedAt={BUILD.getTime()}>
        <DayLabel />
        <RenderClockOverride now={mocked}>
          <Stamp />
          <Reader />
        </RenderClockOverride>
      </RenderClockProvider>,
    );
    act(() => {
      vi.advanceTimersByTime(CLOCK_TICK_MS);
    });
    expect(screen.getByTestId("stamp")).toHaveTextContent(`${mocked.toISOString()} live`);
    expect(reads.every((read) => read.getTime() === mocked.getTime())).toBe(true);
    expect(screen.getByText("2026-12-03")).toBeInTheDocument();
  });

  // Admin pages and unit tests render cards with no provider: they get the
  // live clock, exactly what `new Date()` gave them before.
  it("falls back to the live clock outside a provider", () => {
    vi.setSystemTime(VISIT);
    render(<Stamp />);
    expect(screen.getByTestId("stamp")).toHaveTextContent(`${VISIT.toISOString()} live`);
  });
});
