import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { makeEvent } from "./helpers/event";

const trackEvent = vi.fn();
vi.mock("@sg-today/analytics", () => ({
  trackEvent: (name: string, params: Record<string, unknown>) => trackEvent(name, params),
}));
vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("en")));
vi.mock("next/image", () => ({
  default: (props: { alt?: string }) => <img alt={props.alt ?? ""} />,
}));

import { EventCard } from "@/components/event-card";

/**
 * The report modal and the mobile "More actions" sheet open from a card whose
 * root is the event's `<a>`. Neither may sit inside it in the DOM:
 * - #290: a sold-out or ended card carries `opacity-70 grayscale-[30%]`. The
 *   filter makes the card the containing block of a `position: fixed` panel
 *   and the opacity fades it, so the panel covers only the card, grey.
 * - #291: a middle click fires `auxclick`, not `click`, and inside the `<a>`
 *   the browser opens the event's page in a new tab.
 * jsdom has no layout, so these pin where the panels render. The E2E specs
 * test18-event-card and test18-mobile-event-card measure them in Chromium.
 */

const SOLD_OUT = makeEvent({ title: "Sold-out gig", is_sold_out: true, is_sold_out_known: true });
const PLAIN = makeEvent({ title: "Plain gig" });

function renderCard(event = PLAIN) {
  const { container } = render(<EventCard event={event} />);
  return container.firstElementChild as HTMLElement;
}

const openReport = () => {
  fireEvent.click(screen.getByRole("button", { name: "Report event issue" }));
  return screen.getByRole("dialog", { name: "Report an issue" });
};
const sheet = () => screen.getByRole("dialog", { name: "Event actions" });
const openSheet = () => {
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  return sheet();
};

/**
 * Whether a click with `button` at `target` follows `link`: the browser does
 * when the target is inside the link and nothing prevented the default.
 */
function follows(link: Element, target: Element, button: 0 | 1): boolean {
  const click = new MouseEvent(button === 0 ? "click" : "auxclick", {
    bubbles: true,
    cancelable: true,
    button,
  });
  target.dispatchEvent(click);
  return link.contains(target) && !click.defaultPrevented;
}

beforeEach(() => trackEvent.mockClear());

describe("#290: panels opened from a dimmed card", () => {
  it("the sold-out card is the dimmed element", () => {
    const card = renderCard(SOLD_OUT);
    expect(card.tagName).toBe("A");
    expect(card.className).toContain("opacity-70");
    expect(card.className).toContain("grayscale-[30%]");
  });

  it("the report modal does not render inside the card", () => {
    const card = renderCard(SOLD_OUT);
    expect(card).not.toContainElement(openReport());
  });

  it("the More actions sheet does not render inside the card", () => {
    const card = renderCard(SOLD_OUT);
    expect(card).not.toContainElement(openSheet());
  });
});

describe("#291: a click inside an open panel does not follow the card link", () => {
  it("in the report modal, left or middle", () => {
    const card = renderCard();
    const dialog = openReport();
    const textarea = screen.getByPlaceholderText("Correct info or extra details (optional)");
    for (const target of [dialog, textarea]) {
      expect(follows(card, target, 0), "left click").toBe(false);
      expect(follows(card, target, 1), "middle click").toBe(false);
    }
  });

  it("in the More actions sheet, left or middle", () => {
    const card = renderCard();
    const sheet = openSheet();
    expect(follows(card, sheet, 1), "middle click on the sheet").toBe(false);
    expect(follows(card, sheet, 0), "left click on the sheet").toBe(false);
  });
});

describe("#351: a click outside the report modal's panel", () => {
  it("closes the modal, and a click inside does not", () => {
    renderCard();
    const panel = openReport();
    fireEvent.click(panel);
    expect(screen.queryByRole("dialog")).toBeInTheDocument();

    // The dimmed backdrop covers the whole layer behind the panel.
    fireEvent.click(panel.previousElementSibling!);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("the More actions sheet by keyboard", () => {
  const share = () => within(sheet()).getByRole("button", { name: "Share event" });
  const cancel = () => within(sheet()).getByRole("button", { name: "Cancel" });
  /** Press Tab where focus is. Returns whether the sheet took the key. */
  const pressTab = (shiftKey = false) =>
    !fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey });

  it("goes round from the last control to the first and back", () => {
    renderCard();
    openSheet();
    expect(share()).toHaveFocus();

    expect(pressTab(true)).toBe(true);
    expect(cancel()).toHaveFocus();
    expect(pressTab()).toBe(true);
    expect(share()).toHaveFocus();
    // The browser moves focus between the other controls.
    expect(pressTab()).toBe(false);
  });

  it("Tab brings back focus that fell to the page, as after a tap on the handle (#556)", () => {
    renderCard();
    openSheet();
    act(() => share().blur());
    expect(pressTab()).toBe(true);
    expect(share()).toHaveFocus();
    act(() => share().blur());
    expect(pressTab(true)).toBe(true);
    expect(cancel()).toHaveFocus();
  });

  it("Escape closes it and focus is back on its button", () => {
    renderCard();
    openSheet();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus();
  });
});

describe("#410: the page behind an open panel does not scroll", () => {
  const scrolls = () => document.body.style.overflow !== "hidden";

  it("while the More actions sheet is open", () => {
    renderCard();
    openSheet();
    expect(scrolls()).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(scrolls()).toBe(true);
  });

  it("when the sheet hands over to the report modal", () => {
    renderCard();
    openSheet();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Report event issue" }));
    expect(screen.getByRole("dialog", { name: "Report an issue" })).toBeInTheDocument();
    expect(scrolls()).toBe(false);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(scrolls()).toBe(true);
  });

  // The sheet has `sm:hidden`, so a phone turned to landscape would leave the
  // page locked with nothing on screen to close. `sm` is 40rem: a px query
  // changes at another width when the browser font size is not 16px.
  it("scrolls again once the screen is too wide for the sheet", () => {
    const widths = new EventTarget();
    vi.stubGlobal("matchMedia", (query: string) =>
      query === "(min-width: 40rem)" ? widths : new EventTarget(),
    );
    renderCard();
    openSheet();
    act(() => void widths.dispatchEvent(new Event("change")));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(scrolls()).toBe(true);
    vi.unstubAllGlobals();
  });
});

// React still bubbles a portalled panel's events up to the card's `onClick`,
// which counts a card click. The panels stop them.
describe("a click inside an open panel is not a card click", () => {
  const cardClicks = () => trackEvent.mock.calls.filter(([name]) => name === "event_card_click");

  it("in the report modal", () => {
    renderCard();
    openReport();
    fireEvent.click(screen.getByRole("button", { name: /Wrong date/ }));
    fireEvent.click(screen.getByRole("dialog", { name: "Report an issue" }));
    expect(cardClicks()).toEqual([]);
  });

  it("in the More actions sheet", () => {
    renderCard();
    fireEvent.click(openSheet());
    expect(cardClicks()).toEqual([]);
  });

  it("control: a click on the card itself is one", () => {
    renderCard();
    fireEvent.click(screen.getByRole("heading", { name: "Plain gig" }));
    expect(cardClicks()).toHaveLength(1);
  });
});
