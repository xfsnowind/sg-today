import { describe, it, expect } from "vitest";
import { extractEventJsonLd } from "../../src/lib/jsonld/jsonld-extractor.js";

const realWorldFlatArray = `<html>
<head>
<script type="application/ld+json">
[{"@context":"https://schema.org","@type":"Organization","name":"NATIONAL GALLERY SINGAPORE"},
{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[]},
{"@context":"https://schema.org","@type":"Event","name":"Teo Eng Seng: We're Happy. Are You Happy?","startDate":"2024-09-06T00:00:00.000+08:00","endDate":"2025-02-02T00:00:00.000+08:00","description":"Exhibition celebrating Teo Eng Seng.","location":{"@type":"Place","name":"Level 3","address":{"@type":"PostalAddress","streetAddress":"1 St Andrew's Road"}},"image":["https://www.nationalgallery.sg/foo.webp"]}]
</script>
</head>
<body>...</body>
</html>`;

describe("extractEventJsonLd", () => {
  it("extracts the Event entry from a flat JSON-LD array (NatGallery shape)", () => {
    const ev = extractEventJsonLd(realWorldFlatArray);
    expect(ev).not.toBeNull();
    expect(ev!.name).toBe("Teo Eng Seng: We're Happy. Are You Happy?");
    expect(ev!.startDate).toBe("2024-09-06T00:00:00.000+08:00");
    expect(ev!.endDate).toBe("2025-02-02T00:00:00.000+08:00");
    expect(ev!.description).toContain("Teo Eng Seng");
    expect(ev!.location?.name).toBe("Level 3");
    expect(ev!.image?.[0]).toBe("https://www.nationalgallery.sg/foo.webp");
  });

  it("returns null when no <script type='application/ld+json'> block is present", () => {
    expect(extractEventJsonLd("<html><body>nothing here</body></html>")).toBeNull();
  });

  it("returns null when JSON-LD has only Organization + BreadcrumbList (festival hub page)", () => {
    const hub = `<script type="application/ld+json">
[{"@type":"Organization","name":"NGS"},{"@type":"BreadcrumbList","itemListElement":[]}]
</script>`;
    expect(extractEventJsonLd(hub)).toBeNull();
  });

  it("returns null when JSON parse fails", () => {
    const bad = `<script type="application/ld+json">{not valid json</script>`;
    expect(extractEventJsonLd(bad)).toBeNull();
  });

  it("handles JSON-LD as a single object (not an array)", () => {
    const single = `<script type="application/ld+json">
{"@type":"Event","name":"Solo Event","startDate":"2026-05-01T10:00:00+08:00","endDate":"2026-05-01T12:00:00+08:00"}
</script>`;
    const ev = extractEventJsonLd(single);
    expect(ev).not.toBeNull();
    expect(ev!.name).toBe("Solo Event");
  });

  it("handles @graph wrapper defensively", () => {
    const graph = `<script type="application/ld+json">
{"@context":"https://schema.org","@graph":[{"@type":"Organization"},{"@type":"Event","name":"In Graph","startDate":"2026-01-01T00:00:00+08:00","endDate":"2026-01-01T23:59:00+08:00"}]}
</script>`;
    const ev = extractEventJsonLd(graph);
    expect(ev).not.toBeNull();
    expect(ev!.name).toBe("In Graph");
  });

  it("scans multiple <script> blocks and returns the first Event found", () => {
    const html = `
      <script type="application/ld+json">{"@type":"Organization","name":"Org"}</script>
      <script type="application/ld+json">{"@type":"Event","name":"Found Me","startDate":"2026-01-01T00:00:00+08:00","endDate":"2026-01-02T00:00:00+08:00"}</script>
      <script type="application/ld+json">{"@type":"Event","name":"Second"}</script>
    `;
    const ev = extractEventJsonLd(html);
    expect(ev!.name).toBe("Found Me");
  });

  it("ignores other <script> tags without ld+json type", () => {
    const html = `
      <script>var foo = "bar";</script>
      <script type="text/javascript">window.x = {};</script>
      <script type="application/ld+json">{"@type":"Event","name":"Real","startDate":"2026-01-01T00:00:00+08:00","endDate":"2026-01-01T23:59:00+08:00"}</script>
    `;
    expect(extractEventJsonLd(html)!.name).toBe("Real");
  });

  it("handles multi-line and indented JSON content", () => {
    const html = `<script type="application/ld+json">
      {
        "@type": "Event",
        "name": "Multiline",
        "startDate": "2026-01-01T00:00:00+08:00",
        "endDate": "2026-01-01T23:59:00+08:00"
      }
    </script>`;
    expect(extractEventJsonLd(html)!.name).toBe("Multiline");
  });

  it("treats non-Event @type as no match", () => {
    const html = `<script type="application/ld+json">
      [{"@type":"Article","name":"Article"},{"@type":"Product","name":"Product"}]
    </script>`;
    expect(extractEventJsonLd(html)).toBeNull();
  });

  it("matches @type when it is an array containing 'Event'", () => {
    // Some sites use @type as array (rare on NatGallery but defensive)
    const html = `<script type="application/ld+json">
      {"@type":["Event","ExhibitionEvent"],"name":"Array Type","startDate":"2026-01-01T00:00:00+08:00","endDate":"2026-01-01T23:59:00+08:00"}
    </script>`;
    expect(extractEventJsonLd(html)!.name).toBe("Array Type");
  });

  // #448: an Eventbrite page types its event `SocialEvent`.
  describe("schema.org Event subtypes", () => {
    const ld = (...nodes: object[]) =>
      nodes.map((n) => `<script type="application/ld+json">${JSON.stringify(n)}</script>`).join("");
    const node = (type: string | string[], name = "X") => ({
      "@type": type,
      name,
      startDate: "2027-01-01T20:00:00+08:00",
    });

    it.each([
      "SocialEvent",
      "MusicEvent",
      "TheaterEvent",
      "ExhibitionEvent",
      "SportsEvent",
      "Festival",
    ])("reads the page's %s", (type) => {
      expect(extractEventJsonLd(ld({ "@type": "WebPage" }, node(type)))?.startDate).toBe(
        "2027-01-01T20:00:00+08:00",
      );
    });

    it("still reads the plain Event of a page that also has a subtype", () => {
      const html = ld(node("MusicEvent", "Support act"), node("Event", "The show"));
      expect(extractEventJsonLd(html)?.name).toBe("The show");
    });

    // visitsg picks the Singapore leg of a series itself, once this returns null.
    it.each([
      ["a series", ld(node("EventSeries"))],
      ["a series with a second type", ld(node(["EventSeries", "MusicEvent"]))],
      ["a series beside one of its shows", ld(node("EventSeries"), node("MusicEvent"))],
    ])("does not read %s", (_, html) => {
      expect(extractEventJsonLd(html)).toBeNull();
    });

    // One show's end time would close the whole run after its first night.
    it("does not pick one show out of several", () => {
      const html = ld({ "@graph": [node("TheaterEvent", "Fri"), node("TheaterEvent", "Sat")] });
      expect(extractEventJsonLd(html)).toBeNull();
    });

    // A CMS writes an empty list for an event without shows of its own.
    it("reads a Festival whose subEvent list is empty", () => {
      expect(extractEventJsonLd(ld({ ...node("Festival"), subEvent: [] }))?.name).toBe("X");
    });

    // A tour's own node carries the dates and the currency of the whole tour;
    // visitsg reads the Singapore `subEvent` itself once this returns null.
    it.each(["MusicEvent", "Festival"])("does not read a %s that wraps subEvent[]", (type) => {
      const html = ld({
        ...node(type, "Asia Tour"),
        subEvent: [node("MusicEvent", "Kuala Lumpur"), node("MusicEvent", "Singapore")],
      });
      expect(extractEventJsonLd(html)).toBeNull();
    });
  });

  // A CMS that writes a BOM or a no-break space before the JSON: the block
  // parsed before #448 and must still parse.
  it.each([
    ["a BOM", "\uFEFF"],
    ["a no-break space", "\u00a0"],
    ["a newline", "\n  "],
  ])("reads an event whose block starts with %s", (_, prefix) => {
    const html = `<script type="application/ld+json">${prefix}{"@type":"Event","name":"Padded"}</script>`;
    expect(extractEventJsonLd(html)?.name).toBe("Padded");
  });
});
