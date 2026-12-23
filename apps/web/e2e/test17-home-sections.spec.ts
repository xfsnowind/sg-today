import { test, expect, type Page } from "@playwright/test";
import { DAY, SAT, at, dayRows, fixtureEvent, mockEvents, railCards, sgt } from "./fixtures/events";

/**
 * Home timeline under a fixed clock (desktop): time-of-day sections and cards,
 * day sections on multi-day views, and card labels under `?mockDate=`. E2E-08,
 * -09 and -10 of docs/test-plans/e2e-completion-plan.md.
 *
 * Every `events` read is answered from fixtures/events.ts, and `?mockDate=`
 * sets the client clock, so each view's sections and their order are exact.
 *
 * Sister: test17-mobile-home-sections.spec.ts.
 */

const SECTION_NAMES = /^(Early Birds|Afternoon Plans|After Dark)$/;

// Region names in page order, the rails left out.
const sectionOrder = (page: Page, names: RegExp) =>
  page.getByRole("region", { name: names }).evaluateAll((els) => els.map((el) => el.ariaLabel));

const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const cardsIn = (page: Page, name: string) =>
  section(page, name).getByRole("heading", { level: 3 });

// ─────────────────────────────────────────────────────────────────────────────
// E2E-08: time-of-day sections and cards on Friday 24 Apr (`dayRows`).
// ─────────────────────────────────────────────────────────────────────────────
test.describe("E2E-08 time sections and cards", () => {
  test("08:00: sections in time order with counts, no Ended, card anatomy, collapse", async ({
    page,
  }) => {
    await mockEvents(page, { rows: dayRows(DAY) });
    await page.goto(`/?mockDate=${DAY}T08:00:00`);
    // A fixture title, not a count: the server HTML is rendered from live
    // rows, and they can hold one Early Birds card too.
    await expect(cardsIn(page, "Early Birds")).toHaveText([`E2E yoga ${DAY}`]);

    await test.step("three sections in time order, each with its count", async () => {
      expect(await sectionOrder(page, SECTION_NAMES)).toEqual([
        "Early Birds",
        "Afternoon Plans",
        "After Dark",
      ]);
      await expect(section(page, "Early Birds").getByRole("heading", { level: 2 })).toHaveText(
        /Early Birds\s*1$/,
      );
      await expect(section(page, "Afternoon Plans").getByRole("heading", { level: 2 })).toHaveText(
        /Afternoon Plans\s*2$/,
      );
      await expect(section(page, "After Dark").getByRole("heading", { level: 2 })).toHaveText(
        /After Dark\s*12$/,
      );
      await expect(page.getByText("Ended", { exact: true })).toHaveCount(0);
    });

    await test.step("card anatomy: time, venue, category chips, price", async () => {
      const paid = page.getByRole("link", { name: new RegExp(`E2E pottery class ${DAY}`) });
      await expect(paid).toContainText("2:00 pm – 3:00 pm");
      await expect(paid).toContainText(`📍 Hall e2e-class-${DAY}`);
      await expect(paid).toContainText("🎓 Workshops & Classes");
      await expect(paid).toContainText("🎨 Arts & Culture");
      await expect(paid).toContainText("$25–$40");
      const free = page.getByRole("link", { name: new RegExp(`E2E yoga ${DAY}`) });
      await expect(free).toContainText("9:00 am – 10:00 am");
      await expect(free).not.toContainText("$");
    });

    await test.step("the sold-out card is last in its section", async () => {
      await expect(cardsIn(page, "Afternoon Plans")).toHaveText([
        `E2E pottery class ${DAY}`,
        `E2E sold-out matinee ${DAY}`,
      ]);
      await expect(
        page.getByRole("link", { name: new RegExp(`E2E sold-out matinee ${DAY}`) }),
      ).toContainText("Sold out");
    });

    await test.step("View all expands to 12, the bottom Collapse returns to 10", async () => {
      await expect(cardsIn(page, "After Dark")).toHaveCount(10);
      await section(page, "After Dark").getByRole("button", { name: "View all 12 →" }).click();
      await expect(cardsIn(page, "After Dark")).toHaveCount(12);
      await section(page, "After Dark")
        .getByRole("button", { name: "Collapse After Dark" })
        .click();
      await expect(cardsIn(page, "After Dark")).toHaveCount(10);
    });
  });

  test("20:00: After Dark first, ended sections after it, sold out still last", async ({
    page,
  }) => {
    await mockEvents(page, { rows: dayRows(DAY) });
    await page.goto(`/?mockDate=${DAY}T20:00:00`);
    await expect(cardsIn(page, "Early Birds")).toHaveText([`E2E yoga ${DAY}`]);

    expect(await sectionOrder(page, SECTION_NAMES)).toEqual([
      "After Dark",
      "Early Birds",
      "Afternoon Plans",
    ]);
    for (const name of ["Early Birds", "Afternoon Plans"]) {
      await expect(section(page, name).getByRole("heading", { level: 2 })).toHaveText(/Ended$/);
    }
    await expect(section(page, "After Dark").getByRole("heading", { level: 2 })).not.toHaveText(
      /Ended/,
    );
    await expect(cardsIn(page, "Afternoon Plans").last()).toHaveText(`E2E sold-out matinee ${DAY}`);
  });

  // #336, #350: a day with two sessions has two occurrence rows.
  test("two sessions of one event on a day: a card each, with its own time", async ({ page }) => {
    const tour = fixtureEvent({
      id: "e2e-tour",
      title: "E2E gallery tour",
      start_time: sgt(DAY, "14:00"),
      end_time: sgt("2026-06-30", "15:00"),
      is_recurring: true,
    });
    const session = (start_time: string, end_time: string) => ({
      date: DAY,
      start_time,
      end_time,
      event: tour,
    });
    await mockEvents(page, {
      occurrences: [session("14:00:00", "15:00:00"), session("16:00:00", "17:00:00")],
    });
    await page.goto(`/?mockDate=${DAY}T08:00:00`);

    await expect(cardsIn(page, "Afternoon Plans")).toHaveText([tour.title, tour.title]);
    const cards = section(page, "Afternoon Plans").getByRole("link", { name: /E2E gallery tour/ });
    await expect(cards.first()).toContainText("2:00 pm – 3:00 pm");
    await expect(cards.last()).toContainText("4:00 pm – 5:00 pm");
  });

  test("tomorrow at 20:00: no section is Ended", async ({ page }) => {
    await mockEvents(page, { rows: dayRows(SAT) });
    await page.goto(`/?date=tomorrow&mockDate=${DAY}T20:00:00`);
    await expect(cardsIn(page, "Early Birds")).toHaveText([`E2E yoga ${SAT}`]);

    expect(await sectionOrder(page, SECTION_NAMES)).toEqual([
      "Early Birds",
      "Afternoon Plans",
      "After Dark",
    ]);
    await expect(page.getByText("Ended", { exact: true })).toHaveCount(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-09: multi-day views group by day.
// - Each view is served the rows its window holds, plus a festival that began
//   before the window and is still on: it belongs under the window's first day.
// - Day headings come in date order, "Today" and "Tomorrow" where they apply.
//   All-day rows go to the exhibition rail, never to a day section.
// ─────────────────────────────────────────────────────────────────────────────
const DAY_NAMES = /^(Today|Tomorrow|\w+day, \d+ \w+)$/;

test.describe("E2E-09 multi-day grouping", () => {
  const festival = (start: string, end: string) =>
    fixtureEvent({
      id: "e2e-festival",
      title: "E2E festival",
      start_time: at(start, 10),
      end_time: at(end, 22),
    });
  const timed = (id: string, day: string, h: number) =>
    fixtureEvent({ id, title: `E2E ${id}`, start_time: at(day, h), end_time: at(day, h + 1) });
  const gallery = fixtureEvent({
    id: "e2e-gallery",
    title: "E2E gallery show",
    source: "natgallery",
    start_time: at("2026-04-01", 0),
    end_time: at("2026-06-30", 0),
  });

  const expectDays = async (page: Page, days: string[], firstDay: string) => {
    await expect(page.getByRole("heading", { level: 3, name: "E2E festival" })).toBeVisible();
    expect(await sectionOrder(page, DAY_NAMES)).toEqual(days);
    await expect(cardsIn(page, firstDay)).toContainText(["E2E festival"]);
    await expect(page.getByRole("region", { name: SECTION_NAMES })).toHaveCount(0);
    await expect(railCards(page)).toHaveText([/E2E gallery show/]);
    await expect(
      page
        .getByRole("region", { name: DAY_NAMES })
        .getByRole("heading", { name: "E2E gallery show" }),
    ).toHaveCount(0);
  };
  const pill = (page: Page, name: string) =>
    page
      .locator("div", { has: page.getByRole("group", { name: "Event categories" }) })
      .last()
      .getByRole("button", { name: new RegExp(`^${name}( · \\d+)?$`) });

  test("Friday: This Weekend, then This Week", async ({ page }) => {
    const mock = await mockEvents(page, { rows: [timed("fri", DAY, 18)] });
    await page.goto(`/?mockDate=${DAY}T14:00:00`);
    await expect(page.getByRole("heading", { level: 3, name: "E2E fri" })).toBeVisible();

    await test.step("This Weekend: Saturday (tomorrow) and Sunday", async () => {
      mock.rows = [
        festival("2026-04-22", "2026-04-26"),
        timed("sat", SAT, 10),
        timed("sun", "2026-04-26", 11),
        gallery,
      ];
      await pill(page, "This Weekend").click();
      await expectDays(page, ["Tomorrow", "Sunday, 26 Apr"], "Tomorrow");
    });

    await test.step("This Week: from today to Sunday", async () => {
      mock.rows = [
        festival("2026-04-22", "2026-04-26"),
        timed("fri", DAY, 18),
        timed("sat", SAT, 10),
        timed("sun", "2026-04-26", 11),
        gallery,
      ];
      await pill(page, "This Week").click();
      await expectDays(page, ["Today", "Tomorrow", "Sunday, 26 Apr"], "Today");
    });
  });

  test("Saturday: Next Week", async ({ page }) => {
    const mock = await mockEvents(page, { rows: [timed("sat", SAT, 18)] });
    await page.goto(`/?mockDate=${SAT}T14:00:00`);
    await expect(page.getByRole("heading", { level: 3, name: "E2E sat" })).toBeVisible();

    mock.rows = [
      festival(SAT, "2026-04-28"),
      timed("mon", "2026-04-27", 10),
      timed("wed", "2026-04-29", 19),
      timed("sun", "2026-05-03", 11),
      gallery,
    ];
    await pill(page, "Next Week").click();
    await expectDays(
      page,
      ["Monday, 27 Apr", "Wednesday, 29 Apr", "Sunday, 3 May"],
      "Monday, 27 Apr",
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-10: card labels follow the dev clock.
// - A search keeps rows that have ended and the cards say so. The row ended at
//   13:00 on a 2099 day and the dev clock reads 14:00 that day, so its card is
//   over. Its afternoon section is not, so the card carries its own badge.
// - Today EventCard reads the real clock, which says 2099 is far off, so there
//   is no badge. SWC-03 step 2 fixes that and removes `test.fail()`.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-10 a card that ended by the dev clock shows Ended and is dimmed", async ({ page }) => {
  test.fail(true, "EventCard reads the real clock under ?mockDate= until SWC-03 step 2");
  await mockEvents(page, {
    rows: [
      fixtureEvent({
        id: "e2e-2099",
        title: "E2E lunch talk 2099",
        start_time: sgt("2099-01-01", "12:00:00"),
        end_time: sgt("2099-01-01", "13:00:00"),
      }),
    ],
  });
  await page.goto(`/?search=talk&mockDate=2099-01-01T14:00:00`);
  const card = page.getByRole("link", { name: /E2E lunch talk 2099/ });
  await expect(cardsIn(page, "Afternoon Plans")).toHaveText(["E2E lunch talk 2099"]);
  await expect(card.getByText("Ended", { exact: true })).toBeVisible();
  await expect(card).toHaveCSS("opacity", "0.7");
});
