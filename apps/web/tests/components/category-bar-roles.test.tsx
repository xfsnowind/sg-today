import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

// #412: the category bar declared role="tablist" with role="tab" pills, so a
// screen reader announced "tab 1 of 9" and a user pressed the arrow keys the
// pattern promises — and nothing moved. The controls filter a list, there is
// no tabpanel, and the More disclosure sat inside the tablist, which may hold
// nothing but tabs. Either fix passes this test: a real tab pattern (roving
// tabindex + arrow keys), or a labelled group of toggle buttons.
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
  },
);

import { CategoryTabs } from "@/components/category-tabs";

describe("#412: the category bar keeps the contract its roles promise", () => {
  // jsdom has no layout, so all 9 categories fit and no More button renders.
  it("a declared tablist answers ArrowRight and keeps only the selected tab in the Tab order", () => {
    render(<CategoryTabs active="all" onChange={() => {}} />);
    if (!screen.queryByRole("tablist")) {
      const buttons = screen.getAllByRole("button");
      expect(
        buttons.every((b) => b.hasAttribute("aria-pressed") || b.hasAttribute("aria-expanded")),
      ).toBe(true);
      return;
    }
    const tabs = screen.getAllByRole("tab");
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs.slice(1).every((t) => t.tabIndex === -1)).toBe(true);
  });

  it("names the group and marks the active filter as pressed", () => {
    render(<CategoryTabs active="music" onChange={() => {}} />);
    expect(screen.getByRole("group", { name: "eventCategoriesAriaLabel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /\bmusic\b/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /\ball\b/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.queryAllByRole("tab")).toEqual([]);
  });
});
