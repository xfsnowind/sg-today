/**
 * What `trackEvent` (packages/analytics) hands the GA4 provider. Users paste
 * contact details into the search box, so emails, 8+ digit numbers, NRIC/FIN
 * numbers and split phone numbers in search terms are redacted before they
 * reach analytics (the NRIC and phone shapes: analytics-search-term-pii.test.ts),
 * and titles and search terms are cut to 100 characters. A `page_location`
 * gets its `?search=` redacted the same way (analytics-page-location.test.tsx).
 * Every other parameter passes through untouched.
 *
 * The package has no test runner of its own; the web app is its consumer.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { setProvider, trackEvent, type AnalyticsProvider } from "@sg-today/analytics";

let sent: Array<{ name: string; params?: Record<string, unknown> }>;

beforeEach(() => {
  sent = [];
  const provider: AnalyticsProvider = {
    trackEvent: (name, params) => void sent.push({ name, params }),
    trackPageView: () => {},
  };
  setProvider(provider);
});

const paramsOf = (params: Record<string, unknown>) => {
  trackEvent("e", params);
  return sent[0].params;
};

describe("trackEvent parameters", () => {
  it("redacts emails, 8+ digit numbers and NRIC numbers in a search term", () => {
    expect(
      paramsOf({ search_term: "yoga jane.doe+sg@mail.example.com 91234567 S1234567" }),
    ).toEqual({
      search_term: "yoga [redacted] [redacted] [redacted]",
    });
  });

  it("keeps numbers shorter than 8 digits in a search term", () => {
    expect(paramsOf({ search_term: "concerts 2026 under 1234567" })).toEqual({
      search_term: "concerts 2026 under 1234567",
    });
  });

  it("redacts from_search the same way", () => {
    expect(paramsOf({ from_search: "call 6598765432" })).toEqual({
      from_search: "call [redacted]",
    });
  });

  it("cuts a search term to 100 characters after redacting it", () => {
    const term = `${"a".repeat(95)} me@x.io ${"b".repeat(40)}`;
    expect(paramsOf({ search_term: term })).toEqual({
      search_term: `${"a".repeat(95)} [red`,
    });
  });

  it("cuts an event title to 100 characters and keeps a shorter one whole", () => {
    expect(paramsOf({ event_title: "T".repeat(140) })).toEqual({ event_title: "T".repeat(100) });
    sent = [];
    expect(paramsOf({ event_title: "Call 91234567 at a@b.co" })).toEqual({
      event_title: "Call 91234567 at a@b.co",
    });
  });

  it("passes every other parameter, and non-string values, through untouched", () => {
    const params = {
      category: "contact me@x.io 91234567",
      label: "L".repeat(150),
      search_term: 912345678,
      results: 3,
      filtered: true,
    };
    expect(paramsOf(params)).toEqual(params);
  });

  it("leaves the caller's object as it was", () => {
    const params = { search_term: "me@x.io" };
    paramsOf(params);
    expect(params).toEqual({ search_term: "me@x.io" });
  });

  it("sends an event with no parameters as it is", () => {
    trackEvent("page_ready");
    expect(sent).toEqual([{ name: "page_ready", params: undefined }]);
  });
});
