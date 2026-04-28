# NatGallery audit — 2026-04-28 (after)

Quantifies the regression introduced by commit 5ca44b6 (switch to
sitemap + JSON-LD pipeline). NatGallery's CMS uses placeholder
timestamps for events whose real schedule lives in the visible
"When:" prose, which the new scraper does not parse.

## Counts

| Metric | Count | Share |
|---|---:|---:|
| Total active rows | 201 | 100.0% |
| start_time at SGT midnight | 36 | 17.9% |
| end_time year ≥ 2099 | 0 | 0.0% |
| span > 365 days | 7 | 3.5% |
| end ≤ start + 1 minute | 0 | 0.0% |
| is_recurring = true | 3 | 1.5% |
| has raw_date_text | 201 | 100.0% |

## event_occurrences derived from NatGallery

- Total occurrence rows: **782**
- Occurrences from placeholder-end events: **0**

## Sample placeholder events (first 5)
