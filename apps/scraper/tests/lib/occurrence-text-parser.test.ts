import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { parseOccurrenceText } from "../../src/lib/occurrences/occurrence-text-parser.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";

// All test data sourced from real SISTIC detail API responses (2026-04-18 audit)

describe("parseOccurrenceText", () => {
  // =========================================================================
  // EXPLICIT FORMAT — individual date+time per session (14 events)
  // =========================================================================
  describe("EXPLICIT format", () => {
    // The `time` columns refuse "12:75" and "25:00", and every session of the event with it (#635).
    it("gives a session no end when its end is no time of day, and drops one without a start", () => {
      const read = (notes: string) =>
        parseOccurrenceText(notes, "Sat, 5 Dec - Sat, 26 Dec 2026")?.occurrences;
      const first = { date: "2026-12-05", start_time: "10:00", end_time: "12:00" };
      for (const end of ["12.75PM", "25PM"]) {
        expect(read(`5 Dec 2026 10AM - 12PM\n26 Dec 2026 10AM - ${end}`)).toEqual([
          first,
          { date: "2026-12-26", start_time: "10:00", end_time: null },
        ]);
      }
      const second = { date: "2026-12-12", start_time: "10:00", end_time: null };
      expect(read("5 Dec 2026 10AM - 12PM\n12 Dec 2026 10AM\n26 Dec 2026 25PM")).toEqual([
        first,
        second,
      ]);
    });

    // Variant: standard <p> per session, with/without comma after year
    // Source: lite_djworkshop28jan
    it("parses standard explicit list with mixed comma styles", () => {
      const notes =
        "<p>Wed, 15 Apr 2026 4PM - 5.30PM</p><p>Sun, 19 Apr 2026, 4PM - 5.30PM</p><p>Wed, 22 Apr 2026, 4PM - 5.30PM</p><p>Sun, 26 Apr 2026, 4PM - 5.30PM</p><p>Fri, 01 May 2026, 1PM - 2.30PM</p><p>Sun, 17 May 2026, 10AM - 11.30AM</p><p>Tue, 19 May 2026, 2PM - 3.30PM</p><p>Sun, 31 May 2026, 10AM - 11.30AM</p>";
      const result = parseOccurrenceText(notes, "Wed, 28 Jan - Sun, 31 May 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(8);
      expect(result!.occurrences![0]).toEqual({
        date: "2026-04-15",
        start_time: "16:00",
        end_time: "17:30",
      });
      expect(result!.occurrences![4]).toEqual({
        date: "2026-05-01",
        start_time: "13:00",
        end_time: "14:30",
      });
      expect(result!.occurrences![5]).toEqual({
        date: "2026-05-17",
        start_time: "10:00",
        end_time: "11:30",
      });
    });

    // Variant: start time only (no end time)
    // Source: lite_caricature00008
    it("parses explicit dates with start time only", () => {
      const notes =
        "<p>Sun, 01 Feb 2026 2PM</p><p>Sun, 26 Apr 2026 2PM</p><p>Mon, 27 Apr 2026 2PM</p>";
      const result = parseOccurrenceText(notes, "Sun, 01 Feb - Mon, 27 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(3);
      expect(result!.occurrences![0]).toEqual({
        date: "2026-02-01",
        start_time: "14:00",
        end_time: null,
      });
      expect(result!.occurrences![2]).toEqual({
        date: "2026-04-27",
        start_time: "14:00",
        end_time: null,
      });
    });

    // Variant: "to" instead of "-" for time range
    // Source: lite_tgpstudiovisit0702
    it("parses 'to' time separator with trailing &nbsp;", () => {
      const notes =
        "<p>Sat, 10 Jan 2026 2PM to 3.30PM</p><p>Sat, 24 Jan 2026 2PM to 3.30PM</p><p>Sat, 28 Feb 2026 2PM to 3.30PM</p><p>Sat, 14 Mar 2026 2PM to 3.30PM</p><p>Sat, 28 Mar 2026 2PM to 3.30PM</p><p>Sat, 11 Apr 2026 2PM to 3.30PM</p><p>Sat, 25 Apr 2026 2PM to 3.30PM</p><p>&nbsp;</p>";
      const result = parseOccurrenceText(notes, "Sat, 13 Sep - Sat, 25 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(7);
      expect(result!.occurrences![0]).toEqual({
        date: "2026-01-10",
        start_time: "14:00",
        end_time: "15:30",
      });
    });

    // Variant: colon in time (4:15PM), dot in time (2.30PM), &nbsp; between date and time
    // Source: lite_seascape1
    it("parses colon-format times and varied time separators", () => {
      const notes =
        "<p>Sat, 24 Jan 2026 4:15PM - 6:45PM</p><p>Wed, 25 Feb 2026 10AM - 12.30PM</p><p>Thu, 26 Feb 2026 7PM - 9.30PM</p><p>Wed, 18 Mar 2026 10AM - 12.30PM</p><p>Thu, 26 Mar 2026 7PM - 9.30PM</p><p>Thu, 02 Apr 2026 7PM - 9.30PM</p><p>Sat, 18 Apr 2026 4:15PM - 6:45PM</p><p>Sun, 26 Apr 2026 2.30PM - 5PM</p><p>Fri, 01 May 2026 2PM - 4.30PM</p>";
      const result = parseOccurrenceText(notes, "Sun, 05 Oct - Fri, 01 May 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(9);
      expect(result!.occurrences![0]).toEqual({
        date: "2026-01-24",
        start_time: "16:15",
        end_time: "18:45",
      });
      expect(result!.occurrences![7]).toEqual({
        date: "2026-04-26",
        start_time: "14:30",
        end_time: "17:00",
      });
    });

    // Variant: <br> instead of separate <p> tags, start-only times with dot format
    // Source: lite_woonleng2025
    it("parses <br>-separated sessions within single <p>", () => {
      const notes =
        "<p>Sat, 14 Mar 2026 10.30AM<br>Sat, 21 Mar 2026 10.30AM<br>Sat, 04 Apr 2026 10.30AM<br>Sat, 25 Apr 2026 10.30AM</p>";
      const result = parseOccurrenceText(notes, "Sat, 14 Mar - Sat, 25 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(4);
      expect(result!.occurrences![0]).toEqual({
        date: "2026-03-14",
        start_time: "10:30",
        end_time: null,
      });
    });

    // Variant: &nbsp; between date and time
    // Source: lite_mountainscape1
    it("parses with &nbsp; entities between date and time", () => {
      const notes =
        "<p>Thu, 08 Jan 2026 7PM - 9.30PM</p><p>Sat, 10 Jan 2026 4PM - 6.30PM</p><p>Thu, 29 Jan 2026&nbsp;7PM - 9.30PM</p><p>Sun, 08 Feb 2026&nbsp;2.30PM - 5PM</p><p>Thu, 12 Feb 2026&nbsp;7.30PM - 9PM</p><p>Fri, 13 Feb 2026 10AM - 12.30PM</p><p>Sat, 21 Mar 2026 2.30PM - 5PM</p><p>Fri, 27 Mar 2026 10AM - 12.30PM</p><p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sun, 12 Apr 2026 2.30PM - 5PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 06 Dec - Sat, 25 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(11);
      expect(result!.occurrences![2]).toEqual({
        date: "2026-01-29",
        start_time: "19:00",
        end_time: "21:30",
      });
      expect(result!.occurrences![4]).toEqual({
        date: "2026-02-12",
        start_time: "19:30",
        end_time: "21:00",
      });
    });

    // Variant: multiple sessions on same day (different times)
    // Source: lite_mobilephotographyapril26
    it("parses multiple sessions per day as separate occurrences", () => {
      const notes =
        "<p>Mon, 30 Mar 2026 3PM</p><p>Wed, 01 Apr 2026 3PM</p><p>Sat, 11 Apr 2026 10AM</p><p>Sat, 11 Apr 2026 1PM</p><p>Sat, 11 Apr 2026 4PM</p><p>Sun, 12 Apr 2026 10AM</p><p>Sun, 12 Apr 2026 1PM</p><p>Sun, 12 Apr 2026 4PM</p><p>Sat, 25 Apr 2026, 10AM</p><p>Sat, 25 Apr 2026 1PM</p><p>Sat, 25 Apr 2026 4PM</p>";
      const result = parseOccurrenceText(notes, "Mon, 30 Mar - Sat, 25 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(11);
      // Three sessions on Apr 11
      expect(result!.occurrences![2].date).toBe("2026-04-11");
      expect(result!.occurrences![3].date).toBe("2026-04-11");
      expect(result!.occurrences![4].date).toBe("2026-04-11");
    });

    // Variant: minimal 2-session list
    // Source: lite_nyttour4
    it("parses 2-session explicit list", () => {
      const notes = "<p>Fri, 10 Apr 2026 11AM - 12.30PM</p><p>Fri, 24 Apr 2026 11AM - 12.30PM</p>";
      const result = parseOccurrenceText(notes, "Fri, 10 Apr - Fri, 24 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(2);
      expect(result!.occurrences![0]).toEqual({
        date: "2026-04-10",
        start_time: "11:00",
        end_time: "12:30",
      });
    });

    // Variant: commas in date, with &amp; entity in notes
    // Source: lite_kuehclay1
    it("parses with comma-separated date and dot-format times", () => {
      const notes =
        "<p>Sun, 26 Apr 2026, 10.30AM - 12.30PM</p><p>Thu, 30 Apr 2026, 10AM - 12PM</p><p>Sun, 10 May 2026, 10.30AM - 12.30PM</p><p>Thu, 14 May 2026, 10AM - 12PM</p><p>Sat, 23 May 2026, 9.30AM - 11.30PM</p><p>Fri, 29 May 2026, 10AM - 12PM</p>";
      const result = parseOccurrenceText(notes, "Fri, 05 Dec - Fri, 29 May 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(6);
      expect(result!.occurrences![0]).toEqual({
        date: "2026-04-26",
        start_time: "10:30",
        end_time: "12:30",
      });
    });

    // Variant: "Day, DD Mon YYYY: TIME, TIME & TIME" — date followed by colon
    // and a list of times. Source: lite_fctwheels26 (Wheels on the Bus)
    it("parses single-day single-time colon-list format", () => {
      const notes = "<p>Wed, 05 Aug 2026: 11.30AM</p>";
      const result = parseOccurrenceText(notes, "Sat, 01 Aug - Sun, 09 Aug 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(1);
      expect(result!.occurrences![0]).toEqual({
        date: "2026-08-05",
        start_time: "11:30",
        end_time: null,
      });
    });

    it("parses single-day multi-time colon-list format", () => {
      const notes = "<p>Saturday, 12 Jul 2026: 10am, 1pm &amp; 4pm</p>";
      const result = parseOccurrenceText(notes, "Sat, 12 Jul 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(3);
      expect(result!.occurrences![0]).toEqual({
        date: "2026-07-12",
        start_time: "10:00",
        end_time: null,
      });
      expect(result!.occurrences![1]).toEqual({
        date: "2026-07-12",
        start_time: "13:00",
        end_time: null,
      });
      expect(result!.occurrences![2]).toEqual({
        date: "2026-07-12",
        start_time: "16:00",
        end_time: null,
      });
    });

    it("parses multi-day colon-list format (Wheels on the Bus)", () => {
      const notes =
        "<p>Sat, 01 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM<br>Sun, 02 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM<br>Wed, 05 Aug 2026: 11.30AM<br>Thu, 06 Aug 2026: 9.30AM<br>Fri, 07 Aug 2026: 9.30AM<br>Sat, 08 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM<br>Sun, 09 Aug 2026: 9.30AM, 11.30AM &amp; 2.30PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 01 Aug - Sun, 09 Aug 2026");
      expect(result).not.toBeNull();
      // 3 + 3 + 1 + 1 + 1 + 3 + 3 = 15 occurrences across 7 days
      expect(result!.occurrences).toHaveLength(15);

      const aug1 = result!.occurrences!.filter((o) => o.date === "2026-08-01");
      expect(aug1).toHaveLength(3);
      expect(aug1.map((o) => o.start_time)).toEqual(["09:30", "11:30", "14:30"]);

      const aug5 = result!.occurrences!.filter((o) => o.date === "2026-08-05");
      expect(aug5).toHaveLength(1);
      expect(aug5[0].start_time).toBe("11:30");
    });

    it("parses mixed AM/PM colon-list format", () => {
      const notes =
        "<p>Saturday, 12 Jul 2026: 10am, 1pm &amp; 4pm\nSunday, 13 Jul 2026: 10am, 1pm</p>";
      const result = parseOccurrenceText(notes, "Sat, 12 Jul - Sun, 13 Jul 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(5);
      const jul12 = result!.occurrences!.filter((o) => o.date === "2026-07-12");
      expect(jul12.map((o) => o.start_time)).toEqual(["10:00", "13:00", "16:00"]);
      const jul13 = result!.occurrences!.filter((o) => o.date === "2026-07-13");
      expect(jul13.map((o) => o.start_time)).toEqual(["10:00", "13:00"]);
    });

    // Variant: theater format with date ranges and preview label (OUTLIER)
    // Source: title0426
    it("handles theater format with date ranges and labels", () => {
      const notes =
        "<p>Preview (15 Apr 2026): 8pm<br>Thu &amp; Fri (16 Apr - 17 Apr 2026): 8pm&nbsp;<br>Sat: 4pm &amp; 8pm&nbsp;<br>Sun (19 Apr 2026): 3pm<br>Tue - Fri (21 Apr - 24 Apr 2026): 8pm</p>";
      const result = parseOccurrenceText(notes, "Wed, 15 Apr 2026 - Sat, 25 Apr 2026");
      // This outlier format may fall through to RECURRING or return partial results
      // At minimum it should not crash and should extract some dates
      expect(result).not.toBeNull();
    });
  });

  // =========================================================================
  // RECURRING FORMAT — weekday pattern + times (26 events)
  // =========================================================================
  describe("RECURRING format", () => {
    // Variant: "Every + plural day : TIME to TIME" with multiple lines
    // Source: lite_coolcats12
    it("parses 'Every Thursdays : 8PM to 10.30PM' multi-line", () => {
      const notes =
        "<p>Every Thursdays : 8PM to 10.30PM<br>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>";
      const result = parseOccurrenceText(notes, "Thu, 04 Dec - Sat, 30 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([4, 5, 6]);
    });

    // Variant: abbreviated day range "Tue - Fri"
    // Source: christians0526
    it("parses abbreviated day range with lowercase pm", () => {
      const notes = "<p>Tue - Fri: 7.30pm<br>Sat : 2.30pm &amp; 7.30pm<br>Sun : 1.30pm</p>";
      const result = parseOccurrenceText(notes, "Thu, 09 Apr 2026 - Sat, 2 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 2, 3, 4, 5, 6]);
    });

    // Variant: full day range "Thursdays to Saturdays"
    // Source: lite_thecapitoljazzclub02
    it("parses full day range 'Thursdays to Saturdays'", () => {
      const notes = "<p>Thursdays to Saturdays : 9PM to 11.30PM</p>";
      const result = parseOccurrenceText(notes, "Fri, 06 Feb - Sat, 30 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([4, 5, 6]);
      expect(result!.startTime).toBe("21:00");
      expect(result!.endTime).toBe("23:30");
    });

    // Variant: "Mon & Tue" short form with lowercase time
    // Source: cespw1116
    it("parses short 'Mon & Tue: 1pm'", () => {
      const notes = "<p>Mon &amp; Tue: 1pm</p>";
      const result = parseOccurrenceText(notes, "Apr & May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([1, 2]);
      expect(result!.startTime).toBe("13:00");
    });

    // Variant: "Every Saturday, TIME" (comma not colon)
    // Source: lite_djworkshopmodjs1
    it("parses 'Every Saturday, 2PM - 3PM' with comma separator", () => {
      const notes = "<p>Every Saturday, 2PM - 3PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 13 Sep - Sat, 27 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([6]);
      expect(result!.startTime).toBe("14:00");
      expect(result!.endTime).toBe("15:00");
    });

    // Variant: day range "Monday - Thursday" across multiple <p> tags
    // Source: lite_believermusicvoiceandkeys0256
    it("parses multi-<p> day schedules with different hours per day", () => {
      const notes =
        "<p>Monday - Thursday : 10AM - 9.30PM</p><p>Friday : 10AM - 7PM</p><p>Saturday : 9AM - 7PM, 10AM - 7PM</p><p>Sunday : 12PM - 7PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 20 Dec - Thu, 30 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 1, 2, 3, 4, 5, 6]);
    });

    // Variant: "Tuesdays, Thursdays & Saturdays" with "or" between time slots
    // Source: lite_hakkostainedglass1
    it("parses plural day list with 'or' time slots", () => {
      const notes = "<p>Tuesdays, Thursdays &amp; Saturdays : 10AM - 12.30PM or 2PM - 4.30PM</p>";
      const result = parseOccurrenceText(notes, "Tue, 23 Sep - Thu, 28 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([2, 4, 6]);
    });

    // Variant: "Saturdays and Sundays" with multiple start times "1PM, 3PM, 5PM & 7PM"
    // Source: lite_batikpaintingart1
    it("parses 'Saturdays and Sundays' with multiple time slots", () => {
      const notes = "<p>Saturdays and Sundays: 1PM, 3PM, 5PM &amp; 7PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 07 Feb - Sun, 31 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 6]);
      expect(result!.startTime).toBe("13:00");
    });

    // Variant: "Every Monday, Thursday, Friday, Saturday & Sunday: 11AM & 3PM"
    // Source: lite_commonTouchsep25
    it("parses long day list with & separator", () => {
      const notes = "<p>Every Monday, Thursday, Friday, Saturday &amp; Sunday: 11AM &amp; 3PM</p>";
      const result = parseOccurrenceText(notes, "Mon, 01 Sep - Sun, 31 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 1, 4, 5, 6]);
    });

    // Variant: "Tuesday - Sunday" full range
    // Source: lite_kengokumajan26
    it("parses full week range 'Tuesday - Sunday'", () => {
      const notes = "<p>Tuesday - Sunday : 11AM - 6PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 24 Jan - Tue, 30 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 2, 3, 4, 5, 6]);
      expect(result!.startTime).toBe("11:00");
      expect(result!.endTime).toBe("18:00");
    });

    // Variant: "Every Sat & Sun" with separate <p> for each pattern
    // Source: lite_peranakanculturekebaya1928
    it("parses multiple recurring patterns in separate <p> tags", () => {
      const notes =
        "<p>Every Tuesday &amp; Thursday : 4PM - 6PM</p><p>Every Saturday : 10AM - 12PM</p>";
      const result = parseOccurrenceText(notes, "Tue, 02 Sep - Tue, 30 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([2, 4, 6]);
    });

    // Variant: multi-section with different schedule per period
    // Source: lite_make3pastry
    it("parses multi-period schedule (Jan-Mar vs Apr-Jun)", () => {
      const notes =
        "<p>Every Monday - Saturday : 10.45AM - 12.30PM &amp; 2PM - 4.30PM<br><br><strong><u>April to June 2026 Sessions</u></strong><br>Every Monday - Saturday : 10.30AM - 12.45PM &amp; 2PM - 4.30PM</p>";
      const result = parseOccurrenceText(notes, "Mon, 05 Jan - Tue, 30 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([1, 2, 3, 4, 5, 6]);
    });

    // Variant: separate June schedule section
    // Source: lite_botanicalblueprintws0126
    it("parses schedule with separate June section", () => {
      const notes =
        "<p>Every Saturday &amp; Sunday : 11AM - 1PM<br><br><strong>June Schedule</strong><br>Every Wednesday &amp; Friday : 2PM - 4PM<br>Every Saturday &amp; Sunday : 11AM - 1PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 07 Mar - Sun, 28 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 3, 5, 6]);
    });

    // Variant: specific dates (not weekdays) in recurring section
    // Source: north0426
    it("parses specific date list '8 Apr, 22 Apr & 28 Apr: 7.30pm' as grouped sessions", () => {
      const notes = "<p>8 Apr, 22 Apr &amp; 28 Apr: 7.30pm<br>26 Apr: 5pm</p>";
      const result = parseOccurrenceText(
        notes,
        "Wed, 8 Apr 2026, 7.30pm - Tue, 28 Apr 2026, 7.30pm",
      );
      expect(result).toEqual({
        occurrences: [
          { date: "2026-04-08", start_time: "19:30", end_time: null },
          { date: "2026-04-22", start_time: "19:30", end_time: null },
          { date: "2026-04-28", start_time: "19:30", end_time: null },
          { date: "2026-04-26", start_time: "17:00", end_time: null },
        ],
      });
    });

    // Variant: "Daily" event_date with day-split hours
    // Source: asmimmnox2026
    it("parses daily hours with weekday/weekend split", () => {
      const notes =
        "<p>Sun - Thu: 10am - 7pm<br>(Last Admission: 5pm)<br><br>Fri &amp; Sat: 10am - 9pm<br>(Last Admission: 7pm)</p>";
      const result = parseOccurrenceText(notes, "Daily");
      expect(result!.weekdays).toEqual([0, 1, 2, 3, 4, 5, 6]);
      expect(result!.slots).toEqual([
        { weekday: 0, start_time: "10:00", end_time: "19:00" },
        { weekday: 1, start_time: "10:00", end_time: "19:00" },
        { weekday: 2, start_time: "10:00", end_time: "19:00" },
        { weekday: 3, start_time: "10:00", end_time: "19:00" },
        { weekday: 4, start_time: "10:00", end_time: "19:00" },
        { weekday: 5, start_time: "10:00", end_time: "21:00" },
        { weekday: 6, start_time: "10:00", end_time: "21:00" },
      ]);
      // A pattern holds one start and one end, and the site prints them on
      // every session: no pattern is better than the wrong hours on Friday.
      expect(result!.schedulePattern).toBeUndefined();
    });

    // Variant: "Every Sat & Sun" with separate time per day
    // Source: lite_paintabloom123
    it("parses separate recurring patterns per day", () => {
      const notes =
        "<p>Every Saturday : 2.30PM - 4.30PM &amp; 4.30PM - 6.30PM</p><p>Every Sunday : 11AM - 1PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 21 Mar - Sun, 27 Dec 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 6]);
    });

    // Variant: "Every Friday and Saturday" (and instead of &)
    // Source: lite_mazutour2026
    it("parses 'Every Friday and Saturday'", () => {
      const notes = "<p>Every Friday and Saturday: 10AM - 1PM</p>";
      const result = parseOccurrenceText(notes, "Fri, 06 Mar - Sat, 29 Aug 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([5, 6]);
      expect(result!.startTime).toBe("10:00");
      expect(result!.endTime).toBe("13:00");
    });

    // Variant: "Every Wednesdays" (plural with s)
    // Source: lite_coolcatsweekdays01
    it("parses 'Every Wednesdays: 8PM to 10.30PM'", () => {
      const notes = "<p>Every Wednesdays: 8PM to 10.30PM</p>";
      const result = parseOccurrenceText(notes, "Wed, 07 Jan - Wed, 27 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([3]);
      expect(result!.startTime).toBe("20:00");
      expect(result!.endTime).toBe("22:30");
    });

    // Variant: "Every Saturdays : 10AM & 11AM" (& between times, no range)
    // Source: lite_gkc202604
    it("parses multiple start times with & separator", () => {
      const notes = "<p>Every Saturdays : 10AM &amp; 11AM</p><p>&nbsp;</p>";
      const result = parseOccurrenceText(notes, "Sat, 04 Apr - Sat, 25 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([6]);
      expect(result!.startTime).toBe("10:00");
    });

    // Variant: "Every Wed to Sun, 2PM" (day range with "to", comma before time)
    // Source: lite_supermamaporcelainworkshop2026
    it("parses 'Every Wed to Sun, 2PM'", () => {
      const notes = "<p>Every Wed to Sun, 2PM</p>";
      const result = parseOccurrenceText(notes, "Wed, 04 Feb - Wed, 30 Dec 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 3, 4, 5, 6]);
      expect(result!.startTime).toBe("14:00");
    });

    // Variant: "Tuesday: 7PM - 10PM" + "Friday - Sunday : 10AM - 1PM & 1PM - 4PM"
    // Source: lite_heritageinacup2025
    it("parses mixed single day + day range in separate <p> tags", () => {
      const notes = "<p>Tuesday: 7PM - 10PM</p><p>Friday - Sunday : 10AM - 1PM &amp; 1PM - 4PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 06 Sep - Tue, 28 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 2, 5, 6]);
    });

    // Variant: "Thursdays: 10AM - 1PM, 2PM - 5PM" + "Saturdays: 2PM - 5PM"
    // Source: lite_thearthaus2
    it("parses day-specific time slots with <br> separator", () => {
      const notes = "<p>Thursdays: 10AM - 1PM, 2PM - 5PM<br>Saturdays: 2PM - 5PM<br>&nbsp;</p>";
      const result = parseOccurrenceText(notes, "Thu, 22 Jan - Sat, 26 Sep 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([4, 6]);
    });

    // Variant: "Saturday & Sunday : 3PM - 5PM" (no "Every")
    // Source: lite_2506300070nftotebag
    it("parses day pattern without 'Every' prefix", () => {
      const notes = "<p>Saturday &amp; Sunday : 3PM - 5PM</p>";
      const result = parseOccurrenceText(notes, "Wed, 03 Sep - Sun, 28 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 6]);
      expect(result!.startTime).toBe("15:00");
      expect(result!.endTime).toBe("17:00");
    });

    // Variant: day-specific with "Friday, 2PM to 5PM" + "Saturday and Sunday 1PM to 4PM"
    // Source: lite_kuehmagnetworkshop2025
    it("parses day-specific mixed format with <br>", () => {
      const notes = "<p>Friday, 2PM to 5PM<br />Saturday and Sunday 1PM to 4PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 06 Sep - Sun, 26 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 5, 6]);
    });
  });

  // =========================================================================
  // GROUPED FORMAT — specific dates grouped with shared times (7 events)
  // =========================================================================
  describe("GROUPED format", () => {
    // Variant: "Day, DD Mon & DD Mon : TIME - TIME" in separate <p> tags
    // Source: lite_saucediscoverytour01
    it("parses grouped dates with & separator across months", () => {
      const notes =
        "<p>Sun, 05 Apr &amp; 26 Apr : 2PM - 3PM</p><p>Sun, 17 May &amp; 31 May : 2PM - 3PM</p><p>Sun, 14 Jun &amp; 28 Jun : 2PM - 3PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 06 Sep - Sun, 28 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(6);
      expect(result!.occurrences![0]).toEqual({
        date: "2026-04-05",
        start_time: "14:00",
        end_time: "15:00",
      });
      expect(result!.occurrences![5]).toEqual({
        date: "2026-06-28",
        start_time: "14:00",
        end_time: "15:00",
      });
    });

    // Variant: "Day, DD Mon & DD Mon : TIME to TIME" with "to"
    // Source: lite_spiceblendingworkshop01
    it("parses grouped dates with 'to' time separator", () => {
      const notes =
        "<p>Sat, 04 Apr &amp; 25 Apr : 3PM to 4PM</p><p>Sun, 10 May &amp; 24 May : 3PM to 4PM</p><p>Sun, 07 Jun &amp; 21 Jun : 3PM to 4PM</p>";
      const result = parseOccurrenceText(notes, "Sun, 28 Sep - Sun, 21 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(6);
      expect(result!.occurrences![0].date).toBe("2026-04-04");
    });

    // Variant: "DayName (DD Mon, DD Mon, ...) : TIME - TIME" with <br> separator
    // Source: lite_joochiatpopiah25
    it("parses day-name grouped dates with parenthesized lists", () => {
      const notes =
        "<p>Thursday (12 Mar, 19 Mar, 26 Mar, 2 Apr, 9 Apr &amp; 16 Apr) : 11AM - 12PM<br>Sunday (15 Mar, 22 Mar, 5 Apr, 12 Apr &amp; 19 Apr) : 12PM - 1PM<br>Saturday (28 Mar) : 11AM - 12PM<br>Wednesday (22Apr) : 10.30AM - 11.30AM</p>";
      const result = parseOccurrenceText(notes, "Thu, 12 Mar - Wed, 22 Apr 2026");
      expect(result).not.toBeNull();
      // 6 Thu + 5 Sun + 1 Sat + 1 Wed = 13
      expect(result!.occurrences!.length).toBeGreaterThanOrEqual(12);
      // Verify different times per day group
      const thu = result!.occurrences!.find((o) => o.date === "2026-03-12");
      expect(thu?.start_time).toBe("11:00");
      const sun = result!.occurrences!.find((o) => o.date === "2026-03-15");
      expect(sun?.start_time).toBe("12:00");
    });

    // Variant: "DayName (DDMon)" no space before month
    // Also in lite_joochiatpopiah25: "Wednesday (22Apr) : 10.30AM - 11.30AM"
    it("parses grouped date with no space before month", () => {
      const notes = "<p>Wednesday (22Apr) : 10.30AM - 11.30AM</p>";
      const result = parseOccurrenceText(notes, "Thu, 12 Mar - Wed, 22 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(1);
      expect(result!.occurrences![0].date).toBe("2026-04-22");
      expect(result!.occurrences![0].start_time).toBe("10:30");
    });

    // Variant: larger time range "2PM - 5PM"
    // Source: lite_artofnanyangsauce0
    it("parses grouped dates with wider time range", () => {
      const notes =
        "<p>Sun, 5 Apr &amp; 26 Apr : 2PM - 5PM</p><p>Sun, 17 May &amp; 31 May : 2PM - 5PM</p><p>Sun, 14 Jun &amp; 28 Jun : 2PM - 5PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 06 Sep - Sun, 28 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(6);
      expect(result!.occurrences![0].start_time).toBe("14:00");
      expect(result!.occurrences![0].end_time).toBe("17:00");
    });

    // Variant: single date in parentheses "Saturday (28 Mar) : 11AM - 12PM"
    // Already covered in lite_joochiatpopiah25 test above
  });

  // #123: grouped notes write their dates without a year. Every date took the
  // first year in event_date, so a run across New Year put sessions a year off.
  describe("GROUPED dates across New Year (#123)", () => {
    const NEW_YEAR = "30 Dec &amp; 31 Dec: 8pm<br>2 Jan &amp; 3 Jan: 8pm";
    const dates = (notes: string, eventDate: string) =>
      parseOccurrenceText(notes, eventDate)?.occurrences?.map((o) => o.date);

    beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-20T19:00:00Z") })); // 03:00 SGT 21 Dec
    afterEach(() => vi.useRealTimers());

    it("event_date with the year only at the end ('30 Dec - 14 Feb 2027')", () => {
      expect(dates(NEW_YEAR, "30 Dec - 14 Feb 2027")).toEqual([
        "2026-12-30",
        "2026-12-31",
        "2027-01-02",
        "2027-01-03",
      ]);
    });

    it("event_date with both years ('Wed, 30 Dec 2026 - Sun, 14 Feb 2027')", () => {
      expect(dates(NEW_YEAR, "Wed, 30 Dec 2026 - Sun, 14 Feb 2027")).toEqual([
        "2026-12-30",
        "2026-12-31",
        "2027-01-02",
        "2027-01-03",
      ]);
    });

    it("a nine-month run ('Fri, 15 May - Sat, 27 Feb 2027', 22 SISTIC rows on 2026-10-11)", () => {
      const notes = "15 May &amp; 16 May: 8pm<br>26 Feb &amp; 27 Feb: 8pm";
      expect(dates(notes, "Fri, 15 May - Sat, 27 Feb 2027")).toEqual([
        "2026-05-15",
        "2026-05-16",
        "2027-02-26",
        "2027-02-27",
      ]);
    });

    // Every source but SISTIC passes the notes as event_date too.
    it("no year anywhere: a January session seen in December is next January", () => {
      const notes = "2 Jan &amp; 3 Jan: 8pm";
      expect(dates(notes, notes)).toEqual(["2027-01-02", "2027-01-03"]);
    });

    // "2000hrs" is a time, not a year: only a 20xx word counts as a year.
    it("a 24-hour time in the notes is not a year ('Season 2027: ... (2000hrs)')", () => {
      const notes = "Season 2027: 2 Jan &amp; 3 Jan : 8pm (2000hrs)";
      expect(dates(notes, notes)).toEqual(["2027-01-02", "2027-01-03"]);
    });
  });

  // =========================================================================
  // NON-SISTIC SOURCES — same parser handles all sources
  // =========================================================================
  describe("OnePA patterns", () => {
    // Source: onepa/Fitness Square Dance — "Every Second and Fourth Saturday"
    it("parses OnePA 'Every Second and Fourth Saturday' pattern", () => {
      const text =
        "Every Second and Fourth Saturday of the Month (1 January 2026 to 30 June 2026), 7:30 AM - 8:30 AM";
      const result = parseOccurrenceText(text, "1 January 2026 - 30 June 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([6]);
      expect(result!.startTime).toBe("07:30");
      expect(result!.endTime).toBe("08:30");
    });

    // Source: onepa/Chinese Calligraphy — "Last Friday of the month"
    it("parses OnePA 'Last Friday of the month' pattern", () => {
      const text = "Last Friday of the month, 10:00 AM - 12:00 PM";
      const result = parseOccurrenceText(text, "27 Mar 2026 - 24 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([5]);
    });

    // Source: onepa/Dance Fitness — "Wednesdays"
    it("parses OnePA standalone plural day 'Wednesdays'", () => {
      const text = "Wednesdays, 10:00 AM - 11:00 AM";
      const result = parseOccurrenceText(text, "15 Apr 2026 - 03 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([3]);
      expect(result!.startTime).toBe("10:00");
    });

    // Source: onepa/Fitness Bootcamp — "Excluding 1 May 2026 (Labour Day)"
    it("parses OnePA date range with exclusion text", () => {
      const text = "7pm - 8pm, Excluding 1 May 2026 (Labour Day)";
      const result = parseOccurrenceText(text, "10 Apr 2026 - 08 May 2026");
      // Parser should extract time; exclusions handled at generator level
      expect(result).toEqual({ startTime: "19:00", endTime: "20:00" });
    });

    // Source: onepa/Dover Fitness Gym — "Mon-Fri 6:30pm-9:30pm, Sat 10am-1pm, closed Sun/PH"
    it("parses OnePA multi-day schedule with closed days", () => {
      const text = "Mon-Fri 6:30pm-9:30pm, Sat 10am-1pm, closed Sun/PH";
      const result = parseOccurrenceText(text, "01 Jan 2026 - 31 Dec 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([1, 2, 3, 4, 5, 6]);
    });
  });

  describe("GBTB patterns", () => {
    // Source: gbtb/Nature Tours — "Every Sat & Sun"
    it("parses GBTB 'Every Sat & Sun' pattern", () => {
      const text = "Every Sat & Sun, 10:30am - 11:30am";
      const result = parseOccurrenceText(text, "Sat, 18 Apr - Sun, 31 Dec 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 6]); // Sun, Sat
      expect(result!.startTime).toBe("10:30");
    });

    // Source: gbtb/Botero: A Life in Fullness (IMBA Theatre) — venue open
    // EVERY day with two opening-hour bands. The en-dash weekday ranges
    // previously matched only the trailing "Thu:" → byDay ["TH"] ("Every
    // Thu") and the "Fri–Sun & PH" band was dropped entirely. The union of
    // Mon–Thu and Fri–Sun covers the whole week. The bands close at different
    // times, so the week is slots and not one P1D pattern (#336).
    it("parses en-dash weekday-range opening hours (Mon–Thu / Fri–Sun & PH), each with its hours", () => {
      const text =
        "Sun, 26 Apr - Mon, 31 Aug 2026  \n  Mon–Thu: 10.00am - 7.00pm \n Fri–Sun &amp; PH: 10.00am - 08.00pm  \n  IMBA Theatre (West Lawn, beside Bayfront Plaza)";
      const result = parseOccurrenceText(text, text);
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 1, 2, 3, 4, 5, 6]);
      expect(result!.startTime).toBe("10:00");
      expect(result!.startDate).toBe("2026-04-26");
      expect(result!.endDate).toBe("2026-08-31");
      expect(result!.slots!.map((x) => `${x.weekday} ${x.start_time}-${x.end_time}`)).toEqual([
        "0 10:00-20:00",
        "1 10:00-19:00",
        "2 10:00-19:00",
        "3 10:00-19:00",
        "4 10:00-19:00",
        "5 10:00-20:00",
        "6 10:00-20:00",
      ]);
      expect(result!.schedulePattern).toBeUndefined();
    });

    // Source: gbtb/Disney Garden of Wonder — plain date range + one daily
    // time band. The "Mon,"/"Sun," tokens are date PREFIXES ("Mon, 8 Jun"),
    // not a weekly cadence — previously they leaked into byDay ["SU","MO"]
    // ("Every Sun & Mon") via the eventDate fallback.
    it("does not mistake date-range weekday prefixes for a weekly cadence", () => {
      const text = "Mon, 8 Jun 2026 - Sun, 14 Mar 2027  \n  10.00am - 9.00pm  \n  Floral Fantasy";
      const result = parseOccurrenceText(text, text);
      expect(result).not.toBeNull();
      expect(result!.weekdays).toBeUndefined();
      expect(result!.startTime).toBe("10:00");
      expect(result!.endTime).toBe("21:00");
      expect(result!.schedulePattern?.byDay).toBeUndefined();
    });

    // Regression lock: genuine weekday lists ("Every Sat, Sun & Mon" —
    // gbtb/Borealis) must keep their P1W byDay untouched by the fixes above.
    it("keeps 'Every Sat, Sun & Mon' weekday lists intact (Borealis)", () => {
      const text = "Every Sat, Sun &amp; Mon \n  \n  8.00pm - 8.30pm  \n  Supertree Grove";
      const result = parseOccurrenceText(text, text);
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 1, 6]);
      expect(result!.schedulePattern!.repeatFrequency).toBe("P1W");
      expect(result!.schedulePattern!.byDay).toEqual(["SU", "MO", "SA"]);
    });
  });

  describe("Meetup patterns", () => {
    // Source: meetup/Toastmasters — "Every 2nd Friday of the month"
    it("parses Meetup 'Every 2nd Friday of the month' pattern", () => {
      const text = "Every 2nd Friday of the month, 7:00 PM - 9:45 PM";
      const result = parseOccurrenceText(text, "Friday, May 8, 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([5]);
      expect(result!.startTime).toBe("19:00");
      expect(result!.endTime).toBe("21:45");
    });
  });

  describe("SportHub patterns", () => {
    // Source: sportshub/Dragon Boat — multi-day with different times
    // SportHub extracts per-day data as explicit date+time from detail page
    it("parses SportHub explicit multi-day session list", () => {
      const text =
        "Fri, 22 May 2026 9AM - 6PM Sat, 23 May 2026 9AM - 6PM Sun, 24 May 2026 9AM - 12PM";
      const result = parseOccurrenceText(text, "22 - 24 May 2026, Friday to Sunday");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(3);
      expect(result!.occurrences![0].date).toBe("2026-05-22");
      expect(result!.occurrences![2].end_time).toBe("12:00");
    });

    // Source: sportshub/Xinyao — two shows different dates/times
    it("parses SportHub two-show explicit list", () => {
      const text = "Fri, 03 Jul 2026 7:30PM - 10PM Sun, 05 Jul 2026 3PM - 5:30PM";
      const result = parseOccurrenceText(text, "3 Jul 2026 - 5 Jul 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(2);
      expect(result!.occurrences![0]).toEqual({
        date: "2026-07-03",
        start_time: "19:30",
        end_time: "22:00",
      });
      expect(result!.occurrences![1]).toEqual({
        date: "2026-07-05",
        start_time: "15:00",
        end_time: "17:30",
      });
    });
  });

  describe("Eventbrite patterns", () => {
    // Source: eventbrite/Meditation — "Every Tuesday and Friday, 12:30-1pm"
    it("parses Eventbrite recurring day pattern", () => {
      const text = "Every Tuesday and Friday, 12:30 - 1pm";
      const result = parseOccurrenceText(text, "Tue 5 May - Fri 22 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([2, 5]);
      expect(result!.startTime).toBe("12:30");
    });
  });

  // =========================================================================
  // EDGE CASES
  // =========================================================================
  describe("edge cases", () => {
    it("returns null for empty string", () => {
      expect(parseOccurrenceText("", "Fri, 27 Mar - Fri, 17 Apr 2026")).toBeNull();
    });

    it("returns null for null input", () => {
      expect(parseOccurrenceText(null as unknown as string, "")).toBeNull();
    });

    it("returns null for whitespace-only notes", () => {
      expect(parseOccurrenceText("<p>&nbsp;</p>", "Fri, 27 Mar - Fri, 17 Apr 2026")).toBeNull();
    });

    // Museum hours format (not a typical recurring event)
    // Source: lkc2015
    it("parses museum hours format", () => {
      const notes =
        "<p>(10:00 AM to 06:00 PM)<br>Closed on Mondays<br><br><strong>Admission timings:&nbsp;</strong><br>10.00 AM&nbsp; – 01.00 PM<br>01.00 PM&nbsp; – 04.00 PM<br>04.00 PM&nbsp; – 06.00 PM<br><strong>Last entry at 04.30 PM</strong><br>&nbsp;<br>The different session timings are designed for capacity control purpose.<br>&nbsp;<br>It is a free-and-easy visit, and there is <u>no</u> time restriction once entered into the galleries.</p>";
      const result = parseOccurrenceText(notes, "Opens on all Tuesdays to Sundays");
      // Tue-Sun, the opening hours, weekly.
      expect(result).toEqual({
        weekdays: [0, 2, 3, 4, 5, 6],
        startTime: "10:00",
        endTime: "18:00",
        schedulePattern: {
          repeatFrequency: "P1W",
          byDay: ["SU", "TU", "WE", "TH", "FR", "SA"],
          scheduleTimezone: "Asia/Singapore",
          startTime: "10:00",
          endTime: "18:00",
        },
      });
    });
  });

  // =========================================================================
  // SCHEDULE PATTERN (I4) — schema.org Schedule on recognised cadences
  // =========================================================================
  describe("schedulePattern (I4)", () => {
    it("emits weekly P1W pattern for single weekday with time range", () => {
      const notes = "<p>Every Wednesdays: 7PM to 9PM</p>";
      const result = parseOccurrenceText(notes, "Wed, 07 Jan - Wed, 27 May 2026");
      expect(result).not.toBeNull();
      expect(result!.schedulePattern).toEqual({
        repeatFrequency: "P1W",
        byDay: ["WE"],
        startTime: "19:00",
        endTime: "21:00",
        scheduleTimezone: "Asia/Singapore",
      });
    });

    it("emits weekly P1W with multiple byDay codes (Tue & Thu)", () => {
      const notes = "<p>Every Tuesday &amp; Thursday : 4PM - 6PM</p>";
      const result = parseOccurrenceText(notes, "Tue, 02 Sep - Tue, 30 Jun 2026");
      expect(result).not.toBeNull();
      const sp = result!.schedulePattern!;
      expect(sp.repeatFrequency).toBe("P1W");
      expect(sp.byDay).toEqual(expect.arrayContaining(["TU", "TH"]));
      expect(sp.byDay).toHaveLength(2);
      expect(sp.startTime).toBe("16:00");
      expect(sp.endTime).toBe("18:00");
    });

    it("emits weekly P1W with a contiguous day range (Tue - Fri)", () => {
      const notes = "<p>Tue - Fri: 7.30pm</p>";
      const result = parseOccurrenceText(notes, "Thu, 09 Apr 2026 - Sat, 2 May 2026");
      expect(result).not.toBeNull();
      const sp = result!.schedulePattern!;
      expect(sp.repeatFrequency).toBe("P1W");
      expect(sp.byDay).toEqual(["TU", "WE", "TH", "FR"]);
      expect(sp.startTime).toBe("19:30");
    });

    it("emits daily P1D when text says Daily and no weekdays", () => {
      const result = parseOccurrenceText("<p>Open daily</p>", "Daily");
      // No time in the text, so the pattern carries none either.
      expect(result).toEqual({
        schedulePattern: { repeatFrequency: "P1D", scheduleTimezone: "Asia/Singapore" },
      });
    });

    it("emits monthly P1M for 'Last Friday of the month'", () => {
      const text = "Last Friday of the month, 10:00 AM - 12:00 PM";
      const result = parseOccurrenceText(text, "27 Mar 2026 - 24 Apr 2026");
      expect(result).not.toBeNull();
      const sp = result!.schedulePattern!;
      expect(sp.repeatFrequency).toBe("P1M");
      expect(sp.byDay).toEqual(["FR"]);
    });

    it("emits monthly P1M for 'Every 2nd Friday of the month'", () => {
      const text = "Every 2nd Friday of the month, 7:00 PM - 9:45 PM";
      const result = parseOccurrenceText(text, "Friday, May 8, 2026");
      expect(result).not.toBeNull();
      const sp = result!.schedulePattern!;
      expect(sp.repeatFrequency).toBe("P1M");
      expect(sp.byDay).toEqual(["FR"]);
      expect(sp.startTime).toBe("19:00");
      expect(sp.endTime).toBe("21:45");
    });

    it("returns null schedulePattern for explicit occurrence list (no cadence)", () => {
      // EXPLICIT format with non-cadence dates — occurrences should be the
      // source of truth; no SchedulePattern should be emitted.
      const notes =
        "<p>Wed, 15 Apr 2026 4PM - 5.30PM</p><p>Sun, 19 Apr 2026, 4PM - 5.30PM</p><p>Fri, 01 May 2026, 1PM - 2.30PM</p>";
      const result = parseOccurrenceText(notes, "Wed, 15 Apr - Fri, 01 May 2026");
      expect(result).toEqual({
        occurrences: [
          { date: "2026-04-15", start_time: "16:00", end_time: "17:30" },
          { date: "2026-04-19", start_time: "16:00", end_time: "17:30" },
          { date: "2026-05-01", start_time: "13:00", end_time: "14:30" },
        ],
      });
    });

    it("returns null for a cadence that names no time ('Every Friday of the month')", () => {
      // RECURRING with no specific time. "emits daily P1D when text says Daily
      // and no weekdays" pins a pattern that omits startTime/endTime.
      const text = "Every Friday of the month";
      const result = parseOccurrenceText(text, "01 Jan 2026 - 31 Dec 2026");
      expect(result).toBeNull();
    });

    it("emits scheduleTimezone defaulting to Asia/Singapore", () => {
      const notes = "<p>Every Saturday, 2PM - 3PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 13 Sep - Sat, 27 Jun 2026");
      expect(result!.schedulePattern?.scheduleTimezone).toBe("Asia/Singapore");
    });

    // SISTIC writes the year only at the end of a range, so for a run that
    // crosses New Year the one written year belongs to the END. Giving the
    // start that year put it after the end, and a backwards window holds no
    // weekly session at all — the event lost every occurrence (#267).
    describe("a run that crosses New Year", () => {
      it("starts 'Sat, 06 Dec - Sat, 25 Apr 2026' in Dec 2025", () => {
        const result = parseOccurrenceText(
          "Every Saturday : 2PM - 3PM",
          "Sat, 06 Dec - Sat, 25 Apr 2026",
        );
        expect(result).toMatchObject({ startDate: "2025-12-06", endDate: "2026-04-25" });
      });

      it("starts 'Wed, 30 Dec - Sun, 14 Feb 2027' in Dec 2026", () => {
        const result = parseOccurrenceText(
          "Every Wednesday : 8PM",
          "Wed, 30 Dec - Sun, 14 Feb 2027",
        );
        expect(result).toMatchObject({ startDate: "2026-12-30", endDate: "2027-02-14" });
      });

      // PR #475 review: one year back is not enough for a run longer than a
      // year. The weekday of the start says which year it is.
      it("starts 'Thu, 04 Dec - Sat, 30 Jan 2027' in Dec 2025, when 4 Dec is a Thursday", () => {
        const result = parseOccurrenceText(
          "<p>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>",
          "Thu, 04 Dec - Sat, 30 Jan 2027",
        );
        expect(result).toMatchObject({ startDate: "2025-12-04", endDate: "2027-01-30" });
      });

      it("starts 'Mon, 05 Jan - Sat, 30 Jan 2027' in Jan 2026, though no month is crossed", () => {
        const result = parseOccurrenceText(
          "<p>Every Monday - Saturday : 10.45AM</p>",
          "Mon, 05 Jan - Sat, 30 Jan 2027",
        );
        expect(result).toMatchObject({ startDate: "2026-01-05", endDate: "2027-01-30" });
      });

      it("keeps the nearest year when the end's own weekday contradicts its year", () => {
        const text = "Sat, 26 Dec - Sun, 27 Dec 2027 10.00am - 6.00pm Australian Garden";
        expect(parseOccurrenceText(text, text)).toMatchObject({
          startDate: "2027-12-26",
          endDate: "2027-12-27",
        });
      });

      it("keeps a start that writes its own year, and a same-year run", () => {
        expect(
          parseOccurrenceText("Every Saturday : 2PM - 3PM", "Sat, 06 Dec 2025 - Sat, 25 Apr 2026"),
        ).toMatchObject({ startDate: "2025-12-06", endDate: "2026-04-25" });
        expect(
          parseOccurrenceText("Every Saturday : 2PM - 3PM", "Sat, 18 Apr - Sun, 31 Dec 2026"),
        ).toMatchObject({ startDate: "2026-04-18", endDate: "2026-12-31" });
      });
    });
  });

  // #269: `event_occurrences.date` is a DATE column and "2027-02-29" is not a
  // date — Postgres refuses it and the event's whole session set is lost.
  describe("a day the calendar does not have", () => {
    it("is not written as an occurrence date", () => {
      const result = parseOccurrenceText(
        "<p>Mon, 29 Feb 2027, 2PM</p><p>Wed, 10 Mar 2027, 2PM</p><p>Wed, 17 Mar 2027, 2PM</p>",
        "Mon, 29 Feb 2027 - Wed, 17 Mar 2027",
      );
      expect(result!.occurrences!.map((o) => o.date)).toEqual(["2027-03-10", "2027-03-17"]);
    });

    // PR #475 review: a list needs two sessions to be one, and with the
    // impossible day gone the real session went too.
    it("does not take the one real session of a list with it", () => {
      const result = parseOccurrenceText(
        "<p>Sun, 28 Feb 2027 8PM</p><p>Mon, 29 Feb 2027 8PM</p>",
        "Sun, 28 Feb - Mon, 1 Mar 2027",
      );
      expect(result!.occurrences).toEqual([
        { date: "2027-02-28", start_time: "20:00", end_time: null },
      ]);
    });

    it("leaves the other date of the only dated line", () => {
      resetStructureWarnings();
      const result = parseOccurrenceText("30 &amp; 31 Jun 2027, 7.30pm", "", "sistic");
      expect(result!.occurrences).toEqual([
        { date: "2027-06-30", start_time: "19:30", end_time: null },
      ]);
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({ detail: expect.stringContaining('"31 Jun 2027"'), count: 1 }),
      ]);
    });

    it("names a first date of a list that does not exist", () => {
      resetStructureWarnings();
      const result = parseOccurrenceText("31 Jun, 5 Jul &amp; 6 Jul 2027: 7pm", "", "sistic");
      expect(result!.occurrences!.map((o) => o.date)).toEqual(["2027-07-05", "2027-07-06"]);
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({ detail: expect.stringContaining('"31 Jun 2027"') }),
      ]);
    });

    it.each([
      ["a list", "<p>Sun, 28 Feb 2027 8PM</p><p>Mon, 29 Feb 2027 8PM</p>", "29 Feb 2027"],
      ["a day with its times", "<p>Mon, 29 Feb 2027: 2PM, 8PM</p>", "29 Feb 2027"],
      ["grouped dates", "30 Apr & 31 Apr : 8PM", "31 Apr 2027"],
    ])("is named in the digest when it was in %s", (_shape, notes, day) => {
      resetStructureWarnings();
      parseOccurrenceText(notes, "Fri, 30 Apr 2027", "sistic");
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({
          source: "sistic",
          detail: `"${day}" is not on the calendar, so no date was read from it`,
          kind: "unwritten",
        }),
      ]);
    });

    // PR #475 review: with its one day dropped, "Saturday (31 Apr)" was read as
    // every Saturday of the run.
    it.each([
      ["in brackets", "Saturday (31 Apr) : 11AM - 12PM"],
      ["in brackets, two of them", "Sat (31 Apr, 31 Jun) : 11AM - 12PM"],
      ["behind its weekday", "Sat, 31 Apr & 31 Jun : 11AM - 12PM"],
      ["with its year and times", "Saturday, 31 Apr 2027: 11AM, 2PM"],
    ])("does not make its line a weekly rule, %s", (_shape, notes) => {
      expect(parseOccurrenceText(notes, "Sat, 03 Apr - Wed, 30 Jun 2027")).toBeNull();
      expect(parseOccurrenceText(notes, notes)).toBeNull();
    });

    it.each([
      ["Every Sunday : 2PM - 3PM<br>Saturday (31 Apr) : 11AM - 12PM", [0], "14:00"],
      ["Mon - Fri : 10AM - 6PM<br>Sat, 31 Apr 2027: 11AM", [1, 2, 3, 4, 5], "10:00"],
    ])("leaves the weekly rule beside it: %s", (notes, weekdays, startTime) => {
      const result = parseOccurrenceText(notes, "Sat, 03 Apr - Wed, 30 Jun 2027");
      expect(result).toMatchObject({ weekdays, startTime });
    });

    it("is read as itself in a leap year", () => {
      const result = parseOccurrenceText(
        "<p>Tue, 29 Feb 2028, 2PM</p><p>Fri, 10 Mar 2028, 2PM</p>",
        "Tue, 29 Feb 2028 - Fri, 10 Mar 2028",
      );
      expect(result!.occurrences!.map((o) => o.date)).toEqual(["2028-02-29", "2028-03-10"]);
    });

    it("is not a RECURRING bound", () => {
      const result = parseOccurrenceText(
        "Every Saturday : 2PM - 3PM",
        "Sun, 29 Feb 2027 - Sat, 25 Apr 2027",
      );
      expect(result!.startDate).toBeUndefined();
      expect(result!.endDate).toBe("2027-04-25");
    });

    // #598: gbtb writes the run and its hours in one text, so the last day
    // stands beside a time and was named as a session that is missing.
    it.each([
      ["Every Saturday : 2PM - 3PM", "Sat, 27 Mar - Sat, 31 Apr 2027"],
      [
        "Sat, 27 Mar - Sat, 31 Apr 2027 9.00am - 9.00pm",
        "Sat, 27 Mar - Sat, 31 Apr 2027 9.00am - 9.00pm",
      ],
    ])("is the last day of its month when a run ends on it: %s", (notes, eventDate) => {
      resetStructureWarnings();
      const result = parseOccurrenceText(notes, eventDate, "gbtb");
      expect(result).toMatchObject({ startDate: "2027-03-27", endDate: "2027-04-30" });
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({
          detail: '"31 Apr 2027" is not on the calendar, so the event ends on 2027-04-30',
          count: 1,
        }),
      ]);
    });

    it("is still named as a session when it is the last of two shows", () => {
      resetStructureWarnings();
      const text = "Sat, 27 Mar 2027, 7.30pm - Sat, 31 Apr 2027, 7.30pm";
      expect(parseOccurrenceText(text, text, "sistic")!.occurrences).toHaveLength(1);
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({ detail: expect.stringContaining("no date was read from it") }),
      ]);
    });
  });

  // Every session a text names. A dated text reads as "2026-04-08 19:30", a
  // weekly one as "Sat 10:00-13:00"; `null` leaves the text to the DeepSeek
  // backstop.
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function sessionsOf(notes: string, eventDate = ""): string[] | null {
    const parsed = parseOccurrenceText(notes, eventDate);
    if (!parsed) return null;
    const time = (start: string, end?: string | null) => (end ? `${start}-${end}` : start);
    if (parsed.occurrences) {
      return parsed.occurrences.map((o) => `${o.date} ${time(o.start_time!, o.end_time)}`);
    }
    if (parsed.slots) {
      return parsed.slots.map(
        (x) =>
          `${x.nth ? `${x.nth.join("+")} ` : ""}${DAYS[x.weekday]} ${time(x.start_time, x.end_time)}`,
      );
    }
    return (parsed.weekdays ?? []).map(
      (d) => `${DAYS[d]} ${time(parsed.startTime!, parsed.endTime)}`,
    );
  }
  const every = (days: string, hours: string) => days.split(" ").map((d) => `${d} ${hours}`);
  const ALL_WEEK = "Sun Mon Tue Wed Thu Fri Sat";

  describe("a list of dates (#333)", () => {
    const APRIL = "Wed, 8 Apr 2026, 7.30pm - Tue, 28 Apr 2026, 7.30pm";
    const THREE = ["2026-04-08 19:30", "2026-04-22 19:30", "2026-04-28 19:30"];

    it.each([
      ["commas, then &", "8 Apr, 22 Apr &amp; 28 Apr: 7.30pm"],
      ["commas only", "8 Apr, 22 Apr, 28 Apr: 7.30pm"],
      ["& only", "8 Apr &amp; 22 Apr &amp; 28 Apr: 7.30pm"],
      ["and", "8 Apr, 22 Apr and 28 Apr: 7.30pm"],
      ["the month written once", "8, 22 &amp; 28 Apr: 7.30pm"],
      ["a weekday on every date", "Wed, 8 Apr, Wed, 22 Apr &amp; Tue, 28 Apr: 7.30pm"],
      ["one year at the end", "8 Apr, 22 Apr &amp; 28 Apr 2026: 7.30pm"],
      ["one year and no colon", "8, 22 &amp; 28 Apr 2026, 7.30pm"],
    ])("keeps every date: %s", (_name, notes) => {
      expect(sessionsOf(`<p>${notes}</p>`, APRIL)).toEqual(THREE);
    });

    it("puts December before the January that carries the year", () => {
      expect(sessionsOf("<p>30 Dec, 2 Jan &amp; 3 Jan 2027: 8pm</p>")).toEqual([
        "2026-12-30 20:00",
        "2027-01-02 20:00",
        "2027-01-03 20:00",
      ]);
    });

    it("gives every date the one year of a list that is not in order", () => {
      expect(sessionsOf("<p>Sat, 20 Jun &amp; Sat, 9 May 2026: 7pm</p>")).toEqual([
        "2026-06-20 19:00",
        "2026-05-09 19:00",
      ]);
    });

    it("keeps a list in order that starts more than half a year before its last date", () => {
      const notes = "<p>6 Jun, 4 Jul, 1 Aug, 5 Sep, 3 Oct, 7 Nov, 5 Dec &amp; 2 Jan 2027: 7pm</p>";
      expect(sessionsOf(notes)).toEqual([
        "2026-06-06 19:00",
        "2026-07-04 19:00",
        "2026-08-01 19:00",
        "2026-09-05 19:00",
        "2026-10-03 19:00",
        "2026-11-07 19:00",
        "2026-12-05 19:00",
        "2027-01-02 19:00",
      ]);
    });

    it("puts each date of a list without a year inside the run", () => {
      expect(sessionsOf("15 May, 26 Feb: 8pm", "Fri, 15 May - Sat, 27 Feb 2027")).toEqual([
        "2026-05-15 20:00",
        "2027-02-26 20:00",
      ]);
    });

    it("reads a list joined by 'and' when it is the whole text", () => {
      expect(sessionsOf("4 and 7 Jan 2027 8pm")).toEqual(["2027-01-04 20:00", "2027-01-07 20:00"]);
    });

    // National Gallery, "Escaped the Art" and "Art for Young Explorers".
    it("reads a dated line that is the whole text", () => {
      expect(sessionsOf("4, 11, 18, 25 Jan 2025, 10.30am - 12.30pm")).toEqual([
        "2025-01-04 10:30-12:30",
        "2025-01-11 10:30-12:30",
        "2025-01-18 10:30-12:30",
        "2025-01-25 10:30-12:30",
      ]);
    });

    it("does not take a number that is no date for a day", () => {
      const rooms = "<p>Level 5, 12 Mar: 2PM</p><p>Room 3, 19 Mar: 2PM</p>";
      expect(sessionsOf(rooms, "Thu, 12 Mar - Thu, 19 Mar 2026")).toEqual([
        "2026-03-12 14:00",
        "2026-03-19 14:00",
      ]);
      const inBrackets = "<p>Thursday (Level 5, 12 Mar) : 2PM</p>";
      expect(sessionsOf(inBrackets, "Thu, 12 Mar - Thu, 19 Mar 2026")).toEqual([
        "2026-03-12 14:00",
      ]);
    });

    it("does not take the date of something else for the first of a list", () => {
      expect(sessionsOf("Tickets on sale 1 Dec, 5 Jan: 7pm", "Tue, 5 Jan 2027")).toEqual([
        "2027-01-05 19:00",
      ]);
      expect(sessionsOf("Registration closes 20 Dec, 5 Jan 2027 7pm, 6 Jan 2027 7pm")).toEqual([
        "2027-01-05 19:00",
        "2027-01-06 19:00",
      ]);
      expect(sessionsOf("Tickets: 5 Jan &amp; 6 Jan: 7pm", "Tue, 5 Jan 2027")).toEqual([
        "2027-01-05 19:00",
        "2027-01-06 19:00",
      ]);
      expect(sessionsOf("Session: 1, 22 Jan 2027: 7pm")).toEqual(["2027-01-22 19:00"]);
      expect(sessionsOf("Book by 3 Jan, 9 Jan 2027: 7pm")).toEqual(["2027-01-09 19:00"]);
    });

    it("reads a list after a time", () => {
      expect(sessionsOf("30 &amp; 31 Dec 2026: 8pm; 2 &amp; 3 Jan 2027: 3pm")).toEqual([
        "2026-12-30 20:00",
        "2026-12-31 20:00",
        "2027-01-02 15:00",
        "2027-01-03 15:00",
      ]);
    });

    // NLB. The title runs straight into the first number, so the list has no
    // clear start, and half of a list is not an answer.
    it("leaves a list it can read only in part to the backstop", () => {
      const notes = "The Legend of the Garfish 21, 22, 28, 29 Aug &amp; 4, 5 Sep 2026 7 pm";
      expect(sessionsOf(notes)).toBeNull();
      expect(sessionsOf("21 - 29 Aug &amp; 4, 5 Sep 2026 7pm")).toBeNull();
    });
  });

  describe("a range of days right before the time (#335)", () => {
    it.each([
      ["Monday to Sunday 9pm - 2am", every(ALL_WEEK, "21:00-02:00")],
      ["Monday to Sunday: 9pm - 2am", every(ALL_WEEK, "21:00-02:00")],
      ["Monday to Friday 9am - 5pm", every("Mon Tue Wed Thu Fri", "09:00-17:00")],
      ["Mon – Fri 9am - 5pm", every("Mon Tue Wed Thu Fri", "09:00-17:00")],
      ["Mon — Fri 9am - 5pm", every("Mon Tue Wed Thu Fri", "09:00-17:00")],
      ["Mon-Fri 9am - 5pm", every("Mon Tue Wed Thu Fri", "09:00-17:00")],
      ["Tuesdays to Sundays 10:30AM - 6PM", every("Sun Tue Wed Thu Fri Sat", "10:30-18:00")],
      ["Tue - Thu & Sat 7pm", every("Tue Wed Thu Sat", "19:00")],
    ])("%s", (notes, expected) => {
      expect(sessionsOf(notes)).toEqual(expected);
    });

    it("is not a range of dates", () => {
      expect(sessionsOf("Mon, 05 Jan - Fri, 30 Jan 2027 9am - 5pm")).toEqual([]);
    });
  });

  describe("a week with more than one time (#336)", () => {
    // SISTIC detail of 2026-12-22, lite_heritageinacup2025.
    it("gives each day its own sessions", () => {
      const notes =
        "<p>Tuesday : 7PM - 10PM</p><p>Friday : 10AM - 1PM</p><p>Saturday : 10AM - 1PM, 1PM - 4PM &amp; 4PM - 7PM</p><p>Sunday : 10AM - 1PM &amp; 1PM - 4PM</p>";
      expect(sessionsOf(notes, "Sat, 06 Sep - Sun, 27 Dec 2026")).toEqual([
        "Sun 10:00-13:00",
        "Sun 13:00-16:00",
        "Tue 19:00-22:00",
        "Fri 10:00-13:00",
        "Sat 10:00-13:00",
        "Sat 13:00-16:00",
        "Sat 16:00-19:00",
      ]);
    });

    it.each([
      [
        "Saturdays and Sundays: 1PM &amp; 5PM",
        ["Sun 13:00", "Sun 17:00", "Sat 13:00", "Sat 17:00"],
      ],
      [
        "Tuesdays &amp; Saturdays : 10AM - 12.30PM or 2PM - 4.30PM",
        ["Tue 10:00-12:30", "Tue 14:00-16:30", "Sat 10:00-12:30", "Sat 14:00-16:30"],
      ],
      ["Sat 8:00PM, Sun: 3PM", ["Sun 15:00", "Sat 20:00"]],
      ["Sat 8pm, Fri 8pm, Sat 3pm", ["Fri 20:00", "Sat 15:00", "Sat 20:00"]],
      // National Gallery, "Highlights of the Gallery", "Building Highlights" and a tour of 2025.
      [
        "| English: Thu-Fri 11am | Japanese: Every 1st and 3rd Thu 1.30pm",
        ["Thu 11:00", "1+3 Thu 13:30", "Fri 11:00"],
      ],
      ["| English, Sat-Sun 3.30pm | Mandarin, Sun 1.30pm", ["Sun 13:30", "Sun 15:30", "Sat 15:30"]],
      [
        "<p>18 Jan-2 Feb 2025, Sat: 2pm, 3.30pm, Sun: 2pm</p>",
        ["Sun 14:00", "Sat 14:00", "Sat 15:30"],
      ],
      // Gardens by the Bay, "SG50 Lattice".
      [
        "Ongoing \n  \n  Fri: 4.00pm - 10.00pm \n Sat: 8.00am - 10.00pm  \n  SG50 Lattice",
        ["Fri 16:00-22:00", "Sat 08:00-22:00"],
      ],
    ])("%s", (notes, expected) => {
      expect(sessionsOf(notes)).toEqual(expected);
    });

    it.each([", ", "; ", ". ", " | ", " & "])(
      "reads two schedules of a line joined by %j",
      (mark) => {
        expect(sessionsOf(`Sat 3pm${mark}Sun 5pm`)).toEqual(["Sun 17:00", "Sat 15:00"]);
      },
    );

    it.each(["p", "li", "div"])("ends a line at </%s>", (tag) => {
      const notes = ["Fri: 8pm", "Sat: 3pm", "Drama Centre"].map((x) => `<${tag}>${x}</${tag}>`);
      expect(sessionsOf(notes.join(""))).toEqual(["Fri 20:00", "Sat 15:00"]);
    });

    it("gives a day that only the last line names the first time, as before", () => {
      expect(sessionsOf("Tue: 7pm<br>Fri: 10am<br>Sat 5pm (members only)")).toEqual([
        "Tue 19:00",
        "Fri 10:00",
        "Sat 19:00",
      ]);
    });

    it("keeps the days of a week without a time", () => {
      const parsed = parseOccurrenceText("Every 2nd Friday of the month", "");
      expect(parsed!.weekdays).toEqual([5]);
      expect(parsed!.slots).toBeUndefined();
    });

    // `weekdays` and `startTime` alone are the first time on every day: a caller
    // that leaves `slots` out brings #336 back without an error.
    it("is passed on by every source that expands a week", () => {
      const src = new URL("../../src/", import.meta.url);
      const inFolder = (folder: string) =>
        readdirSync(new URL(folder, src)).map((file) => `${folder}${file}`);
      const expanding = [
        "lib/occurrences/pending-occurrences.ts",
        ...inFolder("lib/handlers/"),
        ...inFolder("sources/"),
      ]
        .map((file) => ({ file, code: readFileSync(new URL(file, src), "utf8") }))
        .filter(({ code }) => code.includes("parseOccurrenceText("));
      // A source without a rule of its own calls `attachPendingOccurrences`.
      expect(expanding.map((s) => s.file)).toEqual([
        "lib/occurrences/pending-occurrences.ts",
        "lib/handlers/gbtb.ts",
        "lib/handlers/sistic-detail.ts",
        "sources/eventbrite.ts",
        "sources/gardens-by-the-bay.ts",
        "sources/national-gallery.ts",
      ]);
      const without = expanding.filter(({ code }) => !code.includes("slots: parsed.slots"));
      expect(without.map((s) => s.file)).toEqual([]);
    });

    // PR #487 review: a line that is not schedule alone adds nothing, whatever its
    // words are. Each of these was read right before #336 let a day have several times.
    const EVENING = every("Fri Sat", "20:00-22:00");

    it.each([
      "Early bird sale ends Fri, 6pm",
      "Booking closes Fri, 6pm",
      "Sale starts Fri, 10am",
      "Show ends Fri &amp; Sat, 10pm",
      "Pre-show talk: Sat, 7.15pm",
      "Hotline: Fri &amp; Sat 9am - 6pm",
      "Cafe: Fri &amp; Sat 8am - 6pm",
      "Doors open Sat 7pm",
      "Last admission: Fri &amp; Sat 9pm",
      "Box office<br>Fri &amp; Sat: 9am - 5pm",
      "Box office<br>Fri: 9am - 5pm<br>Sat: 9am - 1pm",
      "Qwerty<br>Fri &amp; Sat: 9am - 5pm",
    ])("adds no session for a line that says anything else: %s", (line) => {
      for (const mark of ["<br>", "</p><p>", ". ", "; ", " | "]) {
        expect([mark, sessionsOf(`<p>Every Fri &amp; Sat: 8pm - 10pm${mark}${line}</p>`)]).toEqual([
          mark,
          EVENING,
        ]);
      }
    });

    it.each([
      ["Every Sat 8pm, 7.30pm check in", "20:00"],
      ["Every Sat 8pm, 10pm end", "20:00"],
      ["Every Sat 8pm (7pm doors)", "20:00"],
      ["<p>Every Sat 8pm, 7pm\ndoors open</p>", "20:00"],
      ["Every Sat 7pm - 9pm, 10pm curfew", "19:00-21:00"],
      ["Every Sat 7pm - 9pm, 10pm", "19:00-21:00"],
      ["Every Sat 7pm, 9pm - 10pm", "19:00"],
      ["Every Sat 7pm - 9pm, 2 - 4pm", "19:00-21:00"],
      ["Every Sat: 8pm<br>1 Feb - 28 Feb 2027<br>Every Sat: 3pm", "20:00"],
    ])("adds no session when a line is not clear: %s", (notes, time) => {
      expect(sessionsOf(notes)).toEqual([`Sat ${time}`]);
    });

    it("keeps two sessions that differ in the week of the month", () => {
      expect(sessionsOf("Every 1st Sat 10am - 12pm; every 2nd Sat 11am - 1pm")).toEqual([
        "1 Sat 10:00-12:00",
        "2 Sat 11:00-13:00",
      ]);
    });

    it.each([
      "Check-in begins 30 minutes before",
      "Lunch provided",
      "Registration fee: $5",
      "Registration opens on 1 Jul",
      "Doors open 30 minutes before",
      "Last entry half an hour before",
      "- 2 hours including interval",
      "(Last Admission: 5pm)",
    ])("keeps the last session of the day before the line: %s", (next) => {
      expect(sessionsOf(`<p>Sat, 01 Aug 2026: 9.30AM &amp; 2.30PM</p><p>${next}</p>`)).toEqual([
        "2026-08-01 09:30",
        "2026-08-01 14:30",
      ]);
    });

    // PR #487 review: without a pattern the site takes a Gardens by the Bay
    // show for an exhibition (`isAllDayEvent`) and lists it once.
    it.each([
      [
        "Every Sat, Sun &amp; Mon 7.45pm - 8.00pm &amp; 8.45pm - 9.00pm",
        { repeatFrequency: "P1W", byDay: ["SU", "MO", "SA"] },
      ],
      [
        "Wed - Fri: 4.00pm - 10.00pm Sat &amp; Sun: 8.00am - 10.00pm",
        { repeatFrequency: "P1W", byDay: ["SU", "WE", "TH", "FR", "SA"] },
      ],
      ["Every 1st Sat of the month, 2pm &amp; 4pm", { repeatFrequency: "P1M", byDay: ["SA"] }],
    ])("has a pattern of its days, with no time: %s", (notes, pattern) => {
      const parsed = parseOccurrenceText(notes, notes)!;
      expect(parsed.slots!.length).toBeGreaterThan(1);
      expect(parsed.schedulePattern).toEqual({ ...pattern, scheduleTimezone: "Asia/Singapore" });
    });

    it("keeps one schedule for the whole week as one pattern", () => {
      const parsed = parseOccurrenceText("Tue - Fri: 7.30pm", "");
      expect(parsed!.slots).toBeUndefined();
      expect(parsed!.schedulePattern!.byDay).toEqual(["TU", "WE", "TH", "FR"]);
    });

    // lite_make3pastry and lite_botanicalblueprintws0126: the second line holds
    // for some months only, which a weekly slot cannot say. Read as before.
    it.each([
      "<p>Every Monday : 10.45AM - 12.30PM<br><strong>April to June 2026 Sessions</strong><br>Every Monday : 10.30AM - 12.45PM</p>",
      "<p>Every Monday : 10.45AM - 12.30PM<br><strong>June Schedule</strong><br>Every Monday : 2PM - 4PM</p>",
      "<p>Every Monday : 10.45AM - 12.30PM<br>School holidays<br>Every Monday : 2PM - 4PM</p>",
    ])("keeps the first time when a line belongs to a part of the year", (notes) => {
      expect(sessionsOf(notes)).toEqual(["Mon 10:45-12:30"]);
    });

    it("keeps the first time when an ordinal belongs to one day of the list", () => {
      expect(sessionsOf("Every 1st Fri and 3rd Sat, 7pm &amp; 9pm")).toEqual([
        "Fri 19:00",
        "Sat 19:00",
      ]);
    });
  });

  describe("several sessions on a dated line (#350)", () => {
    // SISTIC detail of 2026-12-22, lite_travelsketchingworkshop01.
    it("keeps the afternoon session of Travel Sketching", () => {
      const notes =
        "<p><strong><u>January 2027 Sessions</u></strong><br>Sun, 03 Jan 2027 10AM - 1PM</p>" +
        "<p>Sun, 24 Jan 2027 10AM - 1PM &amp; 2.30PM - 5.30PM<br><br>" +
        "<strong><u>February 2027 Sessions</u></strong><br>Sun, 14 Feb 2027 10AM - 1PM</p>";
      expect(sessionsOf(notes, "Sun, 07 Sep - Sun, 14 Feb 2027")).toEqual([
        "2027-01-03 10:00-13:00",
        "2027-01-24 10:00-13:00",
        "2027-01-24 14:30-17:30",
        "2027-02-14 10:00-13:00",
      ]);
    });

    // Gardens by the Bay, "Marine Band".
    it("reads two sessions of the only day", () => {
      expect(sessionsOf("Wed, 1 Jul 2026 2.00pm - 2.45pm &amp; 4.00pm - 4.45pm")).toEqual([
        "2026-07-01 14:00-14:45",
        "2026-07-01 16:00-16:45",
      ]);
    });

    it("keeps the ends after a colon", () => {
      expect(sessionsOf("28 Nov 2026: 3pm - 4pm 30 Nov 2026: 1pm - 2pm &amp; 4pm - 5pm")).toEqual([
        "2026-11-28 15:00-16:00",
        "2026-11-30 13:00-14:00",
        "2026-11-30 16:00-17:00",
      ]);
    });

    // Gardens by the Bay, "Music in the Gardens": the days, then a line for each.
    it("keeps the ends after a line of dates", () => {
      const text =
        "Sat, 28 Nov 2026 &amp;&nbsp;Mon, 30 Nov 2026 \n  \n  28 Nov 2026: 3.00pm - 4.00pm \n 30 Nov 2026: 1.00pm - 2.00pm  \n  Outside Flower Dome entrance";
      expect(sessionsOf(text, text)).toEqual(["2026-11-28 15:00-16:00", "2026-11-30 13:00-14:00"]);
    });

    it("keeps the dates of the lines that say more", () => {
      const notes =
        "Sat, 9 Jan 2027: 3pm<br>Sat, 9 Jan 2027: 8pm (in Mandarin)<br>Sun, 10 Jan 2027: 3pm (in Mandarin)";
      expect(sessionsOf(notes)).toEqual([
        "2027-01-09 15:00",
        "2027-01-09 20:00",
        "2027-01-10 15:00",
      ]);
    });

    it("reads the only dated line with its weekdays first", () => {
      expect(sessionsOf("Sat and Sun, 6 &amp; 7 Jun 2026, 7.30pm")).toEqual([
        "2026-06-06 19:30",
        "2026-06-07 19:30",
      ]);
    });

    // PR #487 review: the run shrank to the one or two dates of the line.
    it.each([
      "Mon, 4 Jan - Sun, 31 Jan 2027<br>Closed on 18 &amp; 19 Jan 2027<br>10.00am - 6.00pm",
      "Closed on 18 &amp; 19 Jan 2027<br>10.00am - 6.00pm",
      "Daily<br>10am - 6pm<br>Extended hours: 9 &amp; 10 Jan 2027, 10am - 9pm",
      "Daily: 10am - 6pm<br>Guided tours: 9 &amp; 10 Jan 2027, 2pm",
      "9 &amp; 10 Jan 2027, 2pm (guided tours)<br>10am - 6pm",
      "9 &amp; 10 Jan 2027, 2pm (guided tours). Open daily.",
      "9 &amp; 10 Jan 2027, 2pm<br>Open daily",
      "Guided tours: 9 Jan &amp; 10 Jan 2027, 2pm",
      "Closed on 18 Jan &amp; 19 Jan 2027<br>10am - 6pm",
    ])("does not shrink a run to the only line with dates: %s", (notes) => {
      expect(parseOccurrenceText(notes, "")?.occurrences).toBeUndefined();
    });

    it("gives no list when none of its days exists", () => {
      expect(sessionsOf("30 &amp; 31 Feb 2027, 7.30pm")).toBeNull();
    });

    it("leaves one session of one day to the caller", () => {
      expect(sessionsOf("Sat, 23 Jan 2027 7.30PM - 9.30PM")).toEqual([]);
    });

    it("does not let one dated line stand for the weekly hours beside it", () => {
      const notes = "PH: 1 &amp; 2 Jan 2027 10am. Mon - Fri 9am - 5pm";
      expect(sessionsOf(notes)).toEqual(every("Mon Tue Wed Thu Fri", "09:00-17:00"));
    });
  });

  describe("a month written in full (#531)", () => {
    // SISTIC detail of 2026-12-23, lite_ffpianosalon0204.
    it("reads a line per show", () => {
      const notes = "<p>Fri, 02 April 2027 8PM - 9PM</p><p>Sun, 04 April 2027 12PM - 1PM</p>";
      expect(sessionsOf(notes, "Fri, 02 Apr - Sun, 04 Apr 2027")).toEqual([
        "2027-04-02 20:00-21:00",
        "2027-04-04 12:00-13:00",
      ]);
    });

    // SISTIC detail that went to DeepSeek in 2026: "Thu, 4 Jun 2026 - Sun, 14 Jun 2026".
    it("reads a list of days", () => {
      const notes =
        "4, 5 &amp; 12 June 2026: 8pm<br>7 &amp; 14 June 2026: 4pm<br>6 &amp; 13 June 2026: 6pm &amp; 8.30pm";
      expect(sessionsOf(notes, "Thu, 4 Jun 2026 - Sun, 14 Jun 2026")).toEqual([
        "2026-06-04 20:00",
        "2026-06-05 20:00",
        "2026-06-12 20:00",
        "2026-06-07 16:00",
        "2026-06-14 16:00",
        "2026-06-06 18:00",
        "2026-06-06 20:30",
        "2026-06-13 18:00",
        "2026-06-13 20:30",
      ]);
    });

    it.each([
      ["January", "01"],
      ["February", "02"],
      ["March", "03"],
      ["April", "04"],
      ["May", "05"],
      ["June", "06"],
      ["July", "07"],
      ["August", "08"],
      ["Sept", "09"],
      ["September", "09"],
      ["October", "10"],
      ["November", "11"],
      ["December", "12"],
    ])("%s", (month, mm) => {
      expect(sessionsOf(`2 ${month} &amp; 4 ${month} 2027, 8pm`)).toEqual([
        `2027-${mm}-02 20:00`,
        `2027-${mm}-04 20:00`,
      ]);
    });

    it("adds nothing to a text that says more than its shows", () => {
      const notes =
        "1 April 2027, 10am<br>Tickets on sale<br>Sat, 1 May 2027, 8pm<br>Sun, 2 May 2027, 8pm";
      expect(sessionsOf(notes)).toEqual(["2027-05-01 20:00", "2027-05-02 20:00"]);
    });

    it("reports a last day that does not exist", () => {
      resetStructureWarnings();
      const notes = "28 February &amp; 29 February 2027, 2pm";
      expect(parseOccurrenceText(notes, "", "natgallery")?.occurrences).toEqual([
        expect.objectContaining({ date: "2027-02-28" }),
      ]);
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({ detail: expect.stringContaining('"29 Feb 2027"'), count: 1 }),
      ]);
    });

    it("does not take another word for a month", () => {
      expect(sessionsOf("8 Marina &amp; 10 Marina 2027, 8pm")).toBeNull();
    });
  });

  describe("two days in a row with one time (#531)", () => {
    it.each([
      // SISTIC detail of 2026-12-23, marklee0127.
      ["Fri, 8 Jan - Sat 9 Jan 2027, 8pm", ["2027-01-08 20:00", "2027-01-09 20:00"]],
      ["Fri &amp; Sat, 8 - 9 Jan 2027, 8.30pm", ["2027-01-08 20:30", "2027-01-09 20:30"]],
      ["Sat, 31 July to Sun, 1 August 2027: 3pm", ["2027-07-31 15:00", "2027-08-01 15:00"]],
      // National Gallery.
      [
        "15 Nov 2025 - 16 Nov 2025, 10am- 10pm",
        ["2025-11-15 10:00-22:00", "2025-11-16 10:00-22:00"],
      ],
    ])("is a show on each: %s", (notes, expected) => {
      expect(sessionsOf(notes)).toEqual(expected);
    });

    it("is not two shows when the one time is after midnight", () => {
      expect(sessionsOf("Sat, 9 Jan - Sun, 10 Jan 2027: 1am")).toEqual(["2027-01-10 01:00"]);
    });

    it("is a show on each from 6am on", () => {
      expect(sessionsOf("Sat, 9 Jan - Sun, 10 Jan 2027, 6am")).toEqual([
        "2027-01-09 06:00",
        "2027-01-10 06:00",
      ]);
    });

    it("is the run of the lines beside it", () => {
      const run = "Sat, 9 Jan - Sun, 10 Jan 2027, 10am - 6pm";
      const shows = "Sat, 9 Jan 2027: 2pm<br>Sun, 10 Jan 2027: 3pm";
      for (const notes of [`${run}<br>${shows}`, `${shows}<br>${run}`]) {
        expect(sessionsOf(notes)).toEqual(["2027-01-09 14:00", "2027-01-10 15:00"]);
      }
    });

    it.each([
      ["a day between them that the text does not name", "Fri, 8 Jan - Sun, 10 Jan 2027, 8pm"],
      ["a season", "5 Dec 2026 - 31 Mar 2027, 10am - 6pm"],
      ["a month and a day", "8 Jan - 9 Feb 2027, 8pm"],
      ["a year and a day", "8 Jan 2026 - 9 Jan 2027, 8pm"],
      ["a year and a day, by its weekday", "Thu, 8 Jan - Sat, 9 Jan 2027, 8pm"],
      ["one night", "Sat, 9 Jan - Sun, 10 Jan 2027, 10pm - 2am"],
      ["what can be one night", "Sat, 9 Jan - Sun, 10 Jan 2027, 9pm"],
      ["one night, by its start after midnight", "Sat, 9 Jan 2027 - Sun, 10 Jan 2027, 12.30am"],
      ["one night, by both its times", "9 Jan - 10 Jan 2027, 1am - 4am"],
      ["one day and night", "Sat, 9 Jan - Sun, 10 Jan 2027, 6pm - 6pm"],
      // SISTIC lists the "Bollywood New Year Countdown Event" as 31 Dec - 1 Jan.
      ["New Year's Eve", "Thu, 31 Dec 2026 - Fri, 1 Jan 2027, 7.30pm"],
      ["New Year's Eve with one year", "Thu, 31 Dec - Fri, 1 Jan 2027, 7.30pm"],
      ["two times, which can be one for each day", "8 Jan - 9 Jan 2027, 3pm &amp; 8pm"],
      ["a text that says more", "8 Jan - 9 Jan 2027, 8pm (Rating: TBA)"],
      ["another date's line", "Tickets on sale: 8 Jan - 9 Jan 2027, 8pm"],
    ])("leaves %s to the caller", (_name, notes) => {
      expect(parseOccurrenceText(notes, "")?.occurrences).toBeUndefined();
    });
  });

  // The parser closes no day (#334 stays open), and a line with "closed" adds nothing.
  describe("a text with a closed day", () => {
    const TUE_TO_SUN = every("Sun Tue Wed Thu Fri Sat", "10:00-18:00");
    const MON_TO_FRI = every("Mon Tue Wed Thu Fri", "09:00-18:00");
    const DAILY = every(ALL_WEEK, "10:00-18:00");
    const RUN = "Mon, 4 Jan - Sun, 31 Jan 2027";

    it.each([
      ["Monday: Closed<br>Tuesday - Sunday: 10am - 6pm", TUE_TO_SUN],
      ["Monday: Closed Every Tue - Sun: 10am - 6pm", TUE_TO_SUN],
      ["Mondays closed<br>Tue - Sun: 10am - 6pm<br>Cafe: Tue - Sun 8am - 9pm", TUE_TO_SUN],
      ["Mon &amp; PH closed<br>Tue - Sun: 10am - 6pm<br>Cafe: Tue - Sun 8am - 9pm", TUE_TO_SUN],
      ["Public holidays closed<br>Mon - Fri: 9am - 6pm<br>Cafe: Mon - Fri 8am - 9pm", MON_TO_FRI],
      ["25 Dec: Closed<br>Tue - Sun: 10am - 6pm<br>Cafe: Tue - Sun 8am - 9pm", TUE_TO_SUN],
      ["Closed Mon, Tue - Sun 10am - 6pm", TUE_TO_SUN],
      ["Closed on Mondays, Tue - Sun 10am - 6pm", TUE_TO_SUN],
      ["Closed on Mondays<br>Tue - Sun: 10am - 6pm<br>Cafe: Tue - Sun 8am - 9pm", TUE_TO_SUN],
      ["Mon - Sun: 10am - 6pm<br>Closed on Mondays", DAILY],
      ["Mon - Sun: 10am - 6pm<br>Mon: Closed", DAILY],
      ["Mon - Sun: 10am - 6pm<br>Cafe<br>8am - 6pm<br>Closed on Sundays", DAILY],
      ["Mon - Sun: 10am - 6pm<br>Box office<br>Sat: Closed<br>Sun: Closed", DAILY],
      [
        "Tue - Sun: 10am - 6pm<br>Box office<br>Tue - Fri: 9am - 5pm<br>Sat &amp; Sun: Closed",
        TUE_TO_SUN,
      ],
      ["Mon - Fri 9am - 6pm. Closed on Fridays 12pm - 2pm", MON_TO_FRI],
      ["Mon - Fri 9am - 6pm. Good Friday: Closed", MON_TO_FRI],
      ["Behind Closed Doors: Fri &amp; Sat 8pm - 10pm", every("Fri Sat", "20:00-22:00")],
    ])("reads the open days: %s", (notes, expected) => {
      expect(sessionsOf(notes, RUN)).toEqual(expected);
    });

    it.each(["Closed on 18 &amp; 19 Jan 2027<br>10am - 6pm", "10am - 6pm<br>Closed on Mondays"])(
      "opens no day, and keeps the hours for the caller: %s",
      (notes) => {
        const parsed = parseOccurrenceText(notes, RUN)!;
        expect([parsed.startTime, parsed.endTime]).toEqual(["10:00", "18:00"]);
        expect(parsed.weekdays).toBeUndefined();
        expect(parsed.occurrences).toBeUndefined();
      },
    );
  });
});
