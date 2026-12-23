import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { makeEvent } from "./helpers/event";

const trackEvent = vi.fn();
vi.mock("@sg-today/analytics", () => ({
  trackEvent: (name: string, params: Record<string, unknown>) => trackEvent(name, params),
}));
let locale: "en" | "zh" = "en";
vi.mock("next-intl", async () => {
  const { nextIntl } = await import("./helpers/intl");
  const intl = { en: await nextIntl("en"), zh: await nextIntl("zh") };
  return {
    useLocale: () => locale,
    useTranslations: (namespace?: string) => intl[locale].useTranslations(namespace),
  };
});
vi.mock("next/image", () => ({
  default: (props: { alt?: string }) => <img alt={props.alt ?? ""} />,
}));

import { EventCard } from "@/components/event-card";
import { RenderClockOverride } from "@/lib/render-clock";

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

beforeEach(() => {
  trackEvent.mockClear();
  localStorage.clear();
  locale = "en";
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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

/**
 * The card's own buttons sit inside its link, so a click on one must neither
 * open the event's page nor count as a click on the card. `press` checks the
 * first for every button these tests use, and `sent` is every analytics event
 * of a test, so a stray `event_card_click` fails it.
 */
function press(target: HTMLElement) {
  // False when a handler prevented the browser's own move.
  expect(fireEvent.click(target), `"${target.outerHTML}" follows the link`).toBe(false);
}
const button = (name: string) => screen.getByRole("button", { name });
const sent = () => trackEvent.mock.calls;

/** Catches what the card hands to the browser: new tabs and downloaded files. */
function stubBrowser() {
  const opened = vi.fn();
  vi.stubGlobal("open", opened);
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
    function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    },
  );
  // jsdom has neither.
  URL.createObjectURL = () => "blob:ics";
  URL.revokeObjectURL = () => {};
  return { opened, downloads };
}

const ABOUT = { event_title: "Plain gig", event_source: "sistic" };
const CALENDAR_OPEN = ["calendar_open", ABOUT];
const calendarAdd = (calendar_type: string) => [
  "calendar_add",
  { event_title: "Plain gig", calendar_type },
];
const shareEvent = (method: string) => [
  "share_event",
  { ...ABOUT, event_category: "music", method },
];
const SHARED_URL =
  "https://example.com/event?utm_source=whatsapp_share&utm_medium=social&utm_campaign=share";

describe("Save", () => {
  // One button in the phone row, one in the desktop row.
  it.each([0, 1])("button %i saves, then removes", (index) => {
    renderCard();
    press(screen.getAllByRole("button", { name: "Save event" })[index]);
    const saved = screen.getAllByRole("button", { name: "Remove from saved" });
    expect(saved.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "true"]);
    press(saved[index]);
    const unsaved = screen.getAllByRole("button", { name: "Save event" });
    expect(unsaved.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false"]);

    const about = { ...ABOUT, event_id: "1", event_category: "music" };
    expect(sent()).toEqual([
      ["event_save", { ...about, saved_count: 1 }],
      ["event_unsave", { ...about, saved_count: 0 }],
    ]);
  });
});

describe("Report on desktop", () => {
  it("opens the modal, and closing it gives focus back to the flag", () => {
    renderCard();
    const flag = button("Report event issue");
    act(() => flag.focus());
    press(flag);
    expect(sent()).toEqual([["open_report", ABOUT]]);
    expect(screen.getByRole("dialog", { name: "Report an issue" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(flag).toHaveFocus();
  });

  it("names the day by the page's clock", () => {
    const tomorrow = makeEvent({
      source: "eventbrite",
      start_time: "2026-04-15T14:00:00+08:00",
      end_time: null,
    });
    render(
      <RenderClockOverride now={new Date("2026-04-14T10:00:00+08:00")}>
        <EventCard event={tomorrow} />
      </RenderClockOverride>,
    );
    expect(openReport()).toHaveTextContent("Wed, 15 Apr · 2:00 pm");
  });

  it("stays open with what was typed when the list hands the card a new row", () => {
    const { rerender } = render(<EventCard event={PLAIN} />);
    const details = () => within(screen.getByRole("dialog")).getByRole("textbox");
    openReport();
    fireEvent.change(details(), { target: { value: "typed" } });
    rerender(<EventCard event={{ ...PLAIN }} />);
    expect(details()).toHaveValue("typed");
  });
});

describe("Add to Calendar on desktop", () => {
  const isOpen = () => screen.queryByRole("button", { name: "Add to Google Calendar" }) !== null;

  it("its button opens the menu and closes it, and only opening is reported", () => {
    renderCard();
    press(button("Add to Calendar"));
    expect(isOpen()).toBe(true);
    press(button("Add to Calendar"));
    expect(isOpen()).toBe(false);
    expect(sent()).toEqual([CALENDAR_OPEN]);
    press(button("Add to Calendar"));
    expect(isOpen()).toBe(true);
    expect(sent()).toEqual([CALENDAR_OPEN, CALENDAR_OPEN]);
  });

  it("a press outside closes the menu, a press on it does not", () => {
    renderCard();
    press(button("Add to Calendar"));
    fireEvent.mouseDown(button("Download .ics file"));
    fireEvent.mouseDown(button("Add to Calendar"));
    expect(isOpen()).toBe(true);
    fireEvent.mouseDown(screen.getByRole("heading", { name: "Plain gig" }));
    expect(isOpen()).toBe(false);
  });

  // Safari does not focus a button on click, so there the key goes to the page.
  it.each([
    ["on the page", () => document.body],
    ["in the menu", () => button("Add to Google Calendar")],
  ])("Escape with focus %s closes the menu, and focus is on its button (#565)", (_, focused) => {
    renderCard();
    press(button("Add to Calendar"));
    focused().focus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(isOpen()).toBe(false);
    expect(button("Add to Calendar")).toHaveFocus();
  });

  it("Escape closes the menu and leaves focus on a control outside it", () => {
    renderCard();
    press(button("Add to Calendar"));
    const share = button("Share event");
    share.focus();
    fireEvent.keyDown(share, { key: "Escape" });
    expect(isOpen()).toBe(false);
    expect(share).toHaveFocus();
  });

  it("Tab does not close the menu", () => {
    renderCard();
    press(button("Add to Calendar"));
    fireEvent.keyDown(button("Add to Calendar"), { key: "Tab" });
    expect(isOpen()).toBe(true);
  });

  it("once the menu is closed, Escape does not move focus", () => {
    renderCard();
    press(button("Add to Calendar"));
    press(button("Add to Calendar"));
    button("Add to Calendar").blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(document.body).toHaveFocus();
  });

  it("its button says whether the menu is open, and names it (#565)", () => {
    renderCard();
    const calendar = button("Add to Calendar");
    expect(calendar).toHaveAttribute("aria-expanded", "false");
    press(calendar);
    expect(calendar).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(calendar.getAttribute("aria-controls")!)).toContainElement(
      button("Add to Google Calendar"),
    );
    press(calendar);
    expect(calendar).toHaveAttribute("aria-expanded", "false");
  });

  it("Google Calendar opens a tab, the .ics file downloads, and each closes the menu", () => {
    const { opened, downloads } = stubBrowser();
    renderCard();
    press(button("Add to Calendar"));
    press(button("Add to Google Calendar"));
    expect(isOpen()).toBe(false);
    expect(opened.mock.calls).toEqual([
      [expect.stringContaining("https://calendar.google.com/"), "_blank", "noopener"],
    ]);

    press(button("Add to Calendar"));
    press(button("Download .ics file"));
    expect(isOpen()).toBe(false);
    expect(downloads).toEqual(["Plain-gig.ics"]);
    expect(sent()).toEqual([
      CALENDAR_OPEN,
      calendarAdd("google"),
      CALENDAR_OPEN,
      calendarAdd("ics"),
    ]);
  });
});

describe("Share", () => {
  it("uses the browser's share sheet, and reports a dismissed one", async () => {
    const share = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("no"));
    vi.stubGlobal("navigator", { share });
    renderCard();
    press(button("Share event"));
    await act(async () => {});
    expect(share.mock.calls).toEqual([
      [{ title: "Plain gig", text: `Plain gig\n${SHARED_URL}`, url: SHARED_URL }],
    ]);
    expect(sent()).toEqual([shareEvent("native")]);

    press(button("Share event"));
    await act(async () => {});
    expect(sent().slice(1)).toEqual([
      shareEvent("native"),
      ["share_cancel", { event_title: "Plain gig", method: "native" }],
    ]);
  });

  it("opens WhatsApp in a browser without one", () => {
    const { opened } = stubBrowser();
    renderCard();
    press(button("Share event"));
    const text = encodeURIComponent(`Plain gig\n${SHARED_URL}`);
    expect(opened.mock.calls).toEqual([[`https://wa.me/?text=${text}`, "_blank", "noopener"]]);
    expect(sent()).toEqual([shareEvent("whatsapp")]);
  });

  it("never shares a script address", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share });
    renderCard(makeEvent({ title: "Odd link", source_url: "javascript:alert(1)" }));
    press(button("Share event"));
    await act(async () => {});
    expect(share.mock.calls[0][0].url).toMatch(/^https:/);
  });
});

describe("the More actions sheet's own buttons", () => {
  const more = () => button("More actions");
  const inSheet = (name: string) => within(sheet()).getByRole("button", { name });
  /** No panel is open and focus is back on the sheet's button. */
  const expectClosed = () => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(more()).toHaveAttribute("aria-expanded", "false");
    expect(more()).toHaveFocus();
  };

  it("its trigger opens it, and nothing is reported", () => {
    renderCard();
    expect(more()).toHaveAttribute("aria-expanded", "false");
    press(more());
    expect(sheet()).toBeInTheDocument();
    expect(more()).toHaveAttribute("aria-expanded", "true");
    expect(sent()).toEqual([]);
  });

  it("share and both calendar actions do what the desktop ones do, and close the sheet", () => {
    const { opened, downloads } = stubBrowser();
    renderCard();
    for (const name of ["Share event", "Add to Google Calendar", "Download .ics file"]) {
      press(more());
      press(inSheet(name));
      expectClosed();
    }
    expect(opened.mock.calls.map(([url]) => new URL(url).hostname)).toEqual([
      "wa.me",
      "calendar.google.com",
    ]);
    expect(downloads).toEqual(["Plain-gig.ics"]);
    expect(sent()).toEqual([shareEvent("whatsapp"), calendarAdd("google"), calendarAdd("ics")]);
  });

  it("Cancel and a click on the dimmed page close it, a click on the sheet does not", () => {
    renderCard();
    press(more());
    press(inSheet("Cancel"));
    expectClosed();

    press(more());
    fireEvent.click(inSheet("Cancel").parentElement!);
    expect(sheet()).toBeInTheDocument();
    fireEvent.click(sheet().firstElementChild!);
    expectClosed();
    expect(sent()).toEqual([]);
  });

  it("Report leaves only the modal, and closing that gives focus back to the sheet's button", () => {
    renderCard();
    press(more());
    press(inSheet("Report event issue"));
    expect(screen.getAllByRole("dialog")).toEqual([
      screen.getByRole("dialog", { name: "Report an issue" }),
    ]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expectClosed();
    expect(sent()).toEqual([
      ["open_report", ABOUT],
      ["report_event_close", { ...ABOUT, submitted: false }],
    ]);
  });
});

describe("the names a screen reader reads", () => {
  const names = (root: HTMLElement) =>
    Array.from(root.querySelectorAll("button"), (b) => b.getAttribute("aria-label") ?? b.innerHTML);

  // "Add to Calendar" is English on /zh too: #69 D10 keeps it.
  it.each([
    {
      language: "en" as const,
      save: "Save event",
      more: "More actions",
      sheetName: "Event actions",
      report: "Report event issue",
      calendars: ["Add to Google Calendar", "Download .ics file"],
      share: "Share event",
      cancel: "Cancel",
    },
    {
      language: "zh" as const,
      save: "收藏活动",
      more: "更多操作",
      sheetName: "活动操作",
      report: "反馈错误",
      calendars: ["添加到 Google 日历", "下载 .ics 文件"],
      share: "分享活动",
      cancel: "取消",
    },
  ])("in $language", ({ language, save, more, sheetName, report, calendars, share, cancel }) => {
    locale = language;
    const card = renderCard();
    expect(names(card)).toEqual([save, more, save, report, "Add to Calendar", share]);
    press(button("Add to Calendar"));
    expect(names(card)).toEqual([save, more, save, report, "Add to Calendar", ...calendars, share]);
    press(button("Add to Calendar"));
    press(button(more));
    expect(names(screen.getByRole("dialog", { name: sheetName }))).toEqual([
      share,
      ...calendars,
      report,
      cancel,
    ]);
  });
});
