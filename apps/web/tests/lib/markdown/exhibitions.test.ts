import { describe, it, expect } from "vitest";
import { renderExhibitionsMarkdown } from "@/lib/markdown/exhibitions";
import type { Event, Venue } from "@sg-today/types";

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "v1",
    name: "National Gallery Singapore",
    address: null,
    area: "Civic District",
    location: null,
    website: null,
    ...overrides,
  };
}

function makeExhibition(overrides: Partial<Event> = {}): Event {
  return {
    id: "ex1",
    title: "Art Show",
    description: "A long-running exhibition.",
    language: "en",
    start_time: "2026-04-24T16:00:00.000Z", // 25 Apr 00:00 SGT
    end_time: "2026-05-31T16:00:00.000Z", // 1 Jun 00:00 SGT, the last day
    venue_id: "v1",
    category: ["arts"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: true,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "natgallery",
    source_id: "ex1",
    source_url: "https://natgallery.example/ex1",
    status: "active",
    created_at: "2026-04-01T00:00:00.000Z",
    updated_at: "2026-04-01T00:00:00.000Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue: makeVenue(),
    ...overrides,
  };
}

describe("renderExhibitionsMarkdown", () => {
  it("renders an H1 + total count", () => {
    const md = renderExhibitionsMarkdown({
      events: [makeExhibition({ id: "a" }), makeExhibition({ id: "b" })],
    });
    expect(md.split("\n")[0]).toMatch(/^# Exhibitions/);
    expect(md).toMatch(/2 .*venues|2 exhibitions/i);
  });

  it("groups events by exhibition type with H2 headings", () => {
    // 3+ events per type so none get folded into Other Experiences
    const md = renderExhibitionsMarkdown({
      events: [
        makeExhibition({ id: "a1", source: "natgallery", title: "Painting Show" }),
        makeExhibition({ id: "a2", source: "natgallery", title: "Sculpture Show" }),
        makeExhibition({ id: "a3", source: "natgallery", title: "Photography Show" }),
        makeExhibition({ id: "b1", source: "esplanade", title: "Symphony" }),
        makeExhibition({ id: "b2", source: "esplanade", title: "Recital" }),
        makeExhibition({ id: "b3", source: "esplanade", title: "Opera" }),
        makeExhibition({ id: "c1", source: "mandai", title: "Zoo Trail" }),
        makeExhibition({ id: "c2", source: "mandai", title: "Bird Show" }),
        makeExhibition({ id: "c3", source: "mandai", title: "River Cruise" }),
      ],
    });
    expect(md).toMatch(/^## .*Art & Galleries/m);
    expect(md).toMatch(/^## .*Theatre & Performances/m);
    expect(md).toMatch(/^## .*Wildlife & Nature/m);
    expect(md).toContain("### Painting Show");
    expect(md).toContain("### Symphony");
    expect(md).toContain("### Zoo Trail");
  });

  it("emits canonical link to /exhibitions", () => {
    const md = renderExhibitionsMarkdown({ events: [makeExhibition({ id: "a" })] });
    expect(md).toContain("https://sgtoday.sg/exhibitions");
  });

  it("renders an empty-state line when no exhibitions", () => {
    const md = renderExhibitionsMarkdown({ events: [] });
    expect(md).toMatch(/no exhibitions/i);
    expect(md).toContain("# Exhibitions");
  });

  it("folds sparse types (<3 events) into Other Experiences", () => {
    const md = renderExhibitionsMarkdown({
      events: [
        // 2 art_galleries → sparse → fold into other_experiences
        makeExhibition({ id: "a", source: "natgallery", title: "Solo Show" }),
        makeExhibition({ id: "b", source: "natgallery", title: "Group Show" }),
        // 3 performances → keeps own section
        makeExhibition({ id: "c", source: "esplanade", title: "Symphony" }),
        makeExhibition({ id: "d", source: "esplanade", title: "Recital" }),
        makeExhibition({ id: "e", source: "esplanade", title: "Concert" }),
      ],
    });
    // Only one Art & Galleries occurrence at all (none, since folded)
    expect(md).not.toMatch(/^## .*Art & Galleries/m);
    expect(md).toMatch(/^## .*Other Experiences/m);
    // Folded events still appear, just under Other Experiences
    expect(md).toContain("### Solo Show");
    expect(md).toContain("### Group Show");
  });

  it("lists its sections in type order, and the sparse types in the order they come", () => {
    const of = (source: string, titles: string[]) =>
      titles.map((title) => makeExhibition({ id: title, source, title, category: [] }));
    const md = renderExhibitionsMarkdown({
      events: [
        ...of("mandai", ["Zoo 1", "Zoo 2"]),
        ...of("sentosa", ["Beach"]),
        ...of("esplanade", ["Play 1", "Play 2", "Play 3"]),
        ...of("natgallery", ["Ink 1", "Ink 2", "Ink 3"]),
        ...of("gbtb", ["Cloud Forest"]),
      ],
    });
    const headings = md.split("\n").filter((line) => line.startsWith("##"));
    // /exhibitions itself folds them in type order: Cloud Forest before Zoo 1.
    expect(headings).toEqual([
      "## 🎨 Art & Galleries",
      "### Ink 1",
      "### Ink 2",
      "### Ink 3",
      "## 🎭 Theatre & Performances",
      "### Play 1",
      "### Play 2",
      "### Play 3",
      "## ··· Other Experiences",
      "### Beach",
      "### Zoo 1",
      "### Zoo 2",
      "### Cloud Forest",
    ]);
  });
});
