/**
 * The search box sends `search` with whatever it holds after a 300 ms pause,
 * and writes the same text into the page URL as `?search=`, which every later
 * app event carries as `page_location`. Someone copying an NRIC or a phone
 * number who stops part-way sends the part typed so far (#366). GA4 must get
 * neither, while the box and the address bar keep what was typed.
 *
 * These go through the real SearchBar, `trackEvent` and GA4 provider. Only
 * `window.gtag`, the gtag.js queue, is replaced by a recorder, and a stubbed
 * `fetch` fails the test if anything reaches for the network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) =>
    ({ ariaLabel: "Search events", clearAriaLabel: "Clear search" })[key] ?? key,
}));

import { createGA4Provider, setProvider } from "@sg-today/analytics";
import { SearchBar } from "@/components/search-bar";

let gtag: ReturnType<typeof vi.fn>;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  gtag = vi.fn();
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  window.gtag = gtag;
  setProvider(createGA4Provider());
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  delete window.gtag;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** The parameters of the one `name` event gtag was handed. */
const sentOnce = (name: string) => {
  const calls = gtag.mock.calls.filter(([command, n]) => command === "event" && n === name);
  expect(calls).toHaveLength(1);
  return calls[0][2] as Record<string, unknown>;
};

describe("a number or an email half-typed into the search box when the 300 ms pause fires", () => {
  it.each([
    ["S123456", "[redacted]"],
    ["9123456", "[redacted]"],
    ["9123 456", "[redacted]"],
    ["+65 9123 456", "+65 [redacted]"],
    ["john.tan@gmail", "[redacted]"],
  ])("never reaches GA4: %s", async (typed, redacted) => {
    render(<SearchBar />);
    const input = screen.getAllByRole("searchbox", { name: "Search events" })[0];
    await act(async () => {
      fireEvent.change(input, { target: { value: typed } });
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(new URLSearchParams(window.location.search).get("search")).toBe(typed);

    // The clear button sends its event while the URL still holds the number.
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Clear search" })[0]);
    });

    expect(sentOnce("search")).toEqual({ search_term: redacted });
    // gtag.js adds the page URL as typed to an event that names none, so this
    // one must name it, redacted.
    const cleared = sentOnce("search_clear");
    expect(cleared).toHaveProperty("page_location");
    expect(new URL(String(cleared.page_location)).searchParams.get("search")).toBe(redacted);
    const everything = JSON.stringify(gtag.mock.calls);
    for (const part of typed.match(/\d{3,}|[^\s@]+(?=@)/g)!) expect(everything).not.toContain(part);
  });
});
