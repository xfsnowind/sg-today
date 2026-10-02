import { describe, it, expect, vi } from "vitest";
import { readAvailability, dropUnavailable } from "../availability.js";

// The 2026-10-04..09 batch selected 13 distinct events that were later dropped
// by hand; 10 were knowable from the source page at selection time: 7 NLB
// sessions with "no seats available", a sold-out Eventbrite audition, a full
// NParks Wader Watch and an NParks walk whose page had been taken down.
const page = (url: string, html: string, status = 200) => ({ url, status, html });

describe("readAvailability", () => {
  it("NLB: no seats left is full, a seat count is open", () => {
    expect(
      readAvailability(
        "nlb",
        page(
          "https://nlb.libcal.com/event/5973823",
          "Registration is required. There are no seats available but a waiting list is available.",
        ),
      ).state,
    ).toBe("full");
    expect(
      readAvailability(
        "nlb",
        page(
          "https://nlb.libcal.com/event/5975202",
          "Registration is required. There are 10 seats available.",
        ),
      ).state,
    ).toBe("open");
  });

  it("NLB: a walk-in session with no seat line is open", () => {
    expect(
      readAvailability(
        "nlb",
        page("https://nlb.libcal.com/event/1", "Registration is not required."),
      ).state,
    ).toBe("open");
  });

  // Eventbrite pages carry "Sold out" in template strings on every event, so
  // only the structured salesStatus counts.
  it("Eventbrite: reads the structured salesStatus, not template text", () => {
    const sold = '"salesStatus":{"salesStatus":"sold_out"}';
    const ended = '"salesStatus":{"salesStatus":"sales_ended"}';
    const onSale = 'Sold out Sales ended "salesStatus":{"salesStatus":"on_sale"}';
    expect(readAvailability("eventbrite", page("https://www.eventbrite.sg/e/1", sold)).state).toBe(
      "full",
    );
    expect(readAvailability("eventbrite", page("https://www.eventbrite.sg/e/1", ended)).state).toBe(
      "full",
    );
    expect(
      readAvailability("eventbrite", page("https://www.eventbrite.sg/e/1", onSale)).state,
    ).toBe("open");
    expect(
      readAvailability("eventbrite", page("https://www.eventbrite.sg/e/1", "no json")).state,
    ).toBe("unknown");
  });

  // Every NParks page ships `alert("Event has been cancelled.")` in its JS, and
  // Welcome Waders says one of its sub-sessions is "Fully subscribed" while the
  // event itself is open — neither is the event's status.
  it("NParks: 'This event is full' is full; the cancel alert and a full sub-session are not", () => {
    const js = 'if (data.IsCancelled) { alert("Event has been cancelled."); return; }';
    expect(
      readAvailability("nparks", page("https://www.nparks.gov.sg/x", `${js} This event is full`))
        .state,
    ).toBe("full");
    expect(
      readAvailability(
        "nparks",
        page("https://www.nparks.gov.sg/x", `${js} Wader Watch: Fully subscribed`),
      ).state,
    ).toBe("open");
  });

  it("NParks: a redirect to page-not-found means the event is gone", () => {
    expect(
      readAvailability("nparks", page("https://www.nparks.gov.sg/page-not-found", "Not found"))
        .state,
    ).toBe("gone");
  });

  it("any source: an HTTP error is unknown, never a verdict", () => {
    expect(readAvailability("nlb", page("https://nlb.libcal.com/event/1", "", 503)).state).toBe(
      "unknown",
    );
  });

  it("sources it has no rule for are open", () => {
    expect(readAvailability("sistic", page("https://www.sistic.com.sg/events/x", "")).state).toBe(
      "open",
    );
  });
});

describe("dropUnavailable", () => {
  const ev = (title: string, source: string, source_url: string) => ({ title, source, source_url });

  it("drops full and gone events, keeps open ones", async () => {
    const verdicts: Record<string, "open" | "full" | "gone"> = {
      "https://a/1": "full",
      "https://a/2": "gone",
      "https://a/3": "open",
    };
    const { kept, dropped } = await dropUnavailable(
      [
        ev("Line Dance", "nlb", "https://a/1?utm=x"),
        ev("Walk", "nparks", "https://a/2"),
        ev("Board Games", "nlb", "https://a/3"),
      ],
      async (e) => ({ state: verdicts[e.source_url.split("?")[0]], reason: "test" }),
    );
    expect(kept.map((e) => e.title)).toEqual(["Board Games"]);
    expect(dropped.map((d) => [d.title, d.state])).toEqual([
      ["Line Dance", "full"],
      ["Walk", "gone"],
    ]);
  });

  // A failed lookup must not silently shrink the post — keep it and report it.
  it("keeps an event whose page cannot be read, and reports it", async () => {
    const { kept, unknown } = await dropUnavailable([ev("Gig", "nlb", "https://a/9")], async () => {
      throw new Error("timeout");
    });
    expect(kept).toHaveLength(1);
    expect(unknown).toEqual([{ title: "Gig", reason: "timeout" }]);
  });

  it("only probes sources it has a rule for", async () => {
    const probe = vi.fn(async () => ({ state: "open" as const, reason: "" }));
    await dropUnavailable(
      [ev("Concert", "sistic", "https://s/1"), ev("Talk", "nlb", "https://n/1")],
      probe,
    );
    expect(probe).toHaveBeenCalledTimes(1);
  });
});
