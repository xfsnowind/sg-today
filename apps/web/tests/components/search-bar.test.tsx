import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

const replace = vi.fn();
let mockPathname = "/";
const mockSearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => mockPathname,
  useSearchParams: () => mockSearchParams,
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => {
    const flat: Record<string, string> = {
      placeholder: "Search events...",
      ariaLabel: "Search events",
      clearAriaLabel: "Clear search",
      openAriaLabel: "Open search",
      tapOutsideToClose: "Tap outside to close",
    };
    return flat[key] ?? key;
  },
}));

vi.mock("@sg-today/analytics", () => ({ trackEvent: vi.fn() }));

import { SearchBar } from "@/components/search-bar";

// The self-routing path (no onSearch prop — SearchBar lives in the root
// layout nav). Where a search lands depends on the page:
// - /exhibitions has its own client-side search → stay put, update ?search=
// - everything else routes to the locale-aware home page (the only other
//   results surface) — including keeping the /zh prefix, which the old
//   hardcoded `/` target dropped.
async function typeAndSettle(term: string) {
  const input = screen.getAllByRole("searchbox", { name: /search events/i })[0];
  await act(async () => {
    fireEvent.change(input, { target: { value: term } });
    await vi.advanceTimersByTimeAsync(350); // past the 300ms debounce
  });
}

describe("<SearchBar> self-routing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    replace.mockClear();
    for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays on /exhibitions and updates ?search= in place", async () => {
    mockPathname = "/exhibitions";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(replace).toHaveBeenCalledWith("/exhibitions?search=jazz", { scroll: false });
  });

  it("stays on /zh/exhibitions for the Chinese locale", async () => {
    mockPathname = "/zh/exhibitions";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(replace).toHaveBeenCalledWith("/zh/exhibitions?search=jazz", { scroll: false });
  });

  it("routes other pages to the home page", async () => {
    mockPathname = "/about";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(replace).toHaveBeenCalledWith("/?search=jazz", { scroll: false });
  });

  it("keeps the /zh prefix when routing home from a Chinese page", async () => {
    mockPathname = "/zh/about";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(replace).toHaveBeenCalledWith("/zh?search=jazz", { scroll: false });
  });

  it("home page keeps its existing behaviour", async () => {
    mockPathname = "/";
    render(<SearchBar />);
    await typeAndSettle("jazz");
    expect(replace).toHaveBeenCalledWith("/?search=jazz", { scroll: false });
  });

  it("clearing the search removes the param but keeps the page", async () => {
    mockPathname = "/exhibitions";
    mockSearchParams.set("search", "jazz");
    render(<SearchBar />);
    const clearBtn = screen.getAllByRole("button", { name: /clear search/i })[0];
    await act(async () => {
      fireEvent.click(clearBtn);
    });
    expect(replace).toHaveBeenCalledWith("/exhibitions", { scroll: false });
  });
});
