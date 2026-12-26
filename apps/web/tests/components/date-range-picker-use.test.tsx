/**
 * What a visitor can do with the date range picker, and what analytics hears of
 * it: the flows date-range-picker.test.tsx does not cover. Each surface runs
 * with the props its page passes and the site's own copy, in both languages.
 */
import { act, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDayRange } from "@sg-today/types";

const site = vi.hoisted(() => ({ locale: "en" as "en" | "zh" }));
vi.mock("next-intl", async () => {
  const { nextIntl } = await import("../helpers/intl");
  const copy = { en: await nextIntl("en"), zh: await nextIntl("zh") };
  return {
    useLocale: () => site.locale,
    useTranslations: (namespace?: string) => copy[site.locale].useTranslations(namespace),
  };
});

let events: [string, Record<string, unknown>][] = [];
vi.mock("@sg-today/analytics", () => ({
  trackEvent: (name: string, params: Record<string, unknown>) => events.push([name, params]),
}));

import { DateRangePicker } from "@/components/date-range-picker";
import { RenderClockOverride, RenderClockProvider } from "@/lib/render-clock";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

type Range = ReturnType<typeof parseDayRange>;
type PickerProps = React.ComponentProps<typeof DateRangePicker>;
type Surface = Omit<PickerProps, "value" | "onChange">;

const HOME: Surface = {
  i18nNamespace: "dateRange",
  analyticsPrefix: "date_range",
  disablePast: true,
  maxAheadDays: 30,
  triggerVariant: "pill",
  showPresets: false,
};
const EXHIBITIONS: Surface = {
  i18nNamespace: "exhibitions.visitDate",
  analyticsPrefix: "visit_date",
  disablePast: true,
  maxAheadDays: 30,
};
const CONCERTS: Surface = {
  i18nNamespace: "concerts.datePicker",
  analyticsPrefix: "concerts_date",
  disablePast: true,
  maxAheadDays: 180,
  showPresets: false,
};
const COPY = {
  en: {
    home: en.dateRange,
    exhibitions: en.exhibitions.visitDate,
    concerts: en.concerts.datePicker,
  },
  zh: {
    home: zh.dateRange,
    exhibitions: zh.exhibitions.visitDate,
    concerts: zh.concerts.datePicker,
  },
};

// Wednesday 15 April 2026, 14:00 SGT.
const NOW = new Date("2026-04-15T06:00:00Z");
const range = (from: string | null, to: string | null) => parseDayRange(from, to);
const EMPTY = range(null, null);

let committed: Range[] = [];
let setValue: (next: Range) => void = () => {};

/** A page as the pickers' pages are: it holds the range and hands it back. */
function Page({ surface, initial }: { surface: Surface; initial: Range }) {
  const [value, set] = useState(initial);
  setValue = set;
  return (
    <>
      <DateRangePicker
        {...surface}
        value={value}
        onChange={(next) => {
          committed.push(next);
          set(next);
        }}
      />
      <button type="button">Elsewhere</button>
      <input type="search" aria-label="Search events" />
    </>
  );
}

function openPage(surface = HOME, initial = EMPTY, now = NOW) {
  return render(
    <RenderClockOverride now={now}>
      <Page surface={surface} initial={initial} />
    </RenderClockOverride>,
  );
}

const trigger = () => screen.getByRole("button", { expanded: false });
const dialog = () => screen.getByRole("dialog");
const closed = () => screen.queryByRole("dialog") === null;
const button = (name: string) => within(dialog()).getByRole("button", { name });
const day = (name: string) => button(`${name} 2026`);
const click = (el: Element) => fireEvent.click(el);
const pressedDays = () =>
  within(dialog())
    .queryAllByRole("button", { pressed: true })
    .map((el) => el.getAttribute("aria-label"));
/** The days with the range's band behind them. */
const shadedDays = () =>
  within(dialog())
    .getAllByRole("button", { name: /^\d+ \w+ \d{4}$/ })
    .filter((el) => el.parentElement!.className.includes("/10"))
    .map((el) => el.textContent);

/** Opens the picker and waits until focus is in it, as it is for a person. */
async function openPicker() {
  click(trigger());
  await waitFor(() => expect(dialog()).toHaveFocus());
}

beforeEach(() => {
  site.locale = "en";
  events = [];
  committed = [];
});

describe("what analytics hears", () => {
  const LEAVE: [string, () => void, string[]][] = [
    ["Cancel", () => click(button("Cancel")), ["date_range_cancel"]],
    ["Escape", () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }), []],
    ["a press outside", () => fireEvent.pointerDown(screen.getByText("Elsewhere")), []],
    ["the backdrop", () => click(dialog().previousElementSibling!), []],
    ["the trigger", () => click(screen.getByRole("button", { expanded: true })), []],
  ];
  it.each(LEAVE)("%s closes and drops the draft", async (_way, leave, reported) => {
    openPage(HOME, range("2026-04-18", "2026-04-19"));
    await openPicker();
    click(day("25 April"));
    leave();
    expect(closed()).toBe(true);
    expect(committed).toEqual([]);
    expect(events).toEqual([["date_range_open", {}], ...reported.map((name) => [name, {}])]);
    expect(trigger()).toHaveTextContent("18 Apr → 19 Apr");
  });

  it("a press inside the dialog keeps it open", async () => {
    openPage();
    await openPicker();
    fireEvent.pointerDown(within(dialog()).getByRole("heading"));
    expect(closed()).toBe(false);
  });

  it("Clear commits the empty range at once", async () => {
    openPage(CONCERTS, range("2026-04-18", null));
    await openPicker();
    click(day("25 April"));
    click(button("Clear"));
    expect(closed()).toBe(true);
    expect(committed).toEqual([EMPTY]);
    expect(events).toEqual([
      ["concerts_date_open", {}],
      ["concerts_date_clear", {}],
    ]);
  });

  it("Clear is off only when neither the page nor the draft has a day", async () => {
    openPage();
    await openPicker();
    expect(button("Clear")).toBeDisabled();
    click(day("25 April"));
    expect(button("Clear")).toBeEnabled();
  });

  it.each([
    ["Today", { from: "2026-04-15", to: "2026-04-15" }, 0, "today"],
    ["This weekend", { from: "2026-04-18", to: "2026-04-19" }, 1, "weekend"],
    ["Next 7 days", { from: "2026-04-15", to: "2026-04-22" }, 7, "next7"],
    ["Next 30 days", { from: "2026-04-15", to: "2026-05-15" }, 30, "next30"],
  ])("the preset %s", async (name, days, nights, preset) => {
    openPage(EXHIBITIONS);
    await openPicker();
    click(button(name));
    click(button("Apply"));
    expect(committed).toEqual([days]);
    expect(events).toEqual([
      ["visit_date_open", {}],
      ["visit_date_apply", { ...days, nights, preset }],
    ]);
  });

  it.each([
    ["Saturday", "2026-04-18T06:00:00Z", { from: "2026-04-18", to: "2026-04-19" }],
    ["Sunday", "2026-04-19T06:00:00Z", { from: "2026-04-25", to: "2026-04-26" }],
  ])("This weekend picked on a %s", async (_day, now, days) => {
    openPage(EXHIBITIONS, EMPTY, new Date(now));
    await openPicker();
    click(button("This weekend"));
    click(button("Apply"));
    expect(committed).toEqual([days]);
  });

  it.each([
    [["20 April"], EMPTY, { from: "2026-04-20", to: "" }, 0, "custom"],
    [["17 April", "20 April"], EMPTY, { from: "2026-04-17", to: "2026-04-20" }, 3, "custom"],
    [
      ["17 April"],
      range(null, "2026-04-20"),
      { from: "2026-04-17", to: "2026-04-20" },
      3,
      "custom",
    ],
    // The weekend tapped day by day counts as the preset, also where none is shown.
    [["18 April", "19 April"], EMPTY, { from: "2026-04-18", to: "2026-04-19" }, 1, "weekend"],
  ])("the days %j", async (taps, initial, days, nights, preset) => {
    openPage(HOME, initial);
    await openPicker();
    for (const name of taps) click(day(name));
    click(button("Apply"));
    expect(events.at(-1)).toEqual(["date_range_apply", { ...days, nights, preset }]);
    expect(committed).toEqual([{ from: days.from, to: days.to || null }]);
  });
});

describe("picking days", () => {
  it("a third tap starts a new range", async () => {
    openPage();
    await openPicker();
    for (const name of ["18 April", "20 April", "22 April"]) click(day(name));
    expect(pressedDays()).toEqual(["22 April 2026"]);
  });

  it("a tap on the last day of an until-only range makes it one day", async () => {
    openPage(HOME, range(null, "2026-04-20"));
    await openPicker();
    expect(pressedDays()).toEqual(["20 April 2026"]);
    click(day("20 April"));
    click(button("Apply"));
    expect(committed).toEqual([range("2026-04-20", "2026-04-20")]);
  });

  it("shades the days between the two ends, and up to the pointer before the second tap", async () => {
    openPage();
    await openPicker();
    click(day("18 April"));
    expect(shadedDays()).toEqual([]);
    fireEvent.mouseEnter(day("20 April"));
    expect(shadedDays()).toEqual(["18", "19", "20"]);
    fireEvent.mouseLeave(day("20 April"));
    expect(shadedDays()).toEqual([]);
    fireEvent.mouseEnter(day("16 April"));
    expect(shadedDays()).toEqual([]);

    click(day("21 April"));
    fireEvent.mouseEnter(day("25 April"));
    expect(shadedDays()).toEqual(["18", "19", "20", "21"]);
  });
});

describe("what a new opening shows", () => {
  it("the page's range and its month, not what was tapped before Cancel", async () => {
    openPage(HOME, range("2026-04-18", "2026-04-19"));
    await openPicker();
    click(day("21 April"));
    fireEvent.mouseEnter(day("25 April"));
    click(button("Next month"));
    click(button("Cancel"));

    await openPicker();
    expect(dialog()).toHaveTextContent("April 2026");
    expect(pressedDays()).toEqual(["18 April 2026", "19 April 2026"]);
    expect(shadedDays()).toEqual(["18", "19"]);
    expect(button("Apply")).toBeDisabled();
  });

  it("a range the page took while the picker was closed", async () => {
    openPage(HOME, range("2026-04-18", "2026-04-19"));
    act(() => setValue(range("2026-05-02", null)));
    await openPicker();
    expect(dialog()).toHaveTextContent("May 2026");
    expect(pressedDays()).toEqual(["2 May 2026"]);
  });

  // A click that React replays while the page hydrates opens the picker before
  // the page has read its URL. The URL's range comes one render later.
  it("a range the page takes while the picker is open replaces the draft", async () => {
    openPage();
    await openPicker();
    click(day("18 April"));
    act(() => setValue(range("2026-05-02", "2026-05-03")));
    expect(dialog()).toHaveTextContent("May 2026");
    expect(pressedDays()).toEqual(["2 May 2026", "3 May 2026"]);
    expect(button("Apply")).toBeDisabled();
    expect(dialog()).toHaveFocus();
  });
});

describe("paging months", () => {
  it("/concerts reaches 180 days ahead", async () => {
    openPage(CONCERTS);
    await openPicker();
    for (const month of ["May", "June", "July", "August", "September", "October"]) {
      click(button("Next month"));
      expect(dialog()).toHaveTextContent(`${month} 2026`);
    }
    expect(button("Next month")).toBeDisabled();
    expect(day("12 October")).toBeEnabled();
    expect(day("13 October")).toBeDisabled();
  });

  it("goes over the end of the year and back", async () => {
    openPage(HOME, EMPTY, new Date("2026-12-20T06:00:00Z"));
    await openPicker();
    click(button("Next month"));
    expect(dialog()).toHaveTextContent("January 2027");
    expect(button("19 January 2027")).toBeEnabled();
    expect(button("20 January 2027")).toBeDisabled();
    click(button("Previous month"));
    expect(dialog()).toHaveTextContent("December 2026");
  });

  it("a range outside the window opens on its own month and pages toward the window", async () => {
    openPage(HOME, range("2026-02-10", "2026-02-11"));
    await openPicker();
    expect(dialog()).toHaveTextContent("February 2026");
    expect(button("Previous month")).toBeDisabled();
    click(button("Next month"));
    expect(dialog()).toHaveTextContent("March 2026");
    click(button("Cancel"));

    act(() => setValue(range("2026-08-01", null)));
    await openPicker();
    expect(dialog()).toHaveTextContent("August 2026");
    expect(button("Next month")).toBeDisabled();
    click(button("Previous month"));
    expect(dialog()).toHaveTextContent("July 2026");
  });

  // #555: month arithmetic wrote year 50 as "50-02", and the page went down.
  it("a URL with a year below 1000 pages from this month", async () => {
    openPage(HOME, range("0050-01-01", null));
    await openPicker();
    click(button("Next month"));
    expect(dialog()).toHaveTextContent("May 2026");
  });
});

describe("the keyboard", () => {
  const user = userEvent.setup();

  it.each([
    ["Escape", () => user.keyboard("{Escape}")],
    ["Cancel", () => user.click(button("Cancel"))],
    ["Clear", () => user.click(button("Clear"))],
    [
      "Apply",
      async () => {
        await user.click(day("25 April"));
        await user.click(button("Apply"));
      },
    ],
  ])("focus is back on the trigger after %s", async (_way, leave) => {
    openPage(HOME, range("2026-04-18", null));
    await openPicker();
    await leave();
    expect(closed()).toBe(true);
    expect(trigger()).toHaveFocus();
  });

  it("a click elsewhere keeps the focus it moved", async () => {
    openPage();
    await openPicker();
    await user.click(screen.getByText("Elsewhere"));
    expect(closed()).toBe(true);
    expect(screen.getByText("Elsewhere")).toHaveFocus();
  });

  it("Tab and Shift+Tab go round inside the dialog", async () => {
    openPage(HOME, range("2026-04-18", null), new Date("2026-04-15T06:00:00Z"));
    await openPicker();
    // Previous month is off in the first month, and Apply until the draft changes.
    await user.tab();
    expect(button("Next month")).toHaveFocus();
    await user.tab({ shift: true });
    expect(button("Cancel")).toHaveFocus();
    await user.tab();
    expect(button("Next month")).toHaveFocus();
    await user.tab();
    expect(day("15 April")).toHaveFocus();

    act(() => dialog().focus());
    await user.tab({ shift: true });
    expect(button("Cancel")).toHaveFocus();
  });

  it("Tab brings back focus that fell to the page", async () => {
    openPage();
    await openPicker();
    act(() => dialog().blur());
    expect(document.body).toHaveFocus();
    await user.tab();
    expect(button("Next month")).toHaveFocus();
    act(() => button("Next month").blur());
    await user.tab({ shift: true });
    expect(button("Cancel")).toHaveFocus();
  });

  it("Enter picks the focused day while there is nothing to apply, then applies", async () => {
    openPage();
    await openPicker();
    act(() => day("18 April").focus());
    await user.keyboard("{Enter}");
    expect(pressedDays()).toEqual(["18 April 2026"]);
    await user.keyboard("{Enter}");
    expect(closed()).toBe(true);
    expect(committed).toEqual([range("2026-04-18", null)]);
    expect(events).toEqual([
      ["date_range_open", {}],
      ["date_range_apply", { from: "2026-04-18", to: "", nights: 0, preset: "custom" }],
    ]);
  });

  it("Space picks days and never applies", async () => {
    openPage();
    await openPicker();
    act(() => day("18 April").focus());
    await user.keyboard(" ");
    act(() => day("19 April").focus());
    await user.keyboard(" ");
    expect(pressedDays()).toEqual(["18 April 2026", "19 April 2026"]);
    expect(committed).toEqual([]);
  });

  it("Enter on a month button or a preset only presses it", async () => {
    openPage(EXHIBITIONS);
    await openPicker();
    act(() => button("Next 7 days").focus());
    await user.keyboard("{Enter}");
    expect(pressedDays()).toEqual(["15 April 2026", "22 April 2026"]);
    act(() => button("Next month").focus());
    await user.keyboard("{Enter}");
    expect(dialog()).toHaveTextContent("May 2026");
    expect(committed).toEqual([]);
  });

  it("Enter applies when focus fell to the page, and does nothing once closed", async () => {
    openPage();
    await openPicker();
    click(day("18 April"));
    act(() => (document.activeElement as HTMLElement).blur());
    await user.keyboard("{Enter}");
    expect(closed()).toBe(true);
    expect(committed).toEqual([range("2026-04-18", null)]);

    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(committed).toHaveLength(1);
    expect(events).toHaveLength(2);
  });

  // The "/" shortcut moves focus to the nav's search box and leaves the picker open.
  it("Enter in the search box leaves the draft alone (#557)", async () => {
    openPage();
    await openPicker();
    click(day("18 April"));
    act(() => screen.getByRole("searchbox", { name: "Search events" }).focus());
    await user.keyboard("{Enter}");
    expect(committed).toEqual([]);
    expect(pressedDays()).toEqual(["18 April 2026"]);
  });

  it("Enter does not apply a range outside the window", async () => {
    openPage(HOME, range("2026-02-10", "2026-04-20"));
    await openPicker();
    act(() => setValue(range("2026-02-10", null)));
    await user.keyboard("{Enter}");
    expect(closed()).toBe(false);
    expect(committed).toEqual([]);
  });
});

describe("where the dialog sits", () => {
  const original = { width: window.innerWidth, matchMedia: window.matchMedia };
  let queries: EventTarget[] = [];

  function setWidth(width: number) {
    Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
    act(() => {
      for (const query of queries) query.dispatchEvent(new Event("change"));
      window.dispatchEvent(new Event("resize"));
    });
  }

  beforeEach(() => {
    queries = [];
    window.matchMedia = ((query: string) => {
      const min = Number(/^\(min-width: (\d+)px\)$/.exec(query)![1]);
      const list = Object.defineProperty(new EventTarget(), "matches", {
        get: () => window.innerWidth >= min,
      });
      queries.push(list);
      return list;
    }) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = original.matchMedia;
    Object.defineProperty(window, "innerWidth", { value: original.width, configurable: true });
  });

  function placeTrigger(left: number, bottom: number) {
    trigger().getBoundingClientRect = () => ({ left, bottom }) as DOMRect;
  }
  const position = () => [dialog().style.left, dialog().style.top];

  it("is a bottom sheet under 640px and hangs from the trigger above", async () => {
    setWidth(639);
    openPage();
    placeTrigger(120, 200);
    await openPicker();
    expect(position()).toEqual(["", ""]);
    expect(dialog()).toHaveClass("inset-x-0", "bottom-0");

    setWidth(640);
    expect(position()).toEqual(["120px", "208px"]);
    expect(dialog()).not.toHaveClass("bottom-0");

    setWidth(639);
    expect(position()).toEqual(["", ""]);
    expect(dialog()).toHaveClass("inset-x-0", "bottom-0");
  });

  it("follows the trigger as the page scrolls, and stays 8px inside the window", async () => {
    setWidth(1000);
    openPage();
    placeTrigger(120, 200);
    await openPicker();
    const elsewhere = screen.getByText("Elsewhere");
    for (const [left, bottom, expected] of [
      [120, 150, ["120px", "158px"]],
      [900, 150, ["672px", "158px"]],
      [-40, 150, ["8px", "158px"]],
    ] as const) {
      screen.getByRole("button", { expanded: true }).getBoundingClientRect = () =>
        ({ left, bottom }) as DOMRect;
      // Any scroller counts, not only the window.
      act(() => void elsewhere.dispatchEvent(new Event("scroll")));
      expect(position()).toEqual(expected);
    }
  });
});

describe("the prerendered page", () => {
  it.each([400, 1280])("hydrates without a mismatch at %ipx, two days later", async (width) => {
    vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: width >= 640 }));
    const page = (
      <RenderClockProvider renderedAt={NOW.getTime()}>
        <Page surface={HOME} initial={range("2026-04-18", null)} />
      </RenderClockProvider>
    );
    const container = document.body.appendChild(document.createElement("div"));
    container.innerHTML = renderToString(page);
    const onRecoverableError = vi.fn();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const root = await act(async () => hydrateRoot(container, page, { onRecoverableError }));
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(trigger()).toHaveTextContent("From 18 Apr");

    act(() => root.unmount());
    container.remove();
    consoleError.mockRestore();
    vi.unstubAllGlobals();
  });
});

describe("the copy", () => {
  const SURFACES = [
    ["home", HOME],
    ["exhibitions", EXHIBITIONS],
    ["concerts", CONCERTS],
  ] as const;

  it("the three surfaces define the same messages in both languages", () => {
    const keys = Object.keys(COPY.en.home).sort();
    for (const locale of ["en", "zh"] as const) {
      for (const [name] of SURFACES) expect(Object.keys(COPY[locale][name]).sort()).toEqual(keys);
    }
  });

  it.each(
    (["en", "zh"] as const).flatMap((locale) =>
      SURFACES.map(([name, surface]) => [locale, name, surface] as const),
    ),
  )("%s %s", async (locale, name, surface) => {
    site.locale = locale;
    const copy = COPY[locale][name];
    openPage(surface);
    expect(trigger()).toHaveAccessibleName(copy.ariaLabel);
    expect(trigger()).toHaveTextContent(copy.trigger);
    await openPicker();
    expect(dialog()).toHaveAccessibleName(copy.ariaDialog);
    expect(within(dialog()).getByRole("heading")).toHaveTextContent(copy.heading);
    for (const text of [copy.subtitle, copy.previewPickRange]) {
      expect(dialog()).toHaveTextContent(text);
    }
    for (const label of [copy.clear, copy.cancel, copy.apply, copy.prevMonth, copy.nextMonth]) {
      expect(button(label)).toBeInTheDocument();
    }
    const presets = [copy.today, copy.thisWeekend, copy.next7days, copy.next30days];
    const shown = presets.filter((p) => within(dialog()).queryByRole("button", { name: p }));
    expect(shown).toEqual(name === "exhibitions" ? presets : []);
  });

  const INVERTED = { from: range("2026-04-20", null).from, to: range(null, "2026-04-18").to };
  it.each([
    ["en", range("2026-04-18", null), "From 18 Apr", "Open-ended from 18 Apr"],
    ["en", range(null, "2026-04-20"), "Until 20 Apr", "Anything ending by 20 Apr"],
    ["en", range("2026-04-18", "2026-04-18"), "18 Apr", "18 Apr → 18 Apr · same day"],
    ["en", range("2026-04-18", "2026-04-19"), "18 Apr → 19 Apr", "18 Apr → 19 Apr · 1 night"],
    ["en", range("2026-04-18", "2026-05-02"), "18 Apr → 2 May", "18 Apr → 2 May · 14 nights"],
    [
      "en",
      range("2026-04-10", "2026-04-16"),
      "10 Apr → 16 Apr",
      "Pick dates between 15 Apr and 15 May.",
    ],
    ["en", INVERTED, "20 Apr → 18 Apr", '"From" must be on or before "To".'],
    ["zh", range("2026-04-18", null), "从 4月18日 起", "从 4月18日 起不限结束日期"],
    ["zh", range(null, "2026-04-20"), "截至 4月20日", "截至 4月20日 结束的活动"],
    ["zh", range("2026-04-18", "2026-04-18"), "4月18日", "4月18日 → 4月18日 · 同一天"],
    ["zh", range("2026-04-18", "2026-05-02"), "4月18日 → 5月2日", "4月18日 → 5月2日 · 14 晚"],
    ["zh", range("2026-04-10", null), "从 4月10日 起", "请选择 4月15日 至 5月15日 之间的日期。"],
  ] as const)(
    "%s, %j: the trigger and the line under the calendar",
    async (locale, days, label, line) => {
      site.locale = locale;
      openPage(HOME, days);
      expect(trigger().textContent).toBe(`📅${label}▾`);
      await openPicker();
      expect(dialog()).toHaveTextContent(line);
      expect(button(COPY[locale].home.apply)).toBeDisabled();
    },
  );

  it("the calendar in Chinese", async () => {
    site.locale = "zh";
    openPage();
    await openPicker();
    expect(dialog()).toHaveTextContent("2026年4月");
    expect(dialog()).toHaveTextContent("一二三四五六日");
    expect(button("2026年4月18日")).toHaveTextContent("18");
  });

  it("the result count on an active trigger has a thousands separator", () => {
    openPage({ ...HOME, count: 1234 }, range("2026-04-18", null));
    expect(trigger().textContent).toBe("📅From 18 Apr · 1,234▾");
  });
});
