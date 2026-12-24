import { describe, it, expect } from "vitest";
import { extractMeetupPriceFromText } from "../../../src/lib/handlers/meetup-price.js";

describe("extractMeetupPriceFromText — labelled prices", () => {
  it("Entry: $12/pax → 12-12 SGD", () => {
    const result = extractMeetupPriceFromText("Entry: $12/pax. Snacks provided.");
    expect(result).toEqual({ min: 12, max: 12, currency: "SGD", isFree: false });
  });

  it("Cost: $8 per pax → 8-8 SGD", () => {
    const result = extractMeetupPriceFromText("Cost: $8 per pax for venue rental.");
    expect(result).toEqual({ min: 8, max: 8, currency: "SGD", isFree: false });
  });

  it("Lady's Ticket $45 Gentlemen's Tickets $45 → 45-45 SGD", () => {
    const result = extractMeetupPriceFromText(
      "Speed dating event! Lady's Ticket $45 Gentlemen's Tickets $45. Drinks included.",
    );
    expect(result).not.toBeNull();
    expect(result!.min).toBe(45);
    expect(result!.max).toBe(45);
    expect(result!.currency).toBe("SGD");
    expect(result!.isFree).toBe(false);
  });

  it("Lady's Ticket $29 Gentlemen's Tickets $45 → 29-45 SGD", () => {
    const result = extractMeetupPriceFromText(
      "Lady's Ticket $29 Gentlemen's Tickets $45. Two-hour event.",
    );
    expect(result).not.toBeNull();
    expect(result!.min).toBe(29);
    expect(result!.max).toBe(45);
    expect(result!.isFree).toBe(false);
  });

  it("Early Bird Tickets: $28 ... Regular Tickets: $35 → 28-35 SGD", () => {
    const result = extractMeetupPriceFromText(
      "Early Bird Tickets: $28 per person. Regular Tickets: $35 per person.",
    );
    expect(result).not.toBeNull();
    expect(result!.min).toBe(28);
    expect(result!.max).toBe(35);
    expect(result!.isFree).toBe(false);
  });

  it("Entry: $15/pax > FREE 1*Dessert (post-entry FREE doesn't override)", () => {
    const result = extractMeetupPriceFromText("Entry: $15/pax > FREE 1*Dessert per person.");
    expect(result).not.toBeNull();
    expect(result!.min).toBe(15);
    expect(result!.max).toBe(15);
    expect(result!.isFree).toBe(false);
  });

  it("Fee: $2.00 per person ( CASH only ... FREE GS!R Pass) → 2-2 SGD", () => {
    const result = extractMeetupPriceFromText(
      "Fee: $2.00 per person ( CASH only , or use your unexpired FREE GS!R Pass)",
    );
    expect(result).not.toBeNull();
    expect(result!.min).toBe(2);
    expect(result!.max).toBe(2);
    expect(result!.isFree).toBe(false);
  });

  it("Tickets: $13 → 13-13 SGD", () => {
    const result = extractMeetupPriceFromText("Tickets: $13 per pax. Bring your own snacks.");
    expect(result).toEqual({ min: 13, max: 13, currency: "SGD", isFree: false });
  });

  it("Price: $699 (Thai class) → 699-699 SGD", () => {
    const result = extractMeetupPriceFromText("Price: $699 for the full course. Limited seats.");
    expect(result).toEqual({ min: 699, max: 699, currency: "SGD", isFree: false });
  });

  it("Donation: $5 → 5-5 SGD (donation IS treated as a price for meetup)", () => {
    const result = extractMeetupPriceFromText("Donation: $5 to cover venue costs.");
    expect(result).toEqual({ min: 5, max: 5, currency: "SGD", isFree: false });
  });

  it("Cost: S$10 → 10-10 SGD (S$ prefix)", () => {
    const result = extractMeetupPriceFromText("Cost: S$10 per pax.");
    expect(result).toEqual({ min: 10, max: 10, currency: "SGD", isFree: false });
  });

  it("Cost: SGD 25 → 25-25 SGD (SGD prefix)", () => {
    const result = extractMeetupPriceFromText("Cost: SGD 25 per ticket.");
    expect(result).toEqual({ min: 25, max: 25, currency: "SGD", isFree: false });
  });

  it("Tickets: $12 - $16 → 12-16 SGD (range)", () => {
    const result = extractMeetupPriceFromText("Tickets: $12 - $16 depending on tier.");
    expect(result).not.toBeNull();
    expect(result!.min).toBe(12);
    expect(result!.max).toBe(16);
  });

  it("Entrance fee: $30 → 30-30 SGD", () => {
    const result = extractMeetupPriceFromText("Entrance fee: $30 at the door.");
    expect(result).toEqual({ min: 30, max: 30, currency: "SGD", isFree: false });
  });
});

describe("extractMeetupPriceFromText — bare $ with sponsor / fee filtering", () => {
  it("$50,000 in credits to build → null (credit context filter)", () => {
    const result = extractMeetupPriceFromText(
      "We're giving away $50,000 in credits to build the next big thing.",
    );
    expect(result).toBeNull();
  });

  it("up to $50,000 in credits → null", () => {
    const result = extractMeetupPriceFromText(
      "Win up to $50,000 in credits and a slot at our hackathon.",
    );
    expect(result).toBeNull();
  });

  it("non-refundable fee of S$10 → null (processing fee context)", () => {
    const result = extractMeetupPriceFromText(
      "Note: A non-refundable fee of S$10 per item applies to credit-card transactions.",
    );
    expect(result).toBeNull();
  });

  it("save $20 with this code → null (discount context)", () => {
    const result = extractMeetupPriceFromText("Use code FOO to save $20 on your next purchase.");
    expect(result).toBeNull();
  });

  it("$15 valued at $50 → null (valued at context catches both)", () => {
    const result = extractMeetupPriceFromText("Get a kit valued at $50 in your goody bag.");
    expect(result).toBeNull();
  });

  it("worth $30 in vouchers → null", () => {
    const result = extractMeetupPriceFromText("First 10 attendees get vouchers worth $30 each.");
    expect(result).toBeNull();
  });

  it("bare $5 in plain prose → 5-5 SGD (no exclusion context)", () => {
    const result = extractMeetupPriceFromText(
      "Join us for bouldering and dinner. Bring $5 cash for the venue.",
    );
    expect(result).not.toBeNull();
    expect(result!.min).toBe(5);
    expect(result!.max).toBe(5);
    expect(result!.isFree).toBe(false);
  });
});

describe("extractMeetupPriceFromText — foreign currency", () => {
  it("Early Bird: 499 THB (~$16 USD) Regular Price: 699 THB → null (foreign + USD hint)", () => {
    const result = extractMeetupPriceFromText(
      "Early Bird: 499 THB (~$16 USD) Regular Price: 699 THB (~$20 USD)",
    );
    expect(result).toBeNull();
  });

  it("(~$16 USD) → null", () => {
    const result = extractMeetupPriceFromText("Cost is around (~$16 USD) per session.");
    expect(result).toBeNull();
  });
});

describe("extractMeetupPriceFromText — free admission", () => {
  it("free of charge → isFree", () => {
    const result = extractMeetupPriceFromText("This event is free of charge. Just RSVP.");
    expect(result).toEqual({ min: 0, max: 0, currency: "SGD", isFree: true });
  });

  it("free admission → isFree", () => {
    const result = extractMeetupPriceFromText("Free admission for all members.");
    expect(result).toEqual({ min: 0, max: 0, currency: "SGD", isFree: true });
  });

  it("no cost → isFree", () => {
    const result = extractMeetupPriceFromText("No cost to attend, just bring yourself.");
    expect(result).toEqual({ min: 0, max: 0, currency: "SGD", isFree: true });
  });

  it("description with $price wins over later 'FREE' word", () => {
    const result = extractMeetupPriceFromText("Cost: $20. FREE drinks while supplies last.");
    expect(result).not.toBeNull();
    expect(result!.isFree).toBe(false);
    expect(result!.min).toBe(20);
  });
});

describe("extractMeetupPriceFromText — null / edge cases", () => {
  it("returns null for empty string", () => {
    expect(extractMeetupPriceFromText("")).toBeNull();
  });

  it("returns null for description with no price signal", () => {
    const result = extractMeetupPriceFromText(
      "Join us for an evening of networking and conversation.",
    );
    expect(result).toBeNull();
  });

  it("returns null for all-zero labelled prices when free context is absent", () => {
    // The labelled pass collapses $0 to free, even without keywords.
    const result = extractMeetupPriceFromText("Cost: $0. Just RSVP.");
    expect(result).toEqual({ min: 0, max: 0, currency: "SGD", isFree: true });
  });
});

describe("extractMeetupPriceFromText — market price / value anecdotes", () => {
  // meetup 317131441 "JuniorDevSG - Code & Tell November 2026" (free meetup,
  // feeSettings null) was stored at $6000–$6000 because a speaker bio said
  // the hardware's market price is "about $6000" — the bare-$ pass took it
  // as the ticket price.
  it("speaker anecdote 'market price of my setup is *now* about $6000' → null", () => {
    const result = extractMeetupPriceFromText(
      "I'm still on a single node k3s setup because grandmothers would call me crazy, " +
        "ESPECIALLY since the market price of my setup is \\*now\\* about $6000, " +
        "ain't nobody got money for 3x of that.",
    );
    expect(result).toBeNull();
  });

  it("'market value of $1200' → null", () => {
    const result = extractMeetupPriceFromText(
      "We'll demo a rig with a market value of $1200 on stage.",
    );
    expect(result).toBeNull();
  });

  it("a real entry fee far from a market-price aside still wins", () => {
    const result = extractMeetupPriceFromText(
      "Entry: $10 per pax, covers drinks and the venue.\n" +
        "x".repeat(80) +
        "\nOur speaker's GPU rig has a market price of about $6000.",
    );
    expect(result).toEqual({ min: 10, max: 10, currency: "SGD", isFree: false });
  });
});

// meetup 317212845 (UNESCO Heritage Site Walk & Orchard Road Festive Light-Up
// Social Dinner, a free volunteer-run walk) was stored at $5 from a venue blurb,
// "Fresh off a $5 million makeover, this 600-seat food hall…" — and its own
// "This event is entirely free" was not a recognised free signal.
// Found by the 2026-11-15..21 social batch.
describe("extractMeetupPriceFromText — magnitude amounts and 'entirely free'", () => {
  it("a $N million / billion figure is not a ticket price", () => {
    for (const text of [
      "Fresh off a $5 million makeover, this 600-seat food hall reimagines 1970s nostalgia.",
      "The $1.2 billion project opened in 2010.",
      "A $40m redevelopment.",
      "Built for S$3 bn.",
    ]) {
      expect(extractMeetupPriceFromText(text), text).toBeNull();
    }
  });

  it("the 317212845 description reads as free", () => {
    const result = extractMeetupPriceFromText(
      "Social Dinner at Food Opera food court: We wrap up at the newly transformed Food Opera at ION Orchard. " +
        "Fresh off a $5 million makeover, this 600-seat food hall reimagines 1970s nostalgia.\n\n" +
        "This event is entirely free and run by dedicated volunteers.",
    );
    expect(result).toEqual({ min: 0, max: 0, currency: "SGD", isFree: true });
  });

  it("a real ticket price next to a magnitude figure still wins", () => {
    const result = extractMeetupPriceFromText(
      "Tickets: $15 per pax. The venue just had a $5 million makeover.",
    );
    expect(result).toEqual({ min: 15, max: 15, currency: "SGD", isFree: false });
  });

  it("a bare $5 followed by a word starting with m is still a price", () => {
    const result = extractMeetupPriceFromText("Bring $5 more for drinks at the bar.");
    expect(result).toEqual({ min: 5, max: 5, currency: "SGD", isFree: false });
  });
});

// meetup 317745777 (Brompton Christmas Ride, a free community ride) was stored
// at $300 from its campaign blurb, "The first 30 valid submissions from riders
// win **$300 off a new Brompton bike**" — a discount, not an entry fee. Found
// by the 2026-12-13..19 social batch (friday-night).
describe("extractMeetupPriceFromText — '$N off' is a discount", () => {
  it("the 317745777 campaign line is not a ticket price", () => {
    expect(
      extractMeetupPriceFromText(
        "**Counts towards our Mileage Unwrapped Campaign!**\nEvery kilometre adds to your 500 km cumulative target. " +
          "The first 30 valid submissions from riders win **$300 off a new Brompton bike**. Running from 1 Dec - 21 Dec 2026. T&Cs apply.",
      ),
    ).toBeNull();
  });

  it("a labelled price beside a '$N off' member discount still wins", () => {
    expect(extractMeetupPriceFromText("Entry: $10. Members get $5 off.")).toEqual({
      min: 10,
      max: 10,
      currency: "SGD",
      isFree: false,
    });
  });

  it("'$N off-peak' is not a discount", () => {
    expect(extractMeetupPriceFromText("Tickets: $12 off-peak")).toEqual({
      min: 12,
      max: 12,
      currency: "SGD",
      isFree: false,
    });
  });
});

// meetup 317634462 (Botanic Gardens + Orchard Lights Walk & Dinner, a free
// volunteer-led walk) was stored at $5 from "Singapore's famous Tembusu
// Heritage Tree—featured on the back of our $5 note", and its own "This event
// is 100% free" was not a recognised free signal. Found by the 2026-12-13..19
// social batch (next-week).
describe("extractMeetupPriceFromText — a banknote and '100% free'", () => {
  it("a '$N note' is currency, not a ticket price", () => {
    for (const text of [
      "the Tembusu Heritage Tree—featured on the back of our $5 note.",
      "pictured on the $50 bill",
      "as seen on the S$10 notes",
    ]) {
      expect(extractMeetupPriceFromText(text), text).toBeNull();
    }
  });

  it("the 317634462 description reads as free", () => {
    expect(
      extractMeetupPriceFromText(
        "⭐ Volunteer-Led Walk: Our events are 100% free and organized by volunteers.\n" +
          "Singapore's famous Tembusu Heritage Tree—featured on the back of our $5 note.\n" +
          "Fresh off a $5 million makeover, this spacious, air-conditioned 600-seat food hall.",
      ),
    ).toEqual({ min: 0, max: 0, currency: "SGD", isFree: true });
  });

  it("a labelled entry fee with no banknote wording is still a price", () => {
    expect(extractMeetupPriceFromText("Entry: $10, cash only.")).toEqual({
      min: 10,
      max: 10,
      currency: "SGD",
      isFree: false,
    });
  });
});

describe("extractMeetupPriceFromText — thousands comma (#593)", () => {
  it.each([
    ["Cost: $1,288 for the whole retreat", 1288, 1288],
    ["Price: $1,200 - $1,500 per person", 1200, 1500],
    ["Join us for SGD 1,050.50", null, null],
    ["The retreat is S$2,400 all in", 2400, 2400],
    ["Entry: $12,50", 12, 12],
  ])("%s", (text, min, max) => {
    expect(extractMeetupPriceFromText(text)).toEqual(
      min === null ? null : { min, max, currency: "SGD", isFree: false },
    );
  });
});
