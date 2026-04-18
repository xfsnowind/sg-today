import { describe, it, expect } from "vitest";
import { shouldGenerateOccurrences } from "../../src/lib/occurrence-classifier.js";

describe("shouldGenerateOccurrences", () => {
  it("returns false for natgallery midnight UTC", () => {
    expect(
      shouldGenerateOccurrences({
        source: "natgallery",
        start_time: "2026-04-01T00:00:00Z",
        raw_date_text: "Now till 23 Aug 2026",
      }),
    ).toBe(false);
  });
  it("returns false for esplanade midnight UTC with null raw_date_text", () => {
    expect(
      shouldGenerateOccurrences({
        source: "esplanade",
        start_time: "2026-04-01T00:00:00Z",
        raw_date_text: null,
      }),
    ).toBe(false);
  });
  it("detects 'Every Wednesday'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-04-01T00:00:00Z",
        raw_date_text: "Every Wednesday, April to June 2026 | 7:30 PM - 8:30 PM",
      }),
    ).toBe(true);
  });
  it("detects 'Every Sat & Sun'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "gbtb",
        start_time: "2026-04-18T00:00:00Z",
        raw_date_text: "Every Sat & Sun",
      }),
    ).toBe(true);
  });
  it("detects 'Every 2nd Friday of the month'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "meetup",
        start_time: "2026-05-08T00:00:00Z",
        raw_date_text: "Every 2nd Friday of the month",
      }),
    ).toBe(true);
  });
  it("detects 'Every Second and Fourth Saturday'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-01-10T00:00:00Z",
        raw_date_text:
          "Every Second and Fourth Saturday of the Month (1 January 2026 to 30 June 2026)",
      }),
    ).toBe(true);
  });
  it("detects 'Wednesdays'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-04-15T00:00:00Z",
        raw_date_text: "15 Apr 2026 - 03 Jun 2026, Wednesdays, 10:00 AM - 11:00 AM",
      }),
    ).toBe(true);
  });
  it("detects 'Last Friday of the month'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-03-27T00:00:00Z",
        raw_date_text: "27 Mar 2026 - 24 Apr 2026, Last Friday of the month, 10:00 AM - 12:00 PM",
      }),
    ).toBe(true);
  });
  it("detects 'Mon-Fri'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-01-01T00:00:00Z",
        raw_date_text: "01 Jan 2026 - 31 Dec 2026, Mon-Fri 6:30pm-9:30pm, Sat 10am-1pm",
      }),
    ).toBe(true);
  });
  it("detects 'Friday to Sunday'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sportshub",
        start_time: "2026-05-22T00:00:00Z",
        raw_date_text: "22 - 24 May 2026, Friday to Sunday",
      }),
    ).toBe(true);
  });
  it("detects 'closed Sun/PH'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-01-01T00:00:00Z",
        raw_date_text: "01 Jan 2026 - 31 Dec 2026, Mon-Fri 6:30pm-9:30pm, closed Sun/PH",
      }),
    ).toBe(true);
  });
  it("detects 'Excluding 1 May'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-04-10T00:00:00Z",
        raw_date_text: "10 Apr 2026 - 08 May 2026 (Excluding 1 May 2026)",
      }),
    ).toBe(true);
  });
  it("detects 'of the month'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "meetup",
        start_time: "2026-05-08T00:00:00Z",
        raw_date_text: "Every 2nd Friday of the month",
      }),
    ).toBe(true);
  });
  it("detects SISTIC short range (10 days)", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sistic",
        start_time: "2026-04-15T00:00:00Z",
        raw_date_text: "Wed, 15 Apr - Sat, 25 Apr 2026",
      }),
    ).toBe(true);
  });
  it("detects SISTIC 14-day range", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sistic",
        start_time: "2026-04-10T00:00:00Z",
        raw_date_text: "Fri, 10 Apr - Fri, 24 Apr 2026",
      }),
    ).toBe(true);
  });
  it("returns false for SISTIC same-day range", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sistic",
        start_time: "2025-12-28T00:00:00Z",
        raw_date_text: "Sun, 28 Dec - Sun, 28 Dec 2025",
      }),
    ).toBe(false);
  });
  it("detects long-range non-exhibition event (>14 days)", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sistic",
        start_time: "2026-01-05T00:00:00Z",
        end_time: "2026-06-30T00:00:00Z",
        raw_date_text: "Mon, 05 Jan - Tue, 30 Jun 2026",
      }),
    ).toBe(true);
  });
  it("detects OnePA long range with no keywords", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-01-07T00:00:00Z",
        end_time: "2026-06-24T00:00:00Z",
        raw_date_text: "07 Jan 2026 - 24 Jun 2026, 7pm-9:30pm",
      }),
    ).toBe(true);
  });
  it("returns false for single-event Eventbrite", () => {
    expect(
      shouldGenerateOccurrences({
        source: "eventbrite",
        start_time: "2026-04-20T10:00:00Z",
        end_time: "2026-04-20T12:00:00Z",
        raw_date_text: null,
      }),
    ).toBe(false);
  });
  it("returns false for single-event SportHub", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sportshub",
        start_time: "2026-07-03T00:00:00Z",
        raw_date_text: "3 Jul 2026, Friday",
      }),
    ).toBe(false);
  });

  // GBTB daily exhibitions → false (NOT recurring)
  it("returns false for GBTB daily exhibition with date range + operating hours", () => {
    expect(
      shouldGenerateOccurrences({
        source: "gbtb",
        start_time: "2026-04-24T01:00:00Z",
        end_time: "2026-05-17T13:00:00Z",
        raw_date_text: "Fri, 24 Apr - Sun, 17 May 2026\n9.00am - 9.00pm\nFlower Dome",
      }),
    ).toBe(false);
  });

  it("returns false for GBTB exhibition with 'Ongoing' keyword", () => {
    expect(
      shouldGenerateOccurrences({
        source: "gbtb",
        start_time: "2026-04-19T01:00:00Z",
        end_time: "2026-04-19T13:00:00Z",
        raw_date_text: "Ongoing\n9.00am - 9.00pm\nCloud Forest",
      }),
    ).toBe(false);
  });

  it("returns false for GBTB exhibition with 'Daily' keyword", () => {
    expect(
      shouldGenerateOccurrences({
        source: "gbtb",
        start_time: "2026-04-18T11:45:00Z",
        end_time: null,
        raw_date_text: "Daily\n7.45pm & 8.45pm\nSupertree Grove",
      }),
    ).toBe(false);
  });

  it("returns false for GBTB exhibition with 'Coming soon' keyword", () => {
    expect(
      shouldGenerateOccurrences({
        source: "gbtb",
        start_time: "2026-04-01T01:00:00Z",
        end_time: "2026-04-30T13:00:00Z",
        raw_date_text: "Coming soon in April\n9.00am - 9.00pm\nIMBA Theatre",
      }),
    ).toBe(false);
  });

  it("returns false for GBTB long-running exhibition (5 months)", () => {
    expect(
      shouldGenerateOccurrences({
        source: "gbtb",
        start_time: "2025-12-11T02:00:00Z",
        end_time: "2026-05-31T13:00:00Z",
        raw_date_text: "Thu, 11 Dec 2025 -\u00a0Sun, 31 May 2026\n10.00am - 9.00pm\nFloral Fantasy",
      }),
    ).toBe(false);
  });

  // GBTB recurring events → true (IS recurring)
  it("returns true for GBTB 'Every Sat & Sun only'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "gbtb",
        start_time: "2026-04-18T00:00:00Z",
        end_time: null,
        raw_date_text: "Every Sat & Sun only\nVarious timings\nGardens by the Bay",
      }),
    ).toBe(true);
  });

  it("returns true for GBTB 'Every Thurs'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "gbtb",
        start_time: "2026-04-23T11:30:00Z",
        end_time: "2026-04-23T12:30:00Z",
        raw_date_text: "Every Thurs\n7.30pm - 8.30pm\nWaterfront Plaza, Active Garden",
      }),
    ).toBe(true);
  });
});
