/**
 * Clock edges on the home page (desktop): the date pills, the exhibition
 * status pill, the time sections and the day labels switch at the right
 * instant under `?mockDate=`. Tier-3 case E2E-48, the part a browser fixture
 * can reach (mock-date plan 7.4, 7.5, 10.1-10.3).
 *
 * - Pills: Friday 23:59 still offers "This Week"; Saturday 00:01 swaps it for
 *   "Next Week".
 * - Status: the Asian Civilisations Museum keeps 10:00-19:00, to 21:00 on
 *   Fridays, and the Science Centre closes on Mondays (lib/museum-hours.ts).
 *   One fixture exhibition is read at each boundary: opening soon before
 *   10:00, open at 10:00, closed at 20:00 on a Thursday, closing soon at 20:00
 *   on a Friday, closed at 21:00. On a Monday afternoon a Science Centre
 *   exhibition reads Closed beside the museum's Open now (7.5).
 * - Time sections: at midnight all three show and none is Ended (10.3); at
 *   23:59 only After Dark is live. Early Birds and Afternoon Plans are marked
 *   Ended from their end hour on, not a minute before.
 * - Year boundary: at 31 Dec 23:59 the week view labels 1 Jan's events
 *   Tomorrow, and at 1 Jan 00:00 Today (10.1, 10.2).
 *
 * Not covered:
 * - Which events a view lists at an edge: 23:59 against 00:01, or 1 Jan's
 *   events under Today and Tomorrow (the rest of 10.1, 10.2). The day window
 *   is a PostgREST predicate, and a page.route fixture answers every read
 *   with the same rows, so it cannot show the window moving. That needs the
 *   query layer against a seeded database.
 */
import { test, expect, type Page } from "@playwright/test";
import { fixtureEvent, mockEvents } from "./tier2-fixtures";

const EXHIBITION = fixtureEvent({
  title: "E2E Silk Road Treasures",
  source: "natgallery",
  start_time: "2026-04-01T00:00:00+08:00",
  end_time: "2026-06-30T00:00:00+08:00",
  venue: {
    id: "e2e-acm",
    name: "Asian Civilisations Museum",
    address: null,
    area: null,
    location: null,
    website: null,
  },
});

const SCIENCE_CENTRE_EXHIBITION = fixtureEvent({
  title: "E2E Kinetic Garden",
  source: "natgallery",
  start_time: "2026-04-01T00:00:00+08:00",
  end_time: "2026-06-30T00:00:00+08:00",
  venue: {
    id: "e2e-science-centre",
    name: "Science Centre Singapore",
    address: null,
    area: null,
    location: null,
    website: null,
  },
});

// One timed event per section on Wednesday 22 April 2026 (TIME_SECTIONS:
// morning ends at 12, afternoon at 18, evening at 24).
const SECTION_EVENTS = [
  ["E2E Morning Walk", "08:00"],
  ["E2E Afternoon Talk", "14:00"],
  ["E2E Night Gig", "20:00"],
].map(([title, time]) => fixtureEvent({ title, start_time: `2026-04-22T${time}:00+08:00` }));

const SECTIONS = ["Early Birds", "Afternoon Plans", "After Dark"];

// Two timed events on the first two days of 2027.
const NEW_YEAR_EVENTS = [
  fixtureEvent({ title: "E2E New Year Run", start_time: "2027-01-01T10:00:00+08:00" }),
  fixtureEvent({ title: "E2E Second Day Fair", start_time: "2027-01-02T10:00:00+08:00" }),
];

const STATUS = /^(Open now|Opening soon|Closing soon|Closed)$/;

function railCard(page: Page, title: string) {
  return page
    .getByRole("region", { name: "Exhibitions and Attractions" })
    .getByRole("listitem")
    .filter({ hasText: title });
}

// A time or day section: a <section aria-label> with the label in its h2.
function sectionHeading(page: Page, label: string) {
  return page.getByRole("region", { name: label, exact: true }).getByRole("heading", { level: 2 });
}

// "This Weekend" must not match, so the label ends or the count suffix follows.
const weekPills = (page: Page) =>
  page.getByRole("button", { name: /^(This Week|Next Week)( ·|$)/ });

test.describe("clock edges", () => {
  test("Friday 23:59 offers This Week, Saturday 00:01 offers Next Week", async ({ page }) => {
    await page.goto("/?mockDate=2026-04-24T23:59:00");
    await expect(weekPills(page)).toHaveText([/^This Week/]);

    await page.goto("/?mockDate=2026-04-25T00:01:00");
    await expect(weekPills(page)).toHaveText([/^Next Week/]);
  });

  test("the museum status pill switches at opening and at the Friday close", async ({ page }) => {
    await mockEvents(page, [EXHIBITION]);
    const card = railCard(page, EXHIBITION.title);

    for (const [mockDate, status] of [
      ["2026-04-23T09:59:00", "Opening soon"],
      ["2026-04-23T10:00:00", "Open now"],
      ["2026-04-23T20:00:00", "Closed"],
      ["2026-04-24T20:00:00", "Closing soon"],
      ["2026-04-24T21:00:00", "Closed"],
    ]) {
      await test.step(`${mockDate}: ${status}`, async () => {
        await page.goto(`/?mockDate=${mockDate}`);
        await expect(card.getByText(STATUS)).toHaveText(status);
      });
    }
  });

  // Mock-date plan 7.5: Monday 14:00.
  test("the Science Centre reads Closed on a Monday while the museum is open", async ({ page }) => {
    await mockEvents(page, [EXHIBITION, SCIENCE_CENTRE_EXHIBITION]);
    await page.goto("/?mockDate=2026-04-20T14:00:00");
    await expect(railCard(page, SCIENCE_CENTRE_EXHIBITION.title).getByText(STATUS)).toHaveText(
      "Closed",
    );
    await expect(railCard(page, EXHIBITION.title).getByText(STATUS)).toHaveText("Open now");
  });

  // Mock-date plan 10.3 at midnight, then each section's end hour and the
  // minute before it. One test per pair keeps each under the test timeout.
  for (const [title, steps] of [
    [
      "time sections are all live at midnight, and only After Dark at 23:59",
      [
        ["00:00:00", 0],
        ["23:59:00", 2],
      ],
    ],
    [
      "Early Birds is Ended from 12:00, not at 11:59",
      [
        ["11:59:00", 0],
        ["12:00:00", 1],
      ],
    ],
    [
      "Afternoon Plans is Ended from 18:00, not at 17:59",
      [
        ["17:59:00", 1],
        ["18:00:00", 2],
      ],
    ],
  ] as const) {
    test(title, async ({ page }) => {
      await mockEvents(page, SECTION_EVENTS);
      for (const [time, ended] of steps) {
        await test.step(`${time}: the first ${ended} Ended`, async () => {
          await page.goto(`/?mockDate=2026-04-22T${time}`);
          for (const [i, label] of SECTIONS.entries()) {
            const heading = sectionHeading(page, label);
            await expect(heading, label).toBeVisible();
            if (i < ended) await expect(heading, label).toContainText("Ended");
            else await expect(heading, label).not.toContainText("Ended");
          }
        });
      }
    });
  }

  // Mock-date plan 10.1 and 10.2, through the labels of the week view's day
  // sections.
  test("1 January is Tomorrow at 31 December 23:59 and Today at 00:00", async ({ page }) => {
    await mockEvents(page, NEW_YEAR_EVENTS);
    for (const [mockDate, first, second] of [
      ["2026-12-31T23:59:00", "Tomorrow", "Saturday, 2 Jan"],
      ["2027-01-01T00:00:00", "Today", "Tomorrow"],
    ]) {
      await test.step(mockDate, async () => {
        await page.goto(`/?date=week&mockDate=${mockDate}`);
        await expect(
          page
            .getByRole("region", { name: first, exact: true })
            .getByText(NEW_YEAR_EVENTS[0].title),
        ).toBeVisible();
        await expect(
          page
            .getByRole("region", { name: second, exact: true })
            .getByText(NEW_YEAR_EVENTS[1].title),
        ).toBeVisible();
      });
    }
  });
});
