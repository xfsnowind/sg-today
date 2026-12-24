import { afterEach, describe, it, expect, vi } from "vitest";
import { buildGoogleCalendarUrl, downloadICS, generateICS } from "@/lib/calendar-utils";
import type { Event } from "@sg-today/types";

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "test-1",
    title: "Test Concert",
    description: "A test event",
    language: "en",
    start_time: "2026-04-25T11:00:00Z", // 7pm SGT
    end_time: "2026-04-25T14:00:00Z", // 10pm SGT
    venue_id: "v1",
    venue: {
      id: "v1",
      name: "Esplanade",
      address: "1 Esplanade Dr",
      area: "Marina Bay",
      location: null,
      website: null,
    },
    category: ["music"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "sistic",
    source_id: "s-1",
    source_url: "https://www.sistic.com.sg/events/test",
    status: "active",
    created_at: "2026-04-20T00:00:00Z",
    updated_at: "2026-04-20T00:00:00Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    ...overrides,
  };
}

/** The value of one content line of an ICS file. */
const field = (ics: string, name: string) =>
  ics
    .split("\r\n")
    .find((line) => line.startsWith(`${name}:`))
    ?.slice(name.length + 1);

// The database returns "+00:00", a recurring session's row carries "+08:00".
// RFC 5545 allows neither offset in a DATE-TIME: a calendar drops it and reads
// the rest as local time, so a 7pm show landed at 11am (#432).
describe.each([
  [
    "a UTC offset, as the database returns it",
    "2026-04-25T11:00:00+00:00",
    "2026-04-25T14:00:00+00:00",
  ],
  [
    "an SGT offset, as a recurring session has it",
    "2026-04-25T19:00:00+08:00",
    "2026-04-25T22:00:00+08:00",
  ],
  ["milliseconds", "2026-04-25T11:00:00.000Z", "2026-04-25T14:00:00.000Z"],
])("event times with %s", (_, start_time, end_time) => {
  const event = makeEvent({ start_time, end_time });

  it("are the same instants in UTC in the ICS file", () => {
    const ics = generateICS(event);
    expect(ics).toContain("\r\nDTSTART:20260425T110000Z\r\n");
    expect(ics).toContain("\r\nDTEND:20260425T140000Z\r\n");
  });

  it("are the same instants in UTC in the Google Calendar link", () => {
    const url = new URL(buildGoogleCalendarUrl(event));
    expect(url.searchParams.get("dates")).toBe("20260425T110000Z/20260425T140000Z");
  });
});

// RFC 5545: DTEND must be later than DTSTART, and some calendars refuse a file
// that breaks it. visitsg stores a one-day event with its end equal to its start.
describe.each([
  ["equal to the start", "2026-04-25T11:00:00Z"],
  ["before the start", "2026-04-25T00:00:00Z"],
])("an end time %s", (_, end_time) => {
  const event = makeEvent({ end_time });

  it("exports like an event without an end time", () => {
    const noEnd = makeEvent({ end_time: null });
    expect(buildGoogleCalendarUrl(event)).toBe(buildGoogleCalendarUrl(noEnd));
    expect(field(generateICS(event), "DTEND")).toBe(field(generateICS(noEnd), "DTEND"));
  });
});

// A calendar knows an entry again by its UID.
// SGT midnight is how a source without a clock time is stored. /concerts lists
// the days of a multi-day run that way, without an end (#461).
describe("a show without a clock time", () => {
  const show = makeEvent({ start_time: "2027-01-08T00:00:00+08:00", end_time: null });

  it("fills its day in the ICS file, not the hours from midnight to 2 am", () => {
    const ics = generateICS(show);
    expect(ics).toContain("DTSTART:20270107T160000Z\r\n");
    expect(ics).toContain("DTEND:20270108T160000Z\r\n");
  });

  it("fills its day in the Google Calendar link", () => {
    const url = new URL(buildGoogleCalendarUrl(show));
    expect(url.searchParams.get("dates")).toBe("20270107T160000Z/20270108T160000Z");
  });
});

describe("the ICS file's UID", () => {
  afterEach(() => vi.useRealTimers());

  const uid = (event: Event) => field(generateICS(event), "UID");

  it("is the same in every download of one session", () => {
    vi.useFakeTimers({ now: new Date("2026-04-20T00:00:00Z") });
    const first = uid(makeEvent());
    vi.setSystemTime(new Date("2026-04-21T00:00:00Z"));
    expect(uid(makeEvent())).toBe(first);
    // The same instant, as another query path writes it.
    expect(uid(makeEvent({ start_time: "2026-04-25T19:00:00+08:00" }))).toBe(first);
  });

  it("differs between two sessions of one event, and between two events", () => {
    const uids = [
      makeEvent(),
      makeEvent({ start_time: "2026-05-02T11:00:00Z", end_time: null }),
      makeEvent({ id: "test-2" }),
    ].map(uid);
    expect(new Set(uids).size).toBe(3);
  });
});

describe("the downloaded file's name", () => {
  afterEach(() => vi.unstubAllGlobals());

  function savedAs(title: string): string {
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL: () => "blob:ics", revokeObjectURL: () => {} }),
    );
    let name = "";
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        name = this.download;
      });
    downloadICS(makeEvent({ title }));
    click.mockRestore();
    return name;
  }

  it.each([
    ["若是月亮还没来", "若是月亮还没来.ics"],
    ["《世上只有妈妈好》演唱会", "世上只有妈妈好-演唱会.ics"],
    ["Café del Mar: Live!", "Café-del-Mar-Live.ics"],
    ["Test Concert", "Test-Concert.ics"],
    ["🎉🎉", "event.ics"],
    // An emoji's invisible variation selector (U+FE0F) counts as a mark.
    ["❤️", "event.ics"],
    ["Love ❤️ Songs", "Love-Songs.ics"],
  ])("for %s is %s", (title, name) => {
    expect(savedAs(title)).toBe(name);
  });
});

describe("buildGoogleCalendarUrl", () => {
  it("returns a URL starting with the Google Calendar render endpoint", () => {
    const url = buildGoogleCalendarUrl(makeEvent());
    expect(url).toMatch(/^https:\/\/calendar\.google\.com\/calendar\/render/);
  });

  it("has action=TEMPLATE param", () => {
    const url = new URL(buildGoogleCalendarUrl(makeEvent()));
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
  });

  it("has text param matching event title", () => {
    const url = new URL(buildGoogleCalendarUrl(makeEvent()));
    expect(url.searchParams.get("text")).toBe("Test Concert");
  });

  it("has dates param in YYYYMMDDTHHmmssZ/YYYYMMDDTHHmmssZ format", () => {
    const url = new URL(buildGoogleCalendarUrl(makeEvent()));
    const dates = url.searchParams.get("dates");
    expect(dates).toMatch(/^\d{8}T\d{6}Z\/\d{8}T\d{6}Z$/);
    expect(dates).toBe("20260425T110000Z/20260425T140000Z");
  });

  it("has location param with venue name", () => {
    const url = new URL(buildGoogleCalendarUrl(makeEvent()));
    expect(url.searchParams.get("location")).toBe("Esplanade");
  });

  it("uses 'Singapore' as location when no venue", () => {
    const url = new URL(buildGoogleCalendarUrl(makeEvent({ venue: null, venue_id: null })));
    expect(url.searchParams.get("location")).toBe("Singapore");
  });

  it("has details param containing source_url", () => {
    const url = new URL(buildGoogleCalendarUrl(makeEvent()));
    const details = url.searchParams.get("details");
    expect(details).toContain("https://www.sistic.com.sg/events/test");
  });

  it("handles null end_time by adding 2 hours to start_time", () => {
    const url = new URL(buildGoogleCalendarUrl(makeEvent({ end_time: null })));
    const dates = url.searchParams.get("dates");
    // start is 11:00Z, so end should be 13:00Z
    expect(dates).toBe("20260425T110000Z/20260425T130000Z");
  });

  it("encodes special characters in title", () => {
    const event = makeEvent({ title: "Rock & Roll: Live! (2026)" });
    const url = buildGoogleCalendarUrl(event);
    const parsed = new URL(url);
    expect(parsed.searchParams.get("text")).toBe("Rock & Roll: Live! (2026)");
  });
});

describe("generateICS", () => {
  it("starts with BEGIN:VCALENDAR and ends with END:VCALENDAR", () => {
    const ics = generateICS(makeEvent());
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.trimEnd().endsWith("END:VCALENDAR")).toBe(true);
  });

  it("contains BEGIN:VEVENT and END:VEVENT", () => {
    const ics = generateICS(makeEvent());
    expect(ics).toContain("BEGIN:VEVENT\r\n");
    expect(ics).toContain("END:VEVENT\r\n");
  });

  it("has DTSTART and DTEND in YYYYMMDDTHHmmssZ format", () => {
    const ics = generateICS(makeEvent());
    expect(ics).toContain("DTSTART:20260425T110000Z\r\n");
    expect(ics).toContain("DTEND:20260425T140000Z\r\n");
  });

  it("keeps a description with line breaks on one content line", () => {
    const ics = generateICS(makeEvent({ description: "31st Dec, Thu\r\nDoors: 7pm\n\nBring ID" }));
    expect(ics).toContain("\r\nDESCRIPTION:31st Dec\\, Thu\\nDoors: 7pm\\n\\nBring ID\r\n");
  });

  it("has SUMMARY matching event title", () => {
    const ics = generateICS(makeEvent());
    expect(ics).toContain("SUMMARY:Test Concert\r\n");
  });

  it("has LOCATION with venue name", () => {
    const ics = generateICS(makeEvent());
    expect(ics).toContain("LOCATION:Esplanade\r\n");
  });

  it("has URL with source_url", () => {
    const ics = generateICS(makeEvent());
    expect(ics).toContain("URL:https://www.sistic.com.sg/events/test\r\n");
  });

  it("escapes commas and semicolons in SUMMARY per ICS spec", () => {
    const event = makeEvent({ title: "Music, Art; Dance" });
    const ics = generateICS(event);
    expect(ics).toContain("SUMMARY:Music\\, Art\\; Dance\r\n");
  });

  it("uses CRLF line endings throughout", () => {
    const ics = generateICS(makeEvent());
    const lines = ics.split("\r\n");
    // Should split cleanly on CRLF; no bare \n (except possibly inside CRLF)
    expect(lines.length).toBeGreaterThan(5);
    // Check there are no bare LF without preceding CR
    const bareNewlines = ics.replace(/\r\n/g, "").includes("\n");
    expect(bareNewlines).toBe(false);
  });

  it("has a UID field with @sgtoday.sg suffix", () => {
    const ics = generateICS(makeEvent());
    const uidMatch = ics.match(/UID:(.+?)@sgtoday\.sg/);
    expect(uidMatch).not.toBeNull();
  });

  it("handles null end_time by adding 2 hours to start_time", () => {
    const ics = generateICS(makeEvent({ end_time: null }));
    expect(ics).toContain("DTSTART:20260425T110000Z\r\n");
    expect(ics).toContain("DTEND:20260425T130000Z\r\n");
  });

  it("uses 'Singapore' as location when no venue", () => {
    const ics = generateICS(makeEvent({ venue: null }));
    expect(ics).toContain("LOCATION:Singapore\r\n");
  });

  it("omits a non-http(s) source_url from the ICS URL field (round-5 SEC-4)", () => {
    const ics = generateICS(makeEvent({ source_url: "javascript:alert(1)" }));
    expect(ics).not.toContain("javascript:");
    expect(ics).not.toMatch(/URL:javascript/i);
  });

  it("keeps an http(s) source_url in the ICS URL field", () => {
    const ics = generateICS(makeEvent({ source_url: "https://example.com/e" }));
    expect(ics).toContain("URL:https://example.com/e");
  });
});

describe("buildGoogleCalendarUrl scheme gating (round-5 SEC-4)", () => {
  it("does not put a javascript: source_url into the details param", () => {
    const url = buildGoogleCalendarUrl(makeEvent({ source_url: "javascript:alert(1)" }));
    expect(url.toLowerCase()).not.toContain("javascript:");
  });
});
