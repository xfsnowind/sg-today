# NatGallery audit — 2026-04-28 (before)

Quantifies the regression introduced by commit 5ca44b6 (switch to
sitemap + JSON-LD pipeline). NatGallery's CMS uses placeholder
timestamps for events whose real schedule lives in the visible
"When:" prose, which the new scraper does not parse.

## Counts

| Metric | Count | Share |
|---|---:|---:|
| Total active rows | 201 | 100.0% |
| start_time at SGT midnight | 39 | 19.4% |
| end_time year ≥ 2099 | 2 | 1.0% |
| span > 365 days | 12 | 6.0% |
| end ≤ start + 1 minute | 0 | 0.0% |
| is_recurring = true | 0 | 0.0% |
| has raw_date_text | 201 | 100.0% |

## event_occurrences derived from NatGallery

- Total occurrence rows: **0**
- Occurrences from placeholder-end events: **0**

## Sample placeholder events (first 5)

### Keppel Centre for Art Education

- id: `57744114-a1e8-4668-bcd8-b57d6ad28dde`
- start_time: `2023-12-15T16:00:00+00:00`
- end_time: `2026-01-02T11:00:00+00:00`
- raw_date_text: `2023-12-16T00:00:00.000+08:00`
- ticket_url: https://www.nationalgallery.sg/sg/en/exhibitions/keppel-centre-for-art-education.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery

### Highlights of the Gallery Guided Tour

- id: `c858955f-0262-43ae-88ca-5f53c2fbd3a8`
- start_time: `2025-04-01T16:00:00+00:00`
- end_time: `2030-04-01T16:00:00+00:00`
- raw_date_text: `2025-04-02T00:00:00.000+08:00`
- ticket_url: https://www.nationalgallery.sg/sg/en/guided-tours/highlights-of-the-gallery.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery

### Building Highlights

- id: `d86e043b-518e-47d3-a2d1-979aacc28175`
- start_time: `2025-04-01T16:00:00+00:00`
- end_time: `2030-04-01T16:00:00+00:00`
- raw_date_text: `2025-04-02T00:00:00.000+08:00`
- ticket_url: https://www.nationalgallery.sg/sg/en/guided-tours/building-highlights.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery

### DBS Singapore Gallery Highlights

- id: `81d01d6c-613f-4cef-b301-62b958950f4a`
- start_time: `2025-04-01T16:00:00+00:00`
- end_time: `2030-04-01T16:00:00+00:00`
- raw_date_text: `2025-04-02T00:00:00.000+08:00`
- ticket_url: https://www.nationalgallery.sg/sg/en/guided-tours/dbs-singapore-gallery-highlights.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery

### Singapore Stories: Pathways and Detours in Art

- id: `2bbcf8d0-8942-48a4-b92e-a3bdc50a6c69`
- start_time: `2025-04-01T16:00:00+00:00`
- end_time: `2030-04-01T16:00:00+00:00`
- raw_date_text: `2025-04-02T00:00:00.000+08:00`
- ticket_url: https://www.nationalgallery.sg/sg/en/exhibitions/singapore-stories.html?utm_source=sgtoday&utm_medium=event_card&utm_campaign=natgallery
